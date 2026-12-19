package dev.workbench.orchestration;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.CheckpointStage;
import dev.workbench.domain.EventType;
import dev.workbench.domain.InvocationStatus;
import dev.workbench.domain.StopCause;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.control.RunControl;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.framework.model.ModelRateLimitException;
import dev.workbench.framework.tool.UncertainToolEffectException;
import dev.workbench.framework.workflow.check.StaleEvidenceException;
import dev.workbench.framework.workflow.check.SystemCheckRegistry;
import dev.workbench.framework.workflow.check.SystemCheckRequest;
import dev.workbench.framework.workflow.check.SystemCheckResult;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.WorkflowPlan;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import dev.workbench.planning.PlanService;
import dev.workbench.planning.SourceArtifactService;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.store.RunStateStore;
import dev.workbench.task.WorkflowExecutionService;
import dev.workbench.task.WorkflowRecoveryService;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** 按持久化依赖顺序执行受控计划；整个运行共享一个控制器。 */
@Component
class WorkflowScheduler {
  private final RunEvidenceRecordService evidence;
  private final AgentAssemblyRecordService agents;
  private final RunStateStore runs;
  private final PlanService plans;
  private final WorkflowExecutionService workflowRuns;
  private final WorkflowRecoveryService recovery;
  private final AgentExecutor agent;
  private final ObjectMapper json;
  private final Map<String, WorkflowTemplate> templates;
  private final SystemCheckRegistry checks;
  private final dev.workbench.task.CostService costs;
  private final SourceArtifactService sourceArtifacts;
  private final WorkspaceAuthorizationService workspaceAuthorization;
  private final dev.workbench.ownership.OwnershipService ownership;
  private final dev.workbench.privateagent.PrivateAgentCatalog privateAgents;
  private final dev.workbench.store.GlassboxTraceStore traces;
  private final ExecutorService nodeExecutor;
  private final int maxParallelNodes;
  private final boolean parallelAllPlans;
  private final ReflectionCoordinator reflection;
  private final WorkflowMemoryContext memoryContext;
  private final dev.workbench.store.RunIterationRecordService iterations;
  private final dev.workbench.tool.ToolApprovalService approvals;
  /** 节点模型覆盖读取入口；空值表示沿用任务级模型。 */
  private final dev.workbench.planning.PlanNodeModelOverrideStore modelOverrides;
  /** 交接归因回写入口；首调后按摘录命中推进状态。 */
  private final dev.workbench.store.HandoffAttributionStore attributions;
  private final org.springframework.context.ApplicationEventPublisher publisher;
  private final dev.workbench.store.EvidenceLedgerService evidenceLedger;
  /** 2.2 来源旁路独立开关；A 批只读不依赖。旧手工构造测试留空时视为关闭。 */
  @Autowired(required = false)
  private dev.workbench.store.TeachingSettings teachingSettings;

  /** 每个运行已放行的断点节点；重入调度后仍有效，运行终结时清理。 */
  private final Map<String, Set<String>> releasedBreakpoints =
      new java.util.concurrent.ConcurrentHashMap<>();

  WorkflowScheduler(
      RunEvidenceRecordService evidence,
      AgentAssemblyRecordService agents,
      RunStateStore runs,
      PlanService plans,
      WorkflowExecutionService workflowRuns,
      WorkflowRecoveryService recovery,
      AgentExecutor agent,
      ObjectMapper json,
      List<WorkflowTemplate> templates,
      SystemCheckRegistry checks,
      dev.workbench.task.CostService costs,
      SourceArtifactService sourceArtifacts,
      WorkspaceAuthorizationService workspaceAuthorization,
      dev.workbench.ownership.OwnershipService ownership,
      dev.workbench.privateagent.PrivateAgentCatalog privateAgents,
      dev.workbench.store.GlassboxTraceStore traces,
      @Qualifier("workflowNodeExecutor") ExecutorService nodeExecutor,
      @Value("${workbench.orchestration.max-parallel-nodes:3}") int maxParallelNodes,
      @Value("${workbench.orchestration.parallel-all-plans:false}") boolean parallelAllPlans,
      ReflectionCoordinator reflection,
      WorkflowMemoryContext memoryContext,
      dev.workbench.store.RunIterationRecordService iterations,
      dev.workbench.tool.ToolApprovalService approvals,
      dev.workbench.planning.PlanNodeModelOverrideStore modelOverrides,
      dev.workbench.store.HandoffAttributionStore attributions,
      org.springframework.context.ApplicationEventPublisher publisher) {
    this(
        evidence,
        agents,
        runs,
        plans,
        workflowRuns,
        recovery,
        agent,
        json,
        templates,
        checks,
        costs,
        sourceArtifacts,
        workspaceAuthorization,
        ownership,
        privateAgents,
        traces,
        nodeExecutor,
        maxParallelNodes,
        parallelAllPlans,
        reflection,
        memoryContext,
        iterations,
        approvals,
        modelOverrides,
        attributions,
        publisher,
        null);
  }

