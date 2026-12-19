package dev.workbench.orchestration;

import dev.workbench.domain.EventType;
import dev.workbench.domain.InvocationStatus;
import dev.workbench.domain.ToolKind;
import dev.workbench.domain.WorkbenchIds;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.agent.execution.SubagentReadonlyPolicy;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.framework.tool.ReadOnlySubagentPort;
import dev.workbench.framework.tool.ToolApprovalDecision;
import dev.workbench.framework.tool.ToolRiskAssessment;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.persistence.entity.SubagentDelegationAuditEntity;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.SubagentDelegationAuditRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.task.CostService;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/**
 * 只读子分队的真实派发器。
 *
 * <p>四件事一次做完：先注册独立的子实例行（{@code agent_invocations}），再用**同一把 RunControl 与同一
 * 费用账本**跑一个深度=1、只读、无写入文件、轮次封顶 4 的第二个 Agent，最后无论成功失败超时取消都把这次
 * 派发写进 {@code subagent_ledger_entries}。
 *
 * <p>取消与预算：子实例继承父运行的暂停/取消/时间限额（同一 {@code RunControl}），因此用户取消会立刻
 * 从子实例的协作式检查点抛出；费用也仍走同一运行预算。唯一的例外是**子实例超预算**——它不能让父节点在
 * 工具调用中间直接崩掉，所以按「工具级拒绝」返回并落账本 {@code BUDGET_EXCEEDED}，父节点仍可继续收尾。
 */
@Service
public class ReadOnlySubagentRunner implements ReadOnlySubagentPort {
  /** 父上下文估算：子分队读回的工具正文按 4 字符≈1 token 折算为「主窗减负」。 */
  private static final int CHARS_PER_TOKEN_ESTIMATE = 4;

  private final ObjectProvider<AgentExecutor> executors;
  private final InvocationRepository agents;
  private final PlanService plans;
  private final SubagentLedgerStore ledger;
  private final SubagentReadonlyPolicy policy;
  private final dev.workbench.store.AgentAssemblyRecordService assemblyRecords;

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  private SubagentDelegationAuditRepository delegationAudits;
  /** 包私有测试观测点：默认空操作；在真实结算提交后、内存观测累加前提供可控暂停。 */
  private volatile Runnable beforeObserve = () -> {};

  void setBeforeObserveForTest(Runnable hook) {
    this.beforeObserve = hook == null ? () -> {} : hook;
  }

  /** 生产装配：额外持有可信只读子实例登记表；Spring 使用该构造器。 */
  @org.springframework.beans.factory.annotation.Autowired
  public ReadOnlySubagentRunner(
      ObjectProvider<AgentExecutor> executors,
      InvocationRepository agents,
      PlanService plans,
      CostService costs,
      SubagentLedgerStore ledger,
      SubagentReadonlyPolicy policy,
      dev.workbench.store.AgentAssemblyRecordService assemblyRecords) {
    this.executors = executors;
    this.agents = agents;
    this.plans = plans;
    this.ledger = ledger;
    this.policy = policy == null ? new SubagentReadonlyPolicy() : policy;
    this.assemblyRecords = assemblyRecords;
  }

  /**
   * 兼容既有测试装配的构造器；{@code costs} 不再参与账本写入。
   *
   * <p>费用列只接受 {@code ControlledAgentRuntime} 的真实结算金额。历史按单价重算的归因保留在
   * {@link CostService#microsFor} 的只读用途中，但绝不再填入真实费用列。
   */
  public ReadOnlySubagentRunner(
      ObjectProvider<AgentExecutor> executors,
      InvocationRepository agents,
      PlanService plans,
      CostService costs,
      SubagentLedgerStore ledger,
      SubagentReadonlyPolicy policy) {
    this(executors, agents, plans, costs, ledger, policy, null);
  }

