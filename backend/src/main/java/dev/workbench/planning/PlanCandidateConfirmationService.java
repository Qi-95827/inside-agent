package dev.workbench.planning;

import dev.workbench.domain.ExecutionScope;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunLimits;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.persistence.entity.PlanCandidateEntity;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 候选确认：复核摘要、权限、预算、工作区与当前计划规则，并在一个事务内把 READY 候选物化为唯一的运行。
 *
 * <p>确认前复核候选摘要、输入摘要、输入版本、当前分组最新版本、工作区基线与文件版本；创建事务内再锁住候选行复核一次，重复确认返回已有运行而不是再派发。
 */
class PlanCandidateConfirmationService {
  /**
   * 候选计划物化运行的兜底预算。
   *
   * <p>候选计划节点通常不声明预算，若整份 {@link RunLimits} 全为 {@code null}，一旦模型陷入循环就没有任何
   * 平台侧停机防线。这里给出保守默认值，仍可被用户显式预算覆盖。
   */
  static RunLimits defaultRunLimits() {
    return new RunLimits(12, 12, 6, null, 3, 240, 10, 10);
  }

  private final PlanCandidateStoreService store;
  private final PlanCandidateWorkspaceService workspaces;
  private final PlanCandidateValidator validator;
  private final ExecutionScopeResolver scopes;
  private final CandidateRunPersister taskCreations;
  private final CandidateRunDispatcher runs;
  private final PlanningRunReader records;
  private final CandidateBudgetValidator budgetValidator;
  private final dev.workbench.modelconnection.ModelConnectionService connections;
  private final dev.workbench.modelconnection.ModelPolicyService modelPolicies;
  private final TransactionTemplate tx;

  PlanCandidateConfirmationService(
      PlanCandidateStoreService store,
      PlanCandidateWorkspaceService workspaces,
      PlanCandidateValidator validator,
      ExecutionScopeResolver scopes,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      PlanningRunReader records,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.modelconnection.ModelPolicyService modelPolicies,
      CandidateBudgetValidator budgetValidator,
      TransactionTemplate tx) {
    this.store = store;
    this.workspaces = workspaces;
    this.validator = validator;
    this.scopes = scopes;
    this.taskCreations = taskCreations;
    this.runs = runs;
    this.records = records;
    this.connections = connections;
    this.modelPolicies = modelPolicies;
    this.budgetValidator = budgetValidator;
    this.tx = tx;
  }