  @org.springframework.beans.factory.annotation.Autowired
  WorkflowScheduler(
      RunEvidenceRecordService evidence,
      AgentAssemblyRecordService agents,
      RunStateStore runs,
      PlanService plans,
      WorkflowExecutionService workflowRuns,
      WorkflowRecoveryService recovery,
      AgentExecutor agent,
      ObjectMapper json,
      List<WorkflowTemplate> templates,
      SystemCheckRegistry checks,
      dev.workbench.task.CostService costs,
      SourceArtifactService sourceArtifacts,
      WorkspaceAuthorizationService workspaceAuthorization,
      dev.workbench.ownership.OwnershipService ownership,
      dev.workbench.privateagent.PrivateAgentCatalog privateAgents,
      dev.workbench.store.GlassboxTraceStore traces,
      @Qualifier("workflowNodeExecutor") ExecutorService nodeExecutor,
      @Value("${workbench.orchestration.max-parallel-nodes:3}") int maxParallelNodes,
      @Value("${workbench.orchestration.parallel-all-plans:false}") boolean parallelAllPlans,
      ReflectionCoordinator reflection,
      WorkflowMemoryContext memoryContext,
      dev.workbench.store.RunIterationRecordService iterations,
      dev.workbench.tool.ToolApprovalService approvals,
      dev.workbench.planning.PlanNodeModelOverrideStore modelOverrides,
      dev.workbench.store.HandoffAttributionStore attributions,
      org.springframework.context.ApplicationEventPublisher publisher,
      org.springframework.beans.factory.ObjectProvider<dev.workbench.store.EvidenceLedgerService>
          evidenceLedgerProvider) {
    this.evidenceLedger =
        evidenceLedgerProvider == null ? null : evidenceLedgerProvider.getIfAvailable();
    this.evidence = evidence;
    this.agents = agents;
    this.runs = runs;
    this.plans = plans;
    this.workflowRuns = workflowRuns;
    this.recovery = recovery;
    this.agent = agent;
    this.json = json;
    this.templates =
        templates.stream()
            .collect(Collectors.toUnmodifiableMap(WorkflowTemplate::id, Function.identity()));
    this.checks = checks;
    this.costs = costs;
    this.sourceArtifacts = sourceArtifacts;
    this.workspaceAuthorization = workspaceAuthorization;
    this.ownership = ownership;
    this.privateAgents = privateAgents;
    this.traces = traces;
    this.nodeExecutor = java.util.Objects.requireNonNull(nodeExecutor, "节点执行器不能为空");
    this.maxParallelNodes = Math.max(1, maxParallelNodes);
    this.parallelAllPlans = parallelAllPlans;
    this.reflection = java.util.Objects.requireNonNull(reflection, "反思协调器不能为空");
    this.memoryContext = java.util.Objects.requireNonNull(memoryContext, "项目记忆上下文组件不能为空");
    this.iterations = iterations;
    this.approvals = approvals;
    this.modelOverrides = modelOverrides;
    this.attributions = attributions;
    this.publisher = publisher;
  }

  WorkflowTemplate template(String id) {
    var template = templates.get(id);
    if (template == null) throw new IllegalArgumentException("不支持该工作流模板。");
    return template;
  }

  /** 清理指定运行已放行的断点缓存，供断点取消终结时调用。 */
  void clearReleasedBreakpoints(String runId) {
    if (runId != null) releasedBreakpoints.remove(runId);
  }

  WorkflowPlan plan(String runId) {
    return plans.workflowPlan(runId);
  }

  void approvePlan(String runId, UUID planVersionId) {
    workflowRuns.approveWorkflow(runId, planVersionId);
  }

  void recover(String runId, UUID checkpointId, UUID nextRunId) {
    recovery.recover(runId, checkpointId, nextRunId);
  }

  /** 认领与提交使用同一进程的控制边界，模型执行期间释放运行控制锁。 */
  void execute(
      String runId, WorkflowPlan plan, TaskDefinition task, RunControl control, Object stateLock) {
    execute(runId, plan, task, control, stateLock, false);
  }

  /** 支持断点恢复重入执行：{@code resuming=true} 时跳过重复启动事件与首节点检查点落库。 */
  void execute(
      String runId,
      WorkflowPlan plan,
      TaskDefinition task,
      RunControl control,
      Object stateLock,
      boolean resuming) {
    var activeAgents = java.util.concurrent.ConcurrentHashMap.<UUID>newKeySet();
    try {
      plan.requireTaskAuthorization(task);
      // 执行前复核私有 Agent 归属、版本和归档状态；模型建议不能替代这一步。
      String ownerScope =
          ownership
              .owner(dev.workbench.ownership.OwnershipService.TASK, task.id().toString())
              .orElse(null);
      for (var node : plans.find(runId))
        if (node.definitionRef() != null
            && dev.workbench.privateagent.PrivateAgentCatalog.isPrivate(node.definitionRef()))
          privateAgents.requireRunUse(ownerScope, node.definitionRef());
      workspaceAuthorization.requireCurrent(task.id().toString());
      sourceArtifacts.requireCurrent(task.id().toString());
      if (!resuming) {
        evidence.event(runId, EventType.RUN_STARTED, "已保存的工作流开始执行。");
        control.atBoundary(
            stateLock,
            () -> {
              workflowRuns.checkpointBeforeFirstNode(runId, plan.id(), control.elapsed());
              return null;
            });
      }
      executeDag(runId, plan, task, control, stateLock, activeAgents);
    } catch (dev.workbench.framework.control.PauseYield pause) {
      // 暂停发生在未认领节点的安全边界：运行保持 PAUSED，工作线程立即归还执行器，等待 /resume 重新派发。
      return;
    } catch (StopExecution e) {
      stop(runId, task, activeAgents, control, e.stopCause(), e.getMessage());
    } catch (InterruptedException e) {
      Thread.currentThread().interrupt();
      stop(runId, task, activeAgents, control, StopCause.INTERRUPTED, "进程中断，未结束的模型结果未知。");
    } catch (ModelRateLimitException e) {
      stop(runId, task, activeAgents, control, StopCause.MODEL_RATE_LIMIT, "模型请求被限流拒绝，当前节点无法继续自动重试。");
    } catch (UncertainToolEffectException e) {
      // 凭据版本在发送前被撤销属于确定未发送：必须保留真实原因，不能退化成「写入结果未知」。
      if (credentialRevoked(e)) {
        stop(
            runId,
            task,
            activeAgents,
            control,
            StopCause.UNCLASSIFIED_FAILURE,
            "工作流执行被拒绝：CREDENTIAL_VERSION_REVOKED（凭据版本已撤销，本次调用未发送）。");
      } else {
        stop(runId, task, activeAgents, control, StopCause.TOOL_EFFECT_UNKNOWN, "工具写入结果未知，请先核对工作区状态。");
      }
    } catch (StaleEvidenceException e) {
      stop(runId, task, activeAgents, control, StopCause.CHECK_FAILED, e.getMessage());
    } catch (IllegalArgumentException | IllegalStateException e) {
      // 装配、版本、授权或上下文约束拒绝：保留项目生成的安全原因，便于从运行详情定位。
      String detail = e.getMessage() == null ? "未提供原因。" : e.getMessage();
      if (credentialRevoked(e)) detail = "CREDENTIAL_VERSION_REVOKED：" + detail;
      if (detail.length() > 400) detail = detail.substring(0, 399) + "…";
      stop(runId, task, activeAgents, control, StopCause.UNCLASSIFIED_FAILURE, "工作流执行被拒绝：" + detail);
    } catch (Exception e) {
      stop(runId, task, activeAgents, control, StopCause.UNCLASSIFIED_FAILURE, "工作流执行失败，请查看节点与调用记录。");
    } finally {
      // 终态运行不再需要断点放行记录；暂停中的运行保留，供 /resume 重入后越过已放行断点。
      if (!runs.runSnapshot(runId).status().canCancel()) releasedBreakpoints.remove(runId);
    }
  }