  @Override
  public Result launch(Request request) {
    if (request.depth() > 0)
      return Result.depthRejected("DEPTH_LIMIT_EXCEEDED：子分队自身不能再派发。");
    if (!policy.enabled()) return Result.depthRejected("未启用：只读子分队开关处于关闭状态。");

    var executor = executors.getIfAvailable();
    if (executor == null) return Result.depthRejected("未启用：当前运行没有可用的 Agent 执行器。");

    String childAgentId = UUID.randomUUID().toString();
    String ledgerId = WorkbenchIds.newId();
    String createdAt = WorkbenchTime.now();
    String parentNodeId = resolveParentNodeId(request);
    // 子实例必须先有 agent_invocations 行：装配快照以它做外键，角色预算也按它回查角色。
    try {
      agents.insertAgent(
          childAgentId, request.runId(), request.role(), request.question(), createdAt);
    } catch (RuntimeException rejected) {
      ledger.record(
          new SubagentLedgerStore.Entry(
              ledgerId,
              request.runId(),
              parentNodeId,
              childAgentId,
              request.purpose(),
              request.depth() + 1,
              0,
              null,
              null,
              null,
              null,
              SubagentLedgerStore.REJECTED,
              createdAt));
      return new Result(
          SubagentLedgerStore.REJECTED,
          childAgentId,
          0,
          null,
          null,
          null,
          null,
          "",
          "子实例注册失败，未派发。",
          true);
    }

    var registration =
        assemblyRecords == null
            ? null
            : assemblyRecords.registerReadonlySubagent(
                request.runId(), childAgentId, request.role());
    try {
      var usage =
          new UsageCapturingRuntime(
              request.runtime().subagentRuntime(childAgentId), ledger, ledgerId, beforeObserve);
      String status = SubagentLedgerStore.FAILED;
    String summary = "";
    String message = "";
    boolean rejected = false;
    try {
      summary = runChild(executor, request, childAgentId, usage);
      status = SubagentLedgerStore.SUCCEEDED;
    } catch (StopExecution stop) {
      if (stop.stopCause() == dev.workbench.domain.StopCause.COST_LIMIT) {
        // 子分队超预算不能让父节点在工具调用中间崩掉：按工具级拒绝返回，账本如实记超支。
        status = SubagentLedgerStore.BUDGET_EXCEEDED;
        rejected = true;
        message = "子分队因费用硬预算不足被拒绝：" + safe(stop.getMessage());
      } else {
        var stoppedStatus = statusFor(stop);
        recordLedger(
            request,
            parentNodeId,
            childAgentId,
            usage,
            stoppedStatus == InvocationStatus.CANCELLED
                ? SubagentLedgerStore.CANCELLED
                : SubagentLedgerStore.FAILED,
            createdAt,
            ledgerId);
        recordDelegationAudit(
            request,
            parentNodeId,
            childAgentId,
            ledgerId,
            stoppedStatus == InvocationStatus.CANCELLED
                ? SubagentLedgerStore.CANCELLED
                : SubagentLedgerStore.FAILED,
            "",
            safe(stop.getMessage()),
            createdAt);
        finishChild(childAgentId, stoppedStatus, safe(stop.getMessage()));
        throw stop;
      }
    } catch (SubagentTimeout timeout) {
      status = SubagentLedgerStore.TIMEOUT;
      rejected = true;
      message = "子分队超过 " + policy.timeoutSeconds() + " 秒墙钟上限，已取消。";
    } catch (InterruptedException interrupted) {
      // 先完成终态账本与子实例写库，最后再恢复中断位；避免携带中断位操作 JDBC/JPA。
      recordLedger(
          request,
          parentNodeId,
          childAgentId,
          usage,
          SubagentLedgerStore.CANCELLED,
          createdAt,
          ledgerId);
      recordDelegationAudit(
          request,
          parentNodeId,
          childAgentId,
          ledgerId,
          SubagentLedgerStore.CANCELLED,
          "",
          "父线程中断，子分队已取消。",
          createdAt);
      finishChild(childAgentId, InvocationStatus.INTERRUPTED, "父线程中断，子分队已取消。");
      Thread.currentThread().interrupt();
      // 端口契约不允许抛出受检异常：按受控停止上抛，父节点得到与真实取消一致的 StopCause。
      throw new StopExecution(
          dev.workbench.domain.StopCause.INTERRUPTED, "父线程中断，只读子分队已取消。");
    } catch (RuntimeException failure) {
      status = SubagentLedgerStore.FAILED;
      rejected = true;
      message = "子分队执行失败：" + safe(failure.getMessage());
    }

      var usageSnapshot = recordLedger(
          request, parentNodeId, childAgentId, usage, status, createdAt, ledgerId);
      recordDelegationAudit(
          request, parentNodeId, childAgentId, ledgerId, status, summary, message, createdAt);
      Integer inputTokens = usageSnapshot.subagentInputTokens();
    Integer outputTokens = usageSnapshot.subagentOutputTokens();
    Long costMicros = usageSnapshot.subagentCostMicros();
    Integer saved = usageSnapshot.parentSavedTokensEst();
    int toolCalls = usageSnapshot.toolCalls();
    finishChild(
        childAgentId,
        SubagentLedgerStore.SUCCEEDED.equals(status)
            ? InvocationStatus.COMPLETED
            : InvocationStatus.FAILED,
        SubagentLedgerStore.SUCCEEDED.equals(status) ? truncated(summary) : message);
    runtimeEvent(request, status, toolCalls, inputTokens, outputTokens, costMicros);
    return new Result(
        status,
        childAgentId,
        toolCalls,
        inputTokens,
        outputTokens,
        costMicros,
        saved,
        truncated(summary),
        message,
        rejected);
    } finally {
      if (assemblyRecords != null && registration != null)
        assemblyRecords.unregisterReadonlySubagent(registration);
    }
  }