  PlanCandidateService.Confirmed confirm(String id, PlanCandidateService.ConfirmRequest request) {
    ExecutionScope scope = scopes.current();
    PlanCandidateEntity row = store.requireById(id, scope.ownerScopeKey());
    requireMatchingSummaries(row, request);
    // 已确认的候选再次确认时返回原运行，不再创建或派发。
    if (row.getRunId() != null) return confirmed(row.getRunId());
    requireConfirmable(row, request);
    PlanCandidateInput input = store.read(row.getInputJson(), PlanCandidateInput.class);
    PlanCandidateDraft draft = store.read(row.getCandidateJson(), PlanCandidateDraft.class);
    workspaces.requireCurrent(row, input);
    var validated = requireCurrentPlan(draft, input, row);
    boolean legacyFallback = modelPolicies == null || modelPolicies.legacyFallbackAllowed();
    String requestedText =
        request.modelMode() == null || request.modelMode().isBlank()
            ? null
            : request.modelMode().strip();
    if (requestedText == null && !legacyFallback)
      throw new dev.workbench.framework.api.CodedClientException(
          dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
          "确认运行必须显式声明 modelMode 并选择已启用的自有模型连接（BYOK/Ollama）；"
              + "连接标识本身不能反向推断模型意图。");
    ModelMode requestedMode = ModelMode.fromCode(requestedText == null ? "mock" : requestedText);
    // 先裁决模式，再决定是否解析连接：非 USER 模式绝不触碰 modelConnectionId，避免把显式 MOCK/DEEPSEEK
    // 或缺失模式静默改写成 BYOK。
    String connectionId = null;
    if (requestedMode == ModelMode.USER) {
      connectionId =
          request.modelConnectionId() == null || request.modelConnectionId().isBlank()
              ? null
              : connections.requireEnabledOwned(request.modelConnectionId());
      if (connectionId == null) {
        if (!legacyFallback)
          throw new dev.workbench.framework.api.CodedClientException(
              dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
              "确认 BYOK 运行必须显式提供 modelConnectionId（不再静默回退默认连接）。");
        connectionId =
            connections
                .defaultConnectionId()
                .orElseThrow(() -> new IllegalArgumentException("请先在「设置 → 模型与 API Key」配置并启用模型连接。"));
      }
    } else if (modelPolicies != null) {
      if (requestedMode == ModelMode.MOCK) modelPolicies.requireMockAllowed("候选确认");
      if (requestedMode == ModelMode.DEEPSEEK) modelPolicies.requireHostLegacyAllowed("候选确认");
    }
    var actualModes = actualModes(validated.nodes(), requestedMode);
    requireAllowedNodeModes(validated.nodes(), requestedMode, connectionId, legacyFallback);
    BudgetPricing pricing =
        request.maxCostMicros() == null
            ? null
            : budgetValidator.requireBudgetPricingFor(
                priceRequests(validated.nodes(), requestedMode, connectionId),
                request.maxCostMicros());
    ModelMode mode = actualModes.size() == 1 ? actualModes.iterator().next() : requestedMode;
    String workspaceId = workspaces.prepare(row, input);
    var prepared = workspaces.prepareScope(workspaceId, input);
    CandidateRunPlan plan =
        CandidateRunPlanFactory.create(
            validated.normalized(), row.getCandidateSha256(), validated.nodes());
    String taskId = UUID.randomUUID().toString();
    String runId = UUID.randomUUID().toString();
    var task =
        taskDefinition(
            taskId, input, mode, workspaceId, mode == ModelMode.USER ? connectionId : null);
    var limits = limits(request.maxReportedTokens());
    var alreadyCreated = new AtomicReference<String>();
    tx.executeWithoutResult(
        status ->
            materialize(
                id,
                scope,
                request,
                input,
                draft,
                task,
                runId,
                limits,
                plan,
                prepared,
                pricing,
                alreadyCreated));
    if (alreadyCreated.get() != null) return confirmed(alreadyCreated.get());
    // 事务提交后才派发；创建失败时不会留下已派发但没有计划或授权的运行。
    runs.dispatchConfirmed(runId);
    return new PlanCandidateService.Confirmed(runId, taskId, workspaceId);
  }

  /** 事务内锁住候选再复核，避免预检查之后候选或工作区被改写；并发确认只创建一个运行。 */
  private void materialize(
      String id,
      ExecutionScope scope,
      PlanCandidateService.ConfirmRequest request,
      PlanCandidateInput input,
      PlanCandidateDraft draft,
      TaskDefinition task,
      String runId,
      RunLimits limits,
      CandidateRunPlan plan,
      WorkspaceAuthorizationService.Prepared prepared,
      BudgetPricing pricing,
      AtomicReference<String> alreadyCreated) {
    var locked =
        store
            .lockById(id, scope.ownerScopeKey())
            .orElseThrow(() -> new org.springframework.dao.EmptyResultDataAccessException(1));
    if (locked.getRunId() != null) {
      alreadyCreated.set(locked.getRunId());
      return;
    }
    requireConfirmable(locked, request);
    workspaces.requireCurrent(locked, input);
    requireCurrentPlan(draft, input, locked);
    taskCreations.persistFromCandidate(
        task, UUID.fromString(runId), limits, "候选计划已确认并创建运行。", plan, prepared, pricing);
    if (store.consume(id, runId) != 1) throw new IllegalStateException("候选已被其他确认消费，请刷新后查看运行。");
  }

  private PlanCandidateService.Confirmed confirmed(String runId) {
    var run = records.runSnapshot(runId);
    return new PlanCandidateService.Confirmed(
        runId, run.taskId().toString(), taskWorkspace(run.taskId().toString()));
  }

  private String taskWorkspace(String taskId) {
    return records.taskDefinition(taskId).workspaceId();
  }

  /** 确认条件不满足时给出可操作原因，不自动修补候选或授权。 */
  private void requireConfirmable(
      PlanCandidateEntity row, PlanCandidateService.ConfirmRequest request) {
    if (!PlanCandidateStatus.READY.name().equals(row.getStatus()))
      throw new IllegalStateException("候选当前状态为 " + row.getStatus() + "，不能创建运行。");
    if (store.latestInputVersion(row.getGroupId()) != row.getInputVersion())
      throw new IllegalStateException("已有更新的输入版本，请重新生成计划后再确认。");
    if (request.maxCostMicros() != null
        && (request.maxCostMicros() < 1 || request.maxCostMicros() > 1_000_000_000L))
      throw new IllegalArgumentException("费用硬预算超出允许范围。");
    if (request.maxReportedTokens() != null
        && (request.maxReportedTokens() < 1 || request.maxReportedTokens() > 1_000_000))
      throw new IllegalArgumentException("已报告 Token 上限须在 1 至 1000000 之间。");
  }