  /**
   * 受控并行执行主循环：每次最多派发配置数量的就绪节点，任一节点结算后立即补充。
   *
   * <p>认领在数据库事务内再次校验依赖与写集互斥；系统检查作为屏障独占执行，避免检查期间工作区被并行写入。
   */
  private void executeDag(
      String runId,
      WorkflowPlan plan,
      TaskDefinition task,
      RunControl control,
      Object stateLock,
      Set<UUID> activeAgents)
      throws InterruptedException, com.fasterxml.jackson.core.JsonProcessingException {
    CompletionService<NodeOutcome> completion = new ExecutorCompletionService<>(nodeExecutor);
    int effectiveMax =
        parallelAllPlans || !plans.revisionEdges(runId).isEmpty() ? maxParallelNodes : 1;
    var inFlight = new java.util.LinkedHashMap<UUID, Future<NodeOutcome>>();
    // 已放行断点必须按 runId 托管在进程级：/,resume 会重新进入本方法，栈内局部集合会被重置而无限重中断点。
    var releasedBreakpoints =
        this.releasedBreakpoints.computeIfAbsent(
            runId, ignored -> java.util.concurrent.ConcurrentHashMap.newKeySet());
    boolean checkInFlight = false;
    boolean draining = false;
    boolean fanOut = false;
    Throwable failure = null;
    try {
      while (true) {
        if (failure == null && !draining) {
          var nodes = plans.checkedWorkflowNodes(runId, plan);
          if (settled(nodes)) return;
          boolean submitted = false;
          if (!checkInFlight) {
            for (var node : plans.readyNodes(nodes)) {
              if (inFlight.containsKey(node.id())) continue;
              boolean breakpoint = breakpointHit(runId, node, releasedBreakpoints);
              // 断点必须在认领之前判定：同批已有在途节点时先等它们排空，随后落 PAUSED；
              // 绝不能因为「在途非空」就跳过断点判断，把设了断点的节点偷偷跑完并产生副作用。
              if (breakpoint && !inFlight.isEmpty()) break;
              if (node.systemCheck() && !inFlight.isEmpty()) break;
              if (!node.systemCheck() && inFlight.size() >= effectiveMax) break;
              if (!inFlight.isEmpty() && (effectiveMax <= 1 || !fanOut)) continue;
              if (!inFlight.isEmpty() && !parallelSafe(runId, node, inFlight.keySet())) continue;
              if (breakpoint) {
                releasedBreakpoints.add(node.id().toString());
                control.pauseAtBreakpoint(
                    stateLock, "命中节点断点：" + node.label() + "；请检查上游交接与上下文后点击「继续」放行。");
              }
              try {
                if (node.systemCheck()) {
                  var claimed =
                      control.atBoundary(
                          stateLock,
                          () -> workflowRuns.claimWorkflowCheck(runId, plan.id(), node.id()));
                  workflowRuns.requireWorkspaceCurrent(claimed.workspaceGuard());
                  checkInFlight = true;
                  inFlight.put(
                      node.id(),
                      completion.submit(() -> runCheck(runId, task, claimed, control, stateLock)));
                } else {
                  var attempt =
                      control.atBoundary(
                          stateLock,
                          () ->
                              workflowRuns.claimWorkflowNode(
                                  runId, plan.id(), node.id(), task.goal(), effectiveMax));
                  activeAgents.add(UUID.fromString(attempt.agentId()));
                  workflowRuns.requireWorkspaceCurrent(attempt.workspaceGuard());
                  inFlight.put(
                      node.id(),
                      completion.submit(() -> runAgent(runId, task, attempt, control, stateLock)));
                }
                submitted = true;
                if (checkInFlight) break;
              } catch (IllegalStateException conflict) {
                // 仅跳过可重试的调度竞争；证据失效、授权或计划损坏必须带原始原因终止。
                String message = conflict.getMessage() == null ? "" : conflict.getMessage();
                if (!(message.contains("写集")
                    || message.contains("就绪步骤")
                    || message.contains("并行节点数量")
                    || message.contains("不再是计划中的"))) {
                  throw conflict;
                }
              }
            }
          }
          if (!submitted && inFlight.isEmpty()) {
            throw new IllegalStateException("工作流没有可继续执行的节点；可能存在未结算状态或不可调度的计划。");
          }
        }

        if (inFlight.isEmpty()) break;
        NodeOutcome outcome = await(completion);
        inFlight.remove(outcome.nodeId());
        if (outcome.systemCheck()) checkInFlight = false;
        if (draining) {
          if (outcome.agentId() != null) activeAgents.remove(outcome.agentId());
          continue;
        }
        if (failure != null) continue;

        if (outcome.error() != null) {
          if (outcome.error() instanceof ModelRateLimitException rejected) {
            control.finishModel(
                outcome.agentId().toString(),
                InvocationStatus.FAILED,
                null,
                null,
                rejected.getMessage());
            boolean requeued =
                control.atBoundary(
                    stateLock,
                    () ->
                        control.hasModelRetryBudget(outcome.nodePolicy())
                            && workflowRuns.requeueAfterRateLimit(
                                runId, plan.id(), outcome.agentId().toString()));
            if (!requeued) {
              failure = rejected;
              cancelAll(completion, inFlight);
            } else {
              activeAgents.remove(outcome.agentId());
              control.waitForModelRetry();
            }
            continue;
          }
          if (outcome.error() instanceof RuntimeException runtime) {
            failure = runtime;
          } else {
            failure = new IllegalStateException("节点执行失败，请查看节点与调用记录。", outcome.error());
          }
          cancelAll(completion, inFlight);
          continue;
        }

        if (outcome.agentId() != null) activeAgents.remove(outcome.agentId());
        fanOut = true;
        if (outcome.systemCheck()) {
          boolean ended =
              control.atBoundary(
                  stateLock,
                  () ->
                      workflowRuns.finishWorkflowCheck(
                          runId,
                          plan.id(),
                          outcome.checkId(),
                          outcome.checkResult(),
                          control.rounds(),
                          control.tools(),
                          control.elapsed()));
          if (ended) {
            cancelAll(completion, inFlight);
            return;
          }
          continue;
        }

        String verdictJson = null;
        var decision =
            reflection.decide(
                runId,
                outcome.claimed().node(),
                verdictSource(outcome.result(), outcome.fullResult()));
        // 达到修订上限（EXHAUSTED）同样携带裁决：结算时据此转入 BLOCKED/HUMAN_REVIEW_REQUIRED，
        // 绝不因为「不再重试」而把运行错结为 COMPLETED。
        if (carriesCriticVerdict(decision))
          verdictJson = json.writeValueAsString(decision.verdict());
        final String criticVerdict = verdictJson;
        var settlement =
            control.atBoundary(
                stateLock,
                () ->
                    workflowRuns.settleWorkflowNode(
                        runId,
                        plan.id(),
                        outcome.agentId().toString(),
                        outcome.result(),
                        control.rounds(),
                        control.tools(),
                        control.elapsed(),
                        criticVerdict));
        if (settlement.runEnded()) {
          if (!inFlight.isEmpty()) {
            // 运行已终止（完成/阻塞/取消）：立即取消在途并行节点，绝不留下 RUNNING 孤儿等待自然结束。
            draining = true;
            cancelAll(completion, inFlight);
            inFlight.clear();
          }
          return;
        }
      }
    } finally {
      cancelAll(completion, inFlight);
    }
    if (failure != null) {
      if (failure instanceof RuntimeException runtime) throw runtime;
      throw new IllegalStateException("节点执行失败。", failure);
    }
  }