  /** 真正的第二次 Agent 调用：独立 agentId、深度=1、只读、无写入文件。 */
  private String runChild(
      AgentExecutor executor, Request request, String childAgentId, AgentRuntime childRuntime)
      throws InterruptedException {
    var childRequest =
        new AgentExecutionRequest(
                request.role(),
                childAgentId,
                new AgentInput(request.runId(), request.question(), List.of()),
                request.workspaceId(),
                request.readPaths(),
                false,
                request.scenario(),
                request.modelMode(),
                dev.workbench.domain.CheckpointStage.BEFORE_TOOL,
                null,
                childRuntime,
                request.definitionRef(),
                request.expectedDefinitionSha256(),
                List.of(),
                request.modelConnectionId(),
                request.locale(),
                List.of(),
                request.runtimeRagEnabled())
            .withDelegationDepth(request.depth() + 1);
    ExecutorService worker =
        Executors.newSingleThreadExecutor(
            runnable -> {
              Thread thread = new Thread(runnable, "readonly-subagent-" + childAgentId);
              thread.setDaemon(true);
              return thread;
            });
    Future<String> future = worker.submit(() -> executor.execute(childRequest));
    try {
      return future.get(policy.timeoutSeconds(), TimeUnit.SECONDS);
    } catch (TimeoutException timeout) {
      future.cancel(true);
      throw new SubagentTimeout();
    } catch (ExecutionException failure) {
      var stop = findStopExecution(failure);
      if (stop != null) throw stop;
      var cause = failure.getCause();
      throw cause instanceof RuntimeException runtime
          ? runtime
          : new IllegalStateException("子分队执行失败。", cause);
    } finally {
      worker.shutdownNow();
    }
  }