  /** 客户端回传的候选摘要、输入摘要和版本必须与保存值一致。 */
  private void requireMatchingSummaries(
      PlanCandidateEntity row, PlanCandidateService.ConfirmRequest request) {
    if (request == null
        || request.expectedCandidateSha256() == null
        || !request.expectedCandidateSha256().matches("[0-9a-f]{64}")
        || !request.expectedCandidateSha256().equals(row.getCandidateSha256()))
      throw new IllegalStateException("候选摘要与确认时不一致，请刷新后重新确认。");
    if (request.expectedInputSha256() == null
        || !request.expectedInputSha256().equals(row.getInputSha256()))
      throw new IllegalStateException("任务输入已变化，请重新生成计划。");
    if (request.expectedInputVersion() != row.getInputVersion())
      throw new IllegalStateException("输入版本已变化，请刷新候选后再确认。");
  }

  /** 已校验候选必须在当前定义版本和规则下仍然有效，摘要必须与保存值一致。 */
  private PlanCandidateValidator.Result requireCurrentPlan(
      PlanCandidateDraft draft, PlanCandidateInput input, PlanCandidateEntity row) {
    var result =
        validator.validate(
            draft, input, row.getOwnerScopeKey(), store.readPlanning(row.getAgentAliasesJson()));
    if (!result.valid() || !row.getCandidateSha256().equals(result.candidateSha256()))
      throw new IllegalStateException("候选在当前 Agent 定义或计划规则下已失效，请重新生成。");
    return result;
  }

  private static LinkedHashSet<ModelMode> actualModes(
      List<PlanCandidateValidator.ResolvedNode> nodes, ModelMode requestedMode) {
    var actualModes = new LinkedHashSet<ModelMode>();
    for (var resolved : nodes) {
      var binding = resolved.binding();
      actualModes.add(
          binding != null && "FIXED".equals(binding.modelStrategy())
              ? ModelMode.fromCode(binding.modelMode())
              : requestedMode);
    }
    return actualModes;
  }

  /**
   * 逐节点核对 FIXED 覆写：生产策略下禁止把节点固定为 MOCK/DEEPSEEK，USER 必须有可用连接。
   *
   * <p>拒绝信息带上节点标题，前端可直接定位到具体节点而不是笼统提示「模型不可用」。
   */
  private void requireAllowedNodeModes(
      List<PlanCandidateValidator.ResolvedNode> nodes,
      ModelMode requestedMode,
      String connectionId,
      boolean legacyFallback) {
    var policy = modelPolicies;
    for (var resolved : nodes) {
      var binding = resolved.binding();
      if (binding == null || !"FIXED".equals(binding.modelStrategy())) continue;
      String label = resolved.node().title() == null ? resolved.node().key() : resolved.node().title();
      ModelMode nodeMode;
      try {
        nodeMode = ModelMode.fromCode(binding.modelMode());
      } catch (RuntimeException invalid) {
        throw new IllegalArgumentException("节点「" + label + "」的固定模型模式无效：" + binding.modelMode());
      }
      if (policy == null) {
        // 仅存在于不注入策略的极旧单元测试装配；生产装配始终注入策略。
        if (nodeMode == ModelMode.USER && connectionId == null)
          throw new IllegalArgumentException("节点「" + label + "」固定为自带 Key，但本次确认未提供可用连接。");
        continue;
      }
      switch (nodeMode) {
        case MOCK ->
            throwPolicy(
                dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
                "节点「" + label + "」被固定为内置模拟模型；生产环境已关闭 MOCK，请改为 BYOK/Ollama 连接。",
                legacyFallback,
                () -> policy.requireMockAllowed("节点「" + label + "」"));
        case DEEPSEEK ->
            throwPolicy(
                dev.workbench.modelconnection.ModelPolicyService.HOST_LEGACY_KEY_DISABLED,
                "节点「" + label + "」被固定为宿主机旧 DeepSeek 密钥；生产环境已关闭该回退。",
                legacyFallback,
                () -> policy.requireHostLegacyAllowed("节点「" + label + "」"));
        case USER -> {
          if (connectionId == null)
            throw new dev.workbench.framework.api.CodedClientException(
                dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
                "节点「" + label + "」固定为自带 Key 模型，但本次确认未提供可用连接。");
        }
      }
    }
    // 任务级模式也必须经过同一策略（例如全部节点固定时任务级模式仍被记录与派发）。
    if (policy == null) return;
    if (requestedMode == ModelMode.MOCK) policy.requireMockAllowed("候选确认");
    if (requestedMode == ModelMode.DEEPSEEK) policy.requireHostLegacyAllowed("候选确认");
    if (requestedMode == ModelMode.USER) policy.requireUserConnection(connectionId, "候选确认");
    if (requestedMode == ModelMode.DEEPSEEK && connections != null)
      connections.requireLegacyKeyAccess();
  }