  /**
   * 真并行只对“写集非空且互不重叠”的就绪节点开放。
   *
   * <p>只读/纯文本节点按顺序执行，避免同时消耗共享预算或让两个读取分支争抢同一观察窗口； 独立写分支仍可并发，且数据库认领会再次验证写集互斥。
   */
  private boolean parallelSafe(
      String runId, dev.workbench.framework.workflow.plan.PlanNode candidate, Set<UUID> inFlight) {
    var specs = plans.specsByNode(runId);
    var candidateSpec = specs.get(candidate.id());
    if (candidateSpec == null || candidateSpec.writeFiles().isEmpty()) return false;
    var writes = new java.util.HashSet<>(candidateSpec.writeFiles());
    for (UUID nodeId : inFlight) {
      var spec = specs.get(nodeId);
      if (spec == null || spec.writeFiles().isEmpty()) return false;
      if (spec.writeFiles().stream().anyMatch(writes::contains)) return false;
    }
    return true;
  }

  private static boolean settled(List<dev.workbench.framework.workflow.plan.PlanNode> nodes) {
    return nodes.stream()
        .allMatch(
            node ->
                node.status() == dev.workbench.framework.workflow.plan.PlanNodeStatus.COMPLETED
                    || node.status()
                        == dev.workbench.framework.workflow.plan.PlanNodeStatus.REUSED);
  }

  private static NodeOutcome await(CompletionService<NodeOutcome> completion)
      throws InterruptedException {
    try {
      return completion.take().get();
    } catch (java.util.concurrent.ExecutionException e) {
      var cause = e.getCause();
      if (cause instanceof RuntimeException runtime) throw runtime;
      throw new IllegalStateException("节点执行失败。", cause);
    }
  }

  /** 取消在途任务并等待其结束，保证停止结算不会与迟到节点写入交错。 */
  private static void cancelAll(
      CompletionService<NodeOutcome> completion,
      java.util.Map<UUID, Future<NodeOutcome>> inFlight) {
    for (var future : inFlight.values()) future.cancel(true);
    for (int index = 0; index < inFlight.size(); index++) {
      try {
        completion.take().get();
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        return;
      } catch (java.util.concurrent.ExecutionException
          | java.util.concurrent.CancellationException ignored) {
        // 已取消或失败的节点不再影响已终止运行。
      }
    }
    inFlight.clear();
  }