  /**
   * 一次派发唯一一条账本；固定 ledgerId 供迟到结算回补精确对账。
   *
   * <p>父线程在同一把 {@code ledgerLock} 内读取观测快照、写初始终态行并置 {@code ledgerWritten}。
   * 子线程若随后才完成真实 settle + observe，会在同一把锁内按同一 ledgerId 原地回补。
   */
  private UsageCapturingRuntime.Snapshot recordLedger(
      Request request,
      String parentNodeId,
      String childAgentId,
      UsageCapturingRuntime usage,
      String status,
      String createdAt,
      String ledgerId) {
    synchronized (usage.ledgerLock()) {
      var snapshot = usage.snapshotLocked();
      ledger.record(
          new SubagentLedgerStore.Entry(
              ledgerId,
              request.runId(),
              parentNodeId,
              childAgentId,
              request.purpose(),
              request.depth() + 1,
              snapshot.toolCalls(),
              snapshot.parentSavedTokensEst(),
              snapshot.subagentInputTokens(),
              snapshot.subagentOutputTokens(),
              snapshot.subagentCostMicros(),
              status,
              createdAt));
      usage.markLedgerWrittenLocked();
      return snapshot;
    }
  }

  /** 记录只读子分队授权工具、脱敏有界输入输出摘要与初始采纳状态（S09）。 */
  private void recordDelegationAudit(
      Request request,
      String parentNodeId,
      String childAgentId,
      String ledgerId,
      String status,
      String summary,
      String message,
      String recordedAt) {
    if (delegationAudits == null) return;
    try {
      List<String> grantedTools = List.of();
      if (assemblyRecords != null) {
        for (var assembly : assemblyRecords.agentAssemblies(request.runId())) {
          if (assembly != null
              && assembly.agentId() != null
              && childAgentId.equals(assembly.agentId().toString())
              && assembly.snapshot() != null
              && assembly.snapshot().components() != null
              && assembly.snapshot().components().tools() != null) {
            grantedTools =
                assembly.snapshot().components().tools().keySet().stream()
                    .filter(java.util.Objects::nonNull)
                    .map(Enum::name)
                    .sorted()
                    .toList();
            break;
          }
        }
      }
      String grantedJson =
          new com.fasterxml.jackson.databind.ObjectMapper().writeValueAsString(grantedTools);
      if (grantedJson.length() > 1024) grantedJson = grantedJson.substring(0, 1024);
      String outputRaw =
          SubagentLedgerStore.SUCCEEDED.equals(status)
              ? (summary == null ? "" : summary)
              : (message == null ? "" : message);
      String adoptionStatus =
          SubagentLedgerStore.SUCCEEDED.equals(status) && !outputRaw.isBlank()
              ? "RETURNED_UNVERIFIED_ADOPTION"
              : "FAILED_OR_EMPTY";
      delegationAudits.save(
          new SubagentDelegationAuditEntity(
              WorkbenchIds.newId(),
              request.runId(),
              ledgerId,
              childAgentId,
              parentNodeId,
              grantedJson,
              maskedBoundedExcerpt(request.question()),
              maskedBoundedExcerpt(outputRaw),
              adoptionStatus,
              null,
              recordedAt));
    } catch (Exception ignored) {
      // 审计旁路失败不改变真实子分队执行结论。
    }
  }

  private static String maskedBoundedExcerpt(String raw) {
    if (raw == null || raw.isBlank()) return "";
    String masked = SensitiveDataMasker.mask(raw).strip();
    int count = masked.codePointCount(0, masked.length());
    if (count <= 240) return masked;
    return masked.substring(0, masked.offsetByCodePoints(0, 240));
  }

  /** 父节点没有计划节点行时（历史运行）退化为父实例标识，仍可被节点详情按实例归并。 */
  private String resolveParentNodeId(Request request) {
    try {
      for (var node : plans.find(request.runId())) {
        if (node.agentId() != null && node.agentId().toString().equals(request.parentAgentId()))
          return node.id().toString();
      }
    } catch (RuntimeException ignored) {
      // 计划不可读时不影响派发事实：账本退化为按父实例标识归并。
    }
    return request.parentAgentId();
  }

  private void finishChild(String childAgentId, InvocationStatus status, String result) {
    try {
      agents.finishAgent(childAgentId, status, truncated(result), WorkbenchTime.now());
    } catch (RuntimeException ignored) {
      // 子实例收尾失败不能反向污染父节点结果：账本已经记录了真实状态。
    }
  }