  /** 生产严格模式直接抛稳定错误码；兼容模式仍走策略（由开关决定是否放行）。 */
  private static void throwPolicy(
      String errorCode, String message, boolean legacyFallback, Runnable policyCheck) {
    if (!legacyFallback)
      throw new dev.workbench.framework.api.CodedClientException(errorCode, message);
    policyCheck.run();
  }

  /**
   * 本次运行实际涉及的价格条目：任务级模式 + 每个 FIXED 节点；BYOK 条目绑定任务级连接。
   *
   * <p>节点级固定为 USER 时沿用本次确认的 BYOK 连接（候选绑定当前只冻结模型模式，不冻结连接），
   * 因此同一候选里的 BYOK 节点共享同一连接；多连接并存由 Studio 蓝图入口支持。
   */
  private static List<dev.workbench.planning.CandidateBudgetValidator.PriceRequest> priceRequests(
      List<PlanCandidateValidator.ResolvedNode> nodes,
      ModelMode requestedMode,
      String connectionId) {
    var requests =
        new java.util.ArrayList<dev.workbench.planning.CandidateBudgetValidator.PriceRequest>();
    var seen = new java.util.LinkedHashSet<String>();
    for (var resolved : nodes) {
      var binding = resolved.binding();
      ModelMode mode =
          binding != null && "FIXED".equals(binding.modelStrategy())
              ? ModelMode.fromCode(binding.modelMode())
              : requestedMode;
      ModelKind kind = ModelKind.forMode(mode);
      String key = kind == ModelKind.USER_CONNECTION ? "user:" + connectionId : kind.code();
      if (seen.add(key)) requests.add(new dev.workbench.planning.CandidateBudgetValidator.PriceRequest(kind, kind == ModelKind.USER_CONNECTION ? connectionId : null));
    }
    if (requests.isEmpty()) {
      ModelKind kind = ModelKind.forMode(requestedMode);
      requests.add(
          new dev.workbench.planning.CandidateBudgetValidator.PriceRequest(
              kind, kind == ModelKind.USER_CONNECTION ? connectionId : null));
    }
    return requests;
  }

  /** 候选确认的 Token 上限：显式传入时覆盖默认预算，为空即不设 Token 封顶。 */
  static RunLimits limits(Long maxReportedTokens) {
    RunLimits base = defaultRunLimits();
    if (maxReportedTokens == null) return base;
    return new RunLimits(
        base.maxRounds(),
        base.maxTools(),
        base.maxPerTool(),
        maxReportedTokens,
        base.maxIdenticalTools(),
        base.maxSeconds(),
        base.maxAgentRounds(),
        base.maxAgentTools());
  }

  private static TaskDefinition taskDefinition(
      String taskId,
      PlanCandidateInput input,
      ModelMode mode,
      String workspaceId,
      String modelConnectionId) {
    return new TaskDefinition(
        UUID.fromString(taskId),
        input.goal(),
        Scenario.NORMAL,
        mode,
        workspaceId,
        input.fileScopes().getFirst(),
        !input.readOnly(),
        null,
        false,
        input.constraints(),
        input.acceptanceCriteria(),
        TaskEntryKind.CODE,
        input.fileScopes(),
        Map.of(),
        Map.of(),
        modelConnectionId,
        input.locale() == null
            ? dev.workbench.framework.prompt.PromptResourceLoader.ZH_CN
            : input.locale(),
        input.runtimeRagEnabled());
  }
}