  /**
   * 节点是否命中「尚未放行」的用户断点。
   *
   * <p>系统检查节点同样可以被用户打断点（前端检查器对两类节点都开放），因此不能再按节点类型排除：
   * 断点必须在认领前生效，否则「打了断点却没停」会让用户误以为检查点没有执行。
   */
  private boolean breakpointHit(String runId, PlanNode node, Set<String> released) {
    return traces != null
        && !released.contains(node.id().toString())
        && traces.planControl(runId).breakpoints().contains(node.id().toString());
  }

  private NodeOutcome runAgent(
      String runId,
      TaskDefinition task,
      WorkflowExecutionService.ClaimedNode attempt,
      RunControl control,
      Object stateLock) {
    try {
      // executeAttempt 返回未截断正文：审查裁决必须基于完整输出，展示与落库再用 1900 字摘要。
      String full = executeAttempt(runId, task, attempt, control, stateLock);
      return NodeOutcome.agent(attempt, limited(full, 1900), full, null);
    } catch (Throwable error) {
      return NodeOutcome.agent(attempt, null, null, error);
    }
  }

  /**
   * 审查裁决的输入：必须取未截断正文。
   *
   * <p>旧实现把 1900 字截断结果交给解析器，末尾的 `REVISE_REQUIRED` 一旦被截掉就会被默认判成 `APPROVED`，
   * 等于静默放行了需要返工的交付。
   */
  static String verdictSource(String displayResult, String fullResult) {
    return fullResult == null || fullResult.isBlank() ? displayResult : fullResult;
  }

  private NodeOutcome runCheck(
      String runId,
      TaskDefinition task,
      WorkflowExecutionService.ClaimedCheck claimed,
      RunControl control,
      Object stateLock) {
    SystemCheckResult result;
    try {
      result =
          checks
              .resolve(claimed.node().checkRef())
              .run(
                  new SystemCheckRequest(
                      UUID.fromString(runId),
                      task,
                      claimed.node().id(),
                      claimed.node().key(),
                      claimed.node().label(),
                      claimed.node().checkRef(),
                      claimed.inputs(),
                      control::check));
    } catch (StopExecution stop) {
      return NodeOutcome.check(claimed, null, stop);
    } catch (RuntimeException failure) {
      result = SystemCheckResult.blocked("系统检查执行失败，不能确认检查条件。", failure.getClass().getSimpleName());
    }
    return NodeOutcome.check(claimed, result, null);
  }

  private record NodeOutcome(
      UUID nodeId,
      UUID agentId,
      WorkflowExecutionService.ClaimedNode claimed,
      String checkId,
      SystemCheckResult checkResult,
      String result,
      String fullResult,
      Throwable error,
      RunControl.NodePolicy nodePolicy) {
    static NodeOutcome agent(
        WorkflowExecutionService.ClaimedNode claimed,
        String result,
        String fullResult,
        Throwable error) {
      var node = claimed.node();
      var policy =
          node.budget() == null ? null : new RunControl.NodePolicy(node.id(), node.budget());
      return new NodeOutcome(
          node.id(),
          UUID.fromString(claimed.agentId()),
          claimed,
          null,
          null,
          result,
          fullResult,
          error,
          policy);
    }

    static NodeOutcome check(
        WorkflowExecutionService.ClaimedCheck claimed, SystemCheckResult result, Throwable error) {
      return new NodeOutcome(
          claimed.node().id(), null, null, claimed.checkId(), result, null, null, error, null);
    }

    boolean systemCheck() {
      return checkId != null;
    }
  }