  private void runtimeEvent(
      Request request, String status, int toolCalls, Integer input, Integer output, Long cost) {
    try {
      request
          .runtime()
          .event(
              EventType.DELEGATED,
              "只读子分队 "
                  + status
                  + "："
                  + request.purpose()
                  + "；工具 "
                  + toolCalls
                  + " 次，输入 "
                  + (input == null ? "未上报" : input)
                  + " / 输出 "
                  + (output == null ? "未上报" : output)
                  + " tokens，费用 "
                  + (cost == null ? "未上报" : cost)
                  + " 微单位。");
    } catch (RuntimeException ignored) {
      // 事件是旁路证据：写失败不改变派发结论。
    }
  }

  private static InvocationStatus statusFor(StopExecution stop) {
    return stop.stopCause() == dev.workbench.domain.StopCause.USER_CANCELLED
        ? InvocationStatus.CANCELLED
        : InvocationStatus.INTERRUPTED;
  }

  private static StopExecution findStopExecution(Throwable failure) {
    Throwable cursor = failure;
    for (int depth = 0; cursor != null && depth < 8; depth++, cursor = cursor.getCause()) {
      if (cursor instanceof StopExecution stop) return stop;
    }
    return null;
  }

  private String truncated(String value) {
    if (value == null) return "";
    String text = value.strip();
    return text.length() <= policy.maxSummaryChars()
        ? text
        : text.substring(0, policy.maxSummaryChars());
  }

  private static String safe(String message) {
    return message == null ? "" : message.length() > 500 ? message.substring(0, 500) : message;
  }

  /** 子分队墙钟超时；与用户取消区分，账本状态必须是 TIMEOUT 而不是 CANCELLED。 */
  private static final class SubagentTimeout extends RuntimeException {
    SubagentTimeout() {
      super("子分队超时", null, false, false);
    }
  }

  /**
   * 子实例运行时装饰器：只统计真实发生的用量，其余调用原样透传。
   *
   * <p>Token 只取供应商回报的 {@code modelResult}；工具正文按 4 字符≈1 token 折算为「主窗估算减负」，
   * 折算值只用于账本的 {@code parent_saved_tokens_est}，绝不冒充真实账单。
   */
  static final class UsageCapturingRuntime implements AgentRuntime {
    private final AgentRuntime delegate;
    /** 同一把实例锁保护全部观测字段与「终态账本已写」状态，保证父/子线程不互相覆盖。 */
    private final Object ledgerLock = new Object();

    private final SubagentLedgerStore ledger;
    private final String ledgerId;
    private final Runnable beforeObserve;
    private Integer inputTokens;
    private Integer outputTokens;
    private boolean inputObserved;
    private boolean outputObserved;
    private long costMicros;
    private boolean costObserved;
    private int toolCalls;
    private long savedChars;
    private boolean ledgerWritten;

    UsageCapturingRuntime(AgentRuntime delegate) {
      this(delegate, null, null, () -> {});
    }

    UsageCapturingRuntime(
        AgentRuntime delegate,
        SubagentLedgerStore ledger,
        String ledgerId,
        Runnable beforeObserve) {
      this.delegate = java.util.Objects.requireNonNull(delegate, "子实例运行时不能为空");
      this.ledger = ledger;
      this.ledgerId = ledgerId;
      this.beforeObserve = beforeObserve == null ? () -> {} : beforeObserve;
    }

    Object ledgerLock() {
      return ledgerLock;
    }

    /** 一次派发内唯一账本快照；调用方必须持有 {@link #ledgerLock()}。 */
    record Snapshot(
        int toolCalls,
        Integer parentSavedTokensEst,
        Integer subagentInputTokens,
        Integer subagentOutputTokens,
        Long subagentCostMicros) {}

    Snapshot snapshotLocked() {
      return new Snapshot(
          toolCalls,
          parentSavedTokensEstimateLocked(),
          inputObserved ? inputTokens : null,
          outputObserved ? outputTokens : null,
          costObserved ? costMicros : null);
    }

    void markLedgerWrittenLocked() {
      ledgerWritten = true;
    }

    /** 真实上报过的 0 必须保留为 0；只有完全未上报才是 null。 */
    Integer inputTokens() {
      synchronized (ledgerLock) {
        return inputObserved ? inputTokens : null;
      }
    }

    Integer outputTokens() {
      synchronized (ledgerLock) {
        return outputObserved ? outputTokens : null;
      }
    }

    /** 子实例真实结算的费用；没有真实结算（或供应商未报用量）时为 null，绝不用估算补。 */
    Long costMicros() {
      synchronized (ledgerLock) {
        return costObserved ? costMicros : null;
      }
    }

    int toolCalls() {
      synchronized (ledgerLock) {
        return toolCalls;
      }
    }

    Integer parentSavedTokensEstimate() {
      synchronized (ledgerLock) {
        return parentSavedTokensEstimateLocked();
      }
    }

    private Integer parentSavedTokensEstimateLocked() {
      if (savedChars <= 0) return null;
      return (int) Math.min(Integer.MAX_VALUE, savedChars / CHARS_PER_TOKEN_ESTIMATE);
    }

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(
        dev.workbench.domain.ModelKind model) {
      return delegate.beforeModel(model);
    }

    @Override
    public void modelResult(Integer input, Integer output) {
      forward(null, input, output, dev.workbench.framework.control.ModelCallObservation.EMPTY);
    }

    @Override
    public void modelResult(
        Integer input,
        Integer output,
        dev.workbench.framework.control.ModelCallObservation observation) {
      forward(
          null,
          input,
          output,
          observation == null
              ? dev.workbench.framework.control.ModelCallObservation.EMPTY
              : observation);
    }

    @Override
    public void modelResult(
        dev.workbench.framework.trace.ModelHandle handle,
        Integer input,
        Integer output,
        dev.workbench.framework.control.ModelCallObservation observation) {
      forward(
          handle,
          input,
          output,
          observation == null
              ? dev.workbench.framework.control.ModelCallObservation.EMPTY
              : observation);
    }

    /**
     * 转发用量给真实运行时，并在异常路径上区分「结算后超预算」与「结算前失败」。
     *
     * <p>{@code ControlledAgentRuntime.modelResult} 先 finishModel + settle，再因超预算抛
     * {@code StopExecution(COST_LIMIT)}；此时代理已经真实发生，必须记账。若在结算前失败
     * （例如落库失败），则不得把没发生的费用写成已发生。
     */
    private void forward(
        dev.workbench.framework.trace.ModelHandle handle,
        Integer input,
        Integer output,
        dev.workbench.framework.control.ModelCallObservation observation) {
      try {
        if (handle == null) delegate.modelResult(input, output, observation);
        else delegate.modelResult(handle, input, output, observation);
      } catch (RuntimeException failure) {
        if (settledByDelegate()) observe(input, output);
        throw failure;
      }
      observe(input, output);
    }

    /** 委派方最近一次调用是否已真实结算；非真实运行时（测试桩）没有可读账本，按未结算处理。 */
    private boolean settledByDelegate() {
      return delegate instanceof ControlledAgentRuntime controlled
          && controlled.lastSettlement() != null
          && controlled.lastSettlement().reservationId() != null;
    }