  private String executeAttempt(
      String runId,
      TaskDefinition task,
      WorkflowExecutionService.ClaimedNode attempt,
      RunControl control,
      Object stateLock)
      throws InterruptedException, com.fasterxml.jackson.core.JsonProcessingException {
    var node = attempt.node();
    var nodePolicy =
        node.budget() == null ? null : new RunControl.NodePolicy(node.id(), node.budget());
    // 候选计划使用节点规格的读写子集；历史模板继续使用任务级文件范围。
    var spec = plans.requireNodeSpec(runId, node.id(), task);
    var files =
        spec != null
            ? spec.readFiles()
            : node.workspaceRead() ? task.fileScopes() : List.<String>of();
    var writeFiles =
        spec != null ? spec.writeFiles() : node.workspaceWrite() ? files : List.<String>of();
    String nodeWorkspaceId = files.isEmpty() ? null : task.workspaceId();
    String criticFeedback = reflection.criticFeedback(runId, node.id());
    // 动态工作流此前完全忽略 memoryEnabled；这里与静态运行入口对齐，按混合评分召回并落库引用。
    var loadedMemory = memoryContext.loadWithEvidence(task, runId);
    // 节点模型覆盖：只有显式写入时才改变任务级模型；user 模式必须带连接，其余模式清空连接避免误用。
    var nodeModelOverride = modelOverrides.find(runId, node.id().toString()).orElse(null);
    // 节点覆盖 > 私有 Agent 固定模型 > 任务级模型；执行器直接消费该结果，不再反向覆盖。
    var fixedModel =
        node.definitionRef() != null && privateAgents.isPrivateReference(node.definitionRef())
            ? privateAgents.fixedModelMode(node.definitionRef())
            : java.util.Optional.<dev.workbench.domain.ModelMode>empty();
    var effectiveModelMode =
        nodeModelOverride == null
            ? fixedModel.orElse(task.modelMode())
            : dev.workbench.domain.ModelMode.fromCode(nodeModelOverride.mode());
    String effectiveConnectionId =
        nodeModelOverride == null
            ? task.modelConnectionId()
            : "user".equals(nodeModelOverride.mode()) ? nodeModelOverride.connectionId() : null;
    String memorySection = loadedMemory.promptSection();
    // 同任务迭代：本轮调改要求与上一轮交付摘要必须进入节点提示词，否则第二轮仍会重复首轮行为。
    String iterationSection = iterationSection(runId);
    var input =
        new StepInput(
            task.goal(),
            node.label(),
            task.entryKind().guidance(),
            task.constraints(),
            task.acceptanceCriteria(),
            files,
            sourceArtifacts.constraints(task.id().toString()),
            attempt.dependencies(),
            attempt.attemptNumber(),
            attempt.revisionIndex(),
            criticFeedback,
            memorySection,
            spec == null ? List.of() : spec.acceptanceCriteria(),
            iterationSection);
    String id = attempt.agentId();
    var handoffTexts = new java.util.LinkedHashMap<String, String>();
    for (var dependency : attempt.dependencies()) {
      if (dependency.kind() == dev.workbench.framework.workflow.plan.PlanNodeKind.SYSTEM_CHECK)
        continue;
      if (dependency.result() == null || dependency.result().isBlank()) continue;
      handoffTexts.put(dependency.dependencyNodeId().toString(), dependency.result());
    }
    var request =
        new AgentExecutionRequest(
                node.role(),
                id,
                stepInput(runId, task, attempt, json.writeValueAsString(input), loadedMemory.matches(), inputOriginsFor(attempt)),
                nodeWorkspaceId,
                files,
                !writeFiles.isEmpty(),
                task.scenario(),
                effectiveModelMode,
                CheckpointStage.BEFORE_TOOL,
                null,
                new ControlledAgentRuntime(
                    runId,
                    id,
                    control,
                    agents,
                    runs,
                    evidence,
                    nodePolicy,
                    costs,
                    workspaceAuthorization,
                    traces,
                    task.locale(),
                    approvals,
                    publisher,
                    node.id().toString(),
                    attributions,
                    handoffTexts)
                    .withModelConnection(effectiveConnectionId)
                    .withEvidenceLedger(evidenceLedger),
                node.definitionRef(),
                node.definitionSha256(),
                writeFiles)
            .withModelConnection(effectiveConnectionId)
            .withLocale(task.locale())
            .withRuntimeRagEnabled(task.runtimeRagEnabled())
            // 冻结记忆正文与记忆证据同源：装配快照与 Prompt 前缀块不能来自两次召回。
            .withMemorySection(memorySection)
            // 同一次尝试的 Prompt 与装配快照必须使用同一批记忆证据，避免两次查库之间被删除导致矛盾。
            .withResolvedMemories(loadedMemory.matches());
    // 交给执行器的是完整正文；摘要与截断只发生在落库与页面展示层。
    return agent.execute(request);
  }
  /** 因写效果被包装成「结果未知」时，仍要识别发送前就已确定的凭据撤销。 */
  private static boolean credentialRevoked(Throwable error) {
    Throwable cursor = error;
    for (int depth = 0; cursor != null && depth < 8; depth++, cursor = cursor.getCause()) {
      if (cursor
          instanceof
          dev.workbench.privateagent.PrivateToolSecretService.CredentialVersionRevoked) {
        return true;
      }
    }
    return false;
  }

  private void stop(
      String runId,
      TaskDefinition task,
      Set<UUID> agentIds,
      RunControl control,
      StopCause cause,
      String reason) {
    // 检查阻塞等运行状态没有对应的调用终态；此时只结算运行与节点，不伪造调用状态。
    InvocationStatus status =
        switch (cause.status()) {
          case COMPLETED, FAILED, CANCELLED, LIMITED, INTERRUPTED ->
              InvocationStatus.fromRunStatus(cause.status());
          default -> null;
        };
    if (status != null) {
      if (agentIds == null || agentIds.isEmpty()) {
        control.finishModel(status, null, null, reason);
        control.finishTool(status, null, reason);
      } else {
        for (UUID agentId : agentIds) {
          control.finishModel(agentId.toString(), status, null, null, reason);
          control.finishTool(agentId.toString(), status, null, reason, null);
        }
      }
    }
    workflowRuns.finishParallelStoppedRun(
        runId,
        agentIds == null ? List.of() : List.copyOf(agentIds),
        cause,
        reason,
        control.rounds(),
        control.tools(),
        control.elapsed(),
        systemStopHandoff(runId, task, agentIds, cause, reason));
  }