    private void observe(Integer input, Integer output) {
      // 测试钩子必须位于实例锁之外：父线程需要能先写终态账本，子线程再进来回补。
      beforeObserve.run();
      synchronized (ledgerLock) {
        if (input != null) {
          inputTokens = addTokens(inputTokens, input);
          inputObserved = true;
        }
        if (output != null) {
          outputTokens = addTokens(outputTokens, output);
          outputObserved = true;
        }
        if (delegate instanceof ControlledAgentRuntime controlled) {
          var settlement = controlled.lastSettlement();
          if (settlement != null
              && settlement.reservationId() != null
              && settlement.actualMicros() != null) {
            costMicros += settlement.actualMicros();
            costObserved = true;
          }
        }
        if (ledgerWritten && ledger != null && ledgerId != null) {
          // 迟到的真实结算：按同一 ledgerId 原地回补，先清中断位，避免 JPA 因中断位失败。
          boolean interrupted = Thread.interrupted();
          try {
            ledger.reconcileUsage(
                ledgerId,
                toolCalls,
                parentSavedTokensEstimateLocked(),
                inputObserved ? inputTokens : null,
                outputObserved ? outputTokens : null,
                costObserved ? costMicros : null);
          } finally {
            if (interrupted) Thread.currentThread().interrupt();
          }
        }
      }
    }

    private static int addTokens(Integer current, Integer delta) {
      long total = (current == null ? 0L : current) + Math.max(0, delta);
      return (int) Math.min(Integer.MAX_VALUE, total);
    }

    @Override
    public void modelFailed() {
      delegate.modelFailed();
    }

    @Override
    public void modelFinishReason(String finishReason) {
      delegate.modelFinishReason(finishReason);
    }

    @Override
    public void modelTrace(GlassboxModels.ModelCallPayload payload) {
      delegate.modelTrace(payload);
    }

    @Override
    public void modelTrace(
        dev.workbench.framework.trace.ModelHandle handle,
        GlassboxModels.ModelCallPayload payload) {
      delegate.modelTrace(handle, payload);
    }

    @Override
    public void modelTrace(
        dev.workbench.framework.trace.ModelHandle handle,
        dev.workbench.framework.trace.Dispatch dispatch,
        GlassboxModels.ModelCallPayload payload,
        dev.workbench.framework.trace.EvidenceCaptureModels.ModelOutputEvidence outputEvidence) {
      delegate.modelTrace(handle, dispatch, payload, outputEvidence);
    }

    @Override
    public void beforeModelDelivery(String promptText) {
      delegate.beforeModelDelivery(promptText);
    }

    @Override
    public void beforeModelDelivery(List<String> deliveredMessages) {
      delegate.beforeModelDelivery(deliveredMessages);
    }

    @Override
    public void beforeModelDelivery(
        dev.workbench.framework.trace.Dispatch dispatch,
        List<String> deliveredMessages,
        List<dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin> inboundOrigins) {
      delegate.beforeModelDelivery(dispatch, deliveredMessages, inboundOrigins);
    }

    @Override
    public void beforeModelDelivery(
        dev.workbench.framework.trace.Dispatch dispatch,
        List<String> deliveredMessages,
        List<dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin> inboundOrigins,
        dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence inputEvidence) {
      delegate.beforeModelDelivery(dispatch, deliveredMessages, inboundOrigins, inputEvidence);
    }

    @Override
    public void modelDispatchCompleted(
        dev.workbench.framework.trace.Dispatch dispatch,
        List<dev.workbench.framework.trace.RequestRef> requestRefs,
        dev.workbench.framework.trace.TraceCorrelation.OriginStatus blockMappingStatus) {
      delegate.modelDispatchCompleted(dispatch, requestRefs, blockMappingStatus);
    }

    @Override
    public void modelDispatchFailed(
        dev.workbench.framework.trace.Dispatch dispatch, Throwable error) {
      delegate.modelDispatchFailed(dispatch, error);
    }

    @Override
    public void modelDispatchCancelled(dev.workbench.framework.trace.Dispatch dispatch) {
      delegate.modelDispatchCancelled(dispatch);
    }

    @Override
    public void contextCompacted(dev.workbench.framework.context.ContextBreakdown breakdown) {
      delegate.contextCompacted(breakdown);
    }

    @Override
    public void modelDelta(String text) {
      delegate.modelDelta(text);
    }