  /**
   * 非成功停机时补一条真实的系统交接，保持玻璃盒「交接」视图对新运行同样完整。
   *
   * <p>只登记真实存在的事实：运行标识、已认领并正在执行的实例、该实例所在节点的角色、停止原因与安全说明。
   * 没有在途实例、或停止原因在交接状态枚举里没有对应项（例如 BLOCKED）时保持为空，绝不编造交接。
   */
  private dev.workbench.domain.Handoff systemStopHandoff(
      String runId, TaskDefinition task, Set<UUID> agentIds, StopCause cause, String reason) {
    if (agentIds == null || agentIds.isEmpty()) return null;
    dev.workbench.domain.HandoffStatus handoffStatus;
    try {
      handoffStatus = dev.workbench.domain.HandoffStatus.valueOf(cause.status().name());
    } catch (IllegalArgumentException unavailable) {
      return null;
    }
    var nodes = plans.find(runId);
    String agentId = null;
    dev.workbench.domain.HandoffParty sender = null;
    // 遍历全部在途实例找到对应节点角色，避免并行停机时首个实例未绑定节点角色导致漏记系统交接。
    for (UUID candidateId : agentIds) {
      String candidateText = candidateId.toString();
      var found =
          nodes.stream()
              .filter(
                  node ->
                      candidateText.equals(node.agentId() == null ? null : node.agentId().toString()))
              .findFirst()
              .map(
                  node ->
                      switch (node.role()) {
                        case ANALYST -> dev.workbench.domain.HandoffParty.ANALYSIS_AGENT;
                        case CODER -> dev.workbench.domain.HandoffParty.CODING_AGENT;
                        case REVIEWER -> dev.workbench.domain.HandoffParty.REVIEW_AGENT;
                      })
              .orElse(null);
      if (found != null) {
        agentId = candidateText;
        sender = found;
        break;
      }
    }
    if (sender == null) return null;
    return new dev.workbench.domain.Handoff(
        task.id().toString(),
        runId,
        agentId,
        sender,
        dev.workbench.domain.HandoffParty.COORDINATOR,
        task.goal(),
        List.of("该交接由系统在运行终止时登记，未完成或未知内容不能视为成功"),
        handoffStatus,
        reason,
        runId,
        evidence.toolEvidence(runId),
        dev.workbench.domain.HandoffSource.SYSTEM,
        null);
  }

  /**
   * 反思裁决是否必须随节点结算落库。
   *
   * <p>{@code EXHAUSTED}（达到修订上限）与 {@code REVISE} 都携带裁决，{@code APPROVED} 同样需要留下证据；
   * 只有「不是审查节点」才没有裁决。此前只按 {@code revisionRequired()} 判断，导致 EXHAUSTED 的裁决被丢弃， 结算时看不到修订上限，运行被错结为
   * COMPLETED。
   */
  static boolean carriesCriticVerdict(ReflectionCoordinator.Decision decision) {
    return decision != null && decision.verdict() != null;
  }

  private static String limited(String text, int max) {
    return text.length() <= max ? text : text.substring(0, max - 1) + "…";
  }

  /**
   * 为同任务调改迭代覆盖本轮生效的模型模式与 BYOK 连接；首轮或未覆盖时原样返回。
   *
   * <p>不修改数据库中的 {@code tasks} 记录，从而保证首轮与历史轮次的原始任务定义不可变，
   * 同时确保动态工作流、恢复重入与遗留直线执行路径都真实按本轮选定的模型运行。
   */
  TaskDefinition effectiveTask(String runId, TaskDefinition task) {
    return effectiveTask(runId, task, iterations);
  }

  static TaskDefinition effectiveTask(
      String runId,
      TaskDefinition task,
      dev.workbench.store.RunIterationRecordService iterations) {
    if (iterations == null || task == null) return task;
    return iterations
        .note(runId)
        .map(
            note -> {
              if (note.modelMode() == null || note.modelMode().isBlank()) return task;
              dev.workbench.domain.ModelMode overrideMode =
                  dev.workbench.domain.ModelMode.fromCode(note.modelMode());
              String overrideConnection =
                  overrideMode == dev.workbench.domain.ModelMode.USER
                      ? note.modelConnectionId()
                      : null;
              if (overrideMode == task.modelMode()
                  && java.util.Objects.equals(overrideConnection, task.modelConnectionId()))
                return task;
              return new TaskDefinition(
                  task.id(),
                  task.goal(),
                  task.scenario(),
                  overrideMode,
                  task.workspaceId(),
                  task.fileScope(),
                  task.writeEnabled(),
                  task.bugId(),
                  task.memoryEnabled(),
                  task.constraints(),
                  task.acceptanceCriteria(),
                  task.entryKind(),
                  task.fileScopes(),
                  task.roleBudgets(),
                  task.toolBudgets(),
                  overrideConnection,
                  task.locale(),
                  task.runtimeRagEnabled());
            })
        .orElse(task);
  }

  /**
   * 本轮迭代的上下文段落。
   *
   * <p>只有当前运行确实由调改迭代创建时才追加；首轮运行返回 {@code null}，提示词结构与历史完全一致。
   */
  private String iterationSection(String runId) {
    if (iterations == null) return null;
    return iterations
        .note(runId)
        .map(
            note ->
                "同任务第 "
                    + note.roundIndex()
                    + " 轮调改要求（用户在上轮交付后提出，必须逐条满足）："
                    + note.feedback()
                    + (note.targetNodeKey() == null ? "" : "\n本轮重点修订节点：" + note.targetNodeKey())
                    + (note.previousSummary() == null
                        ? ""
                        : "\n上一轮交付结论摘要（只作为背景，不能当作已通过验证）：" + note.previousSummary()))
        .orElse(null);
  }

  private static AgentInput stepInput(
      String runId,
      TaskDefinition task,
      WorkflowExecutionService.ClaimedNode attempt,
      String text,
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.MemoryMatchView>
          memoryMatches,
      List<AgentInput.Origin> origins) {
    var sources = new java.util.ArrayList<AgentInput.Source>();
    sources.add(new AgentInput.Source(AgentInput.Kind.TASK, task.id().toString(), null));
    sources.add(
        new AgentInput.Source(AgentInput.Kind.WORKFLOW_NODE, attempt.node().id().toString(), null));
    // 记忆来源必须与文本段落来自同一批冻结匹配，装配视图才能还原「哪些项目背景进入了本次 Prompt」。
    for (var match : memoryMatches)
      sources.add(
          new AgentInput.Source(AgentInput.Kind.MEMORY, match.memoryId(), match.version()));
    for (var dependency : attempt.dependencies()) {
      if (dependency.kind() == dev.workbench.framework.workflow.plan.PlanNodeKind.SYSTEM_CHECK) {
        sources.add(
            new AgentInput.Source(
                AgentInput.Kind.SYSTEM_CHECK, dependency.checkId().toString(), null));
        continue;
      }
      sources.add(
          new AgentInput.Source(
              AgentInput.Kind.WORKFLOW_ATTEMPT, dependency.attemptId().toString(), null));
      for (var evidence : dependency.toolEvidence())
        sources.add(
            new AgentInput.Source(
                AgentInput.Kind.TOOL_CALL, evidence.toolCallId().toString(), evidence.version()));
    }
    return new AgentInput(runId, text, sources, List.of(), origins);
  }