    @Override
    public void modelReasoningDelta(String text) {
      delegate.modelReasoningDelta(text);
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName, int version, String argsJson, ToolRiskAssessment risk) {
      return delegate.approvalDecision(toolName, version, argsJson, risk);
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName, int version, String argsJson, ToolRiskAssessment risk, String specSha256) {
      return delegate.approvalDecision(toolName, version, argsJson, risk, specSha256);
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName,
        int version,
        String argsJson,
        ToolRiskAssessment risk,
        String specSha256,
        java.util.function.Consumer<String> editedValidate) {
      return delegate.approvalDecision(toolName, version, argsJson, risk, specSha256, editedValidate);
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName,
        int version,
        String argsJson,
        ToolRiskAssessment risk,
        String specSha256,
        dev.workbench.framework.tool.ToolEffect effect,
        List<String> targetPaths,
        java.util.function.Consumer<String> editedValidate) {
      return delegate.approvalDecision(
          toolName, version, argsJson, risk, specSha256, effect, targetPaths, editedValidate);
    }

    @Override
    public Integer maxOutputTokens() {
      return delegate.maxOutputTokens();
    }

    @Override
    public String approvalScopeKey() {
      return delegate.approvalScopeKey();
    }

    @Override
    public void verifyModelInput(String input) {
      delegate.verifyModelInput(input);
    }

    @Override
    public void assemblyResolved(
        dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Components components) {
      delegate.assemblyResolved(components);
    }

    @Override
    public UUID beforeTool(ToolKind tool, int version, String fingerprint) {
      var callId = delegate.beforeTool(tool, version, fingerprint);
      synchronized (ledgerLock) {
        toolCalls++;
      }
      return callId;
    }

    @Override
    public UUID beforeTool(
        ToolKind tool,
        int version,
        String fingerprint,
        dev.workbench.framework.trace.RequestRef requestRef) {
      var callId = delegate.beforeTool(tool, version, fingerprint, requestRef);
      synchronized (ledgerLock) {
        toolCalls++;
      }
      return callId;
    }

    @Override
    public void check() {
      delegate.check();
    }

    @Override
    public void event(EventType type, String message) {
      delegate.event(type, message);
    }

    @Override
    public void toolResult(String result) {
      saveChars(result);
      delegate.toolResult(result);
    }

    @Override
    public void toolResult(String result, String resourceVersion) {
      saveChars(result);
      delegate.toolResult(result, resourceVersion);
    }

    @Override
    public void toolResult(UUID callId, String result, String resourceVersion) {
      saveChars(result);
      delegate.toolResult(callId, result, resourceVersion);
    }

    @Override
    public void toolRejected(String safeMessage) {
      delegate.toolRejected(safeMessage);
    }

    @Override
    public void toolRejected(UUID callId, String safeMessage) {
      delegate.toolRejected(callId, safeMessage);
    }

    @Override
    public void toolTrace(UUID callId, GlassboxModels.ToolCallTrace trace) {
      delegate.toolTrace(callId, trace);
    }

    @Override
    public void toolTrace(
        UUID callId,
        GlassboxModels.ToolCallTrace trace,
        String fullMaskedInputArgs,
        String fullMaskedResult) {
      delegate.toolTrace(callId, trace, fullMaskedInputArgs, fullMaskedResult);
    }

    @Override
    public void toolGateProgress(String toolName, GlassboxModels.GatewayCheck check) {
      delegate.toolGateProgress(toolName, check);
    }

    @Override
    public void auxiliaryModelUsage(Integer input, Integer output) {
      delegate.auxiliaryModelUsage(input, output);
    }

    @Override
    public AgentRuntime subagentRuntime(String childAgentId) {
      // 深度封顶：子分队运行时再派生也只能得到同一个只读装饰器，绝不产生第三层。
      return delegate.subagentRuntime(childAgentId);
    }

    private void saveChars(String result) {
      if (result == null) return;
      synchronized (ledgerLock) {
        savedChars += result.length();
      }
    }
  }
}