  /**
   * 2.2 B 批来源旁路：显式开关打开时，在同一次 StepInput 构造中把每个依赖的文本字段与工具证据引用
   * 映射为待定来源提示（不写库；只有 ControlledModel 在最终真实输入块上定位成功才保存）。
   *
   * <p>字段枚举只描述来源字段，不携带正文：
   *
   * <ul>
   *   <li>{@code RESULT}：依赖的 result 文本进入本次输入 JSON 的 dependencies[ordinal].result；
   *   <li>{@code EVIDENCE}：依赖的 evidence 字段非空时记录同一次输入的 evidence 字段来源；
   *   <li>{@code TOOL_EVIDENCE}：依赖携带的每条工具回执引用（toolCallId）单独记录，来源类型 TOOL_CALL，
   *       来源执行标识就是该工具调用身份。它只说明“交接材料里带着这份回执引用”，不说明下游执行了工具，
   *       也不是下游自己调用工具的证据。
   * </ul>
   *
   * <p>任何一条依赖形态不明或 result 空白时整组省略，避免把不完整的父集合说成唯一来源；多父按
   * inputOrdinal 各自保留。超过每块 64 条或任一 identity 缺失时整组返回空，不重试模型、不改模型可见文本。
   * 不按结果文字搜索父来源。
   */
  private List<AgentInput.Origin> inputOriginsFor(
      WorkflowExecutionService.ClaimedNode attempt) {
    if (teachingSettings == null || !teachingSettings.isCaptureOrigins()) return List.of();
    if (attempt == null || attempt.attemptId() == null) return List.of();
    var dependencies = attempt.dependencies();
    if (dependencies == null || dependencies.isEmpty() || dependencies.size() > 64) return List.of();
    return originsForDependencies(attempt.attemptId().toString(), dependencies);
  }

  /**
   * 同一次 StepInput 构造的纯映射（包内可直接单测）。返回空列表表示整组省略：任何一条依赖的
   * result 空白、身份缺失或总数超过 64 条，都不写部分来源；不读取任何结果文字来猜父来源。
   */
  static List<AgentInput.Origin> originsForDependencies(
      String receiverAttemptId, List<WorkflowExecutionService.WorkflowInput> dependencies) {
    if (receiverAttemptId == null || receiverAttemptId.isBlank()) return List.of();
    if (dependencies == null || dependencies.isEmpty() || dependencies.size() > 64) return List.of();
    var origins = new java.util.ArrayList<AgentInput.Origin>(dependencies.size() * 2);
    for (int ordinal = 0; ordinal < dependencies.size(); ordinal++) {
      var dependency = dependencies.get(ordinal);
      if (dependency == null || dependency.result() == null || dependency.result().isBlank())
        return List.of();
      if (dependency.dependencyNodeId() == null) return List.of();
      String sourceKind;
      String sourceExecutionId;
      if (dependency.kind() == dev.workbench.framework.workflow.plan.PlanNodeKind.SYSTEM_CHECK) {
        if (dependency.checkId() == null) return List.of();
        sourceKind = "SYSTEM_CHECK";
        sourceExecutionId = dependency.checkId().toString();
      } else {
        if (dependency.attemptId() == null) return List.of();
        sourceKind = "WORKFLOW_ATTEMPT";
        sourceExecutionId = dependency.attemptId().toString();
      }
      String dependencyNodeId = dependency.dependencyNodeId().toString();
      origins.add(
          new AgentInput.Origin(
              receiverAttemptId,
              dependencyNodeId,
              sourceKind,
              dependencyNodeId,
              sourceExecutionId,
              ordinal,
              "RESULT",
              null,
              "DERIVED_FROM",
              1));
      if (dependency.evidence() != null && !dependency.evidence().isBlank()) {
        origins.add(
            new AgentInput.Origin(
                receiverAttemptId,
                dependencyNodeId,
                sourceKind,
                dependencyNodeId,
                sourceExecutionId,
                ordinal,
                "EVIDENCE",
                null,
                "DERIVED_FROM",
                1));
      }
      for (var toolEvidence : dependency.toolEvidence()) {
        if (toolEvidence == null || toolEvidence.toolCallId() == null) return List.of();
        origins.add(
            new AgentInput.Origin(
                receiverAttemptId,
                dependencyNodeId,
                "TOOL_CALL",
                dependencyNodeId,
                toolEvidence.toolCallId().toString(),
                ordinal,
                "TOOL_EVIDENCE",
                null,
                "DERIVED_FROM",
                1));
      }
      if (origins.size() > 64) return List.of();
    }
    return List.copyOf(origins);
  }

  /** 节点输入：任务契约、节点规格验收条件与本轮迭代要求分开列出，避免把未验证内容当作已通过。 */
  private record StepInput(
      String goal,
      String step,
      String entryGuidance,
      List<String> constraints,
      List<String> acceptanceCriteria,
      List<String> authorizedFiles,
      List<String> sourceArtifacts,
      List<WorkflowExecutionService.WorkflowInput> dependencies,
      int attemptNumber,
      int revisionIndex,
      String criticFeedback,
      String memoryContext,
      List<String> nodeAcceptanceCriteria,
      String iterationRequirement) {}
}
