package dev.workbench.planning;

import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.framework.workflow.plan.RevisionEdge;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.persistence.entity.RunForkEntity;
import dev.workbench.persistence.repository.RunForkRepository;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.workspace.AuthorizedFileSet;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;

/**
 * 从历史运行分叉出新的分支运行：What-If 时间旅行的唯一写入口。
 *
 * <p>分叉不是「就地重跑」，也不是复制证据：它按源运行已落库的计划重建一份受控图，走与候选计划确认 完全相同的物化路径（工作区授权复验、任务与首次运行一并落库、提交后才派发），并把来源与覆盖项 单独记在 {@code run_forks}。源运行的节点、模型调用、工具调用与检查点一行都不改动。
 *
 * <p>明确的边界：分叉复制节点定义引用、依赖、读写范围、产出与验收条件，但<b>不复制</b>节点级 固定模型策略（节点统一沿用任务模型），也不重放上游交接载荷——这两项都需要在协议里新增字段， 当前不做。
 */
@Service
public class RunForkService {
  /** 只有已经结束的运行才能分叉：运行中的工作区仍在被写，分叉会读到半成品状态。 */
  private static final Set<String> TERMINAL =
      Set.of("COMPLETED", "FAILED", "BLOCKED", "CANCELLED", "INTERRUPTED", "LIMITED");

  private static final int MAX_ADDENDUM = 2000;

  /**
   * 分叉请求。
   *
   * @param sourceNodeKey 从哪个节点之后分叉；为空表示从整张图重跑。
   * @param promptAddendum 追加到该节点验收条件与任务约束上的补充说明；为空表示不改提示词。
   * @param modelMode 覆盖本次分支运行的模型模式（mock/deepseek/user）；为空沿用源任务。
   * @param modelConnectionId 覆盖自带 Key 连接；仅 {@code user} 模式使用。
   */
  public record Request(
      String sourceNodeKey, String checkpointId, String promptAddendum, String modelMode,
      String modelConnectionId) {}

  public record Forked(String runId, String taskId, String workspaceId, String parentRunId) {}

  /** 分支运行来源视图；只读投影，不含被覆盖后的正文。 */
  public record ForkSource(
      String runId,
      String parentRunId,
      String sourceNodeKey,
      String checkpointId,
      String promptAddendum,
      String modelMode,
      String modelConnectionId,
      String createdAt) {}

  /** 分支列表与同一份资格结论一起返回；既有 {@code forks} 字段保持不变。 */
  public record ForkList(String runId, List<ForkSource> forks, Eligibility eligibility) {}

  /**
   * 阻断分叉的节点：节点标识、键与可读标签必须能定位到源计划中的一行，前端据此展示具体节点。
   *
   * <p>{@code reasonCode} 与 {@link Eligibility#reasonCode()} 使用同一套稳定取值，禁止只靠中文消息判断。
   */
  public record BlockerNode(
      String nodeId, String nodeKey, String label, String reasonCode, String message) {}

  /** 阻断分叉的依赖边：两端节点标识来自持久化记录，不猜测缺失端点。 */
  public record BlockerEdge(String fromNodeId, String toNodeId, String reasonCode, String message) {}

  /**
   * 分叉资格：只读投影，供界面在提交前准确禁用并解释原因。
   *
   * <p>{@code reasonCode} 为 {@code OK} 时 {@code nodes}/{@code edges} 必为空；否则至少有一个可定位阻断项。 这里只判断源计划能否被安全重建，工作区授权、模型权限、预算价格与
   * 源连接可用性仍在 {@link #fork(String, Request)} 提交时重新复验，绝不以本结论代替服务端校验。
   */
  public record Eligibility(
      boolean eligible,
      String reasonCode,
      String reason,
      List<BlockerNode> nodes,
      List<BlockerEdge> edges) {
    public Eligibility {
      nodes = List.copyOf(nodes);
      edges = List.copyOf(edges);
    }
  }

  /** 资格与失败消息共用的稳定原因码；新增取值必须同步前端中英文案。 */
  public static final String REASON_OK = "OK";
  public static final String REASON_NOT_TERMINAL = "NOT_TERMINAL";
  public static final String REASON_NO_WORKSPACE = "NO_WORKSPACE";
  public static final String REASON_NO_FILE_SCOPE = "NO_FILE_SCOPE";
  public static final String REASON_PLAN_EMPTY = "PLAN_EMPTY";
  public static final String REASON_NODE_SPEC_MISSING = "NODE_SPEC_MISSING";
  public static final String REASON_SYSTEM_CHECK_UNSUPPORTED = "SYSTEM_CHECK_UNSUPPORTED";
  public static final String REASON_DEFINITION_REFERENCE_MISSING = "DEFINITION_REFERENCE_MISSING";
  public static final String REASON_DEPENDENCY_OUT_OF_PLAN = "DEPENDENCY_OUT_OF_PLAN";

  private final PlanningRunReader records;
  private final PlanService plans;
  private final WorkspaceAuthorizationService workspaceAuthorization;
  private final CandidateRunPersister taskCreations;
  private final CandidateRunDispatcher runs;
  private final ModelConnectionService connections;
  private final RunEvidenceRecordService evidence;
  private final RunForkRepository forks;
  private final CostLimitPort costs;
  /** 边契约只读端口；null 表示当前装配没有契约存储（兼容独立单元验证）。 */
  private final PlanEdgeContractStore contractsStore;
  private final dev.workbench.store.RunIterationRecordService iterations;
  private final org.springframework.transaction.support.TransactionTemplate tx;
  private final dev.workbench.modelconnection.ModelPolicyService modelPolicies;
  private static final com.fasterxml.jackson.databind.ObjectMapper JSON =
      new com.fasterxml.jackson.databind.ObjectMapper();

  /** 兼容旧装配（不注入统一模型策略）；生产装配使用带策略的十三参构造器。 */
  public RunForkService(
      PlanningRunReader records,
      PlanService plans,
      WorkspaceAuthorizationService workspaceAuthorization,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      ModelConnectionService connections,
      RunEvidenceRecordService evidence,
      RunForkRepository forks,
      CostLimitPort costs,
      dev.workbench.store.RunIterationRecordService iterations,
      PlanEdgeContractStore contractsStore,
      org.springframework.transaction.support.TransactionTemplate tx) {
    this(
        records,
        plans,
        workspaceAuthorization,
        taskCreations,
        runs,
        connections,
        evidence,
        forks,
        costs,
        iterations,
        contractsStore,
        tx,
        null);
  }

  @org.springframework.beans.factory.annotation.Autowired
  public RunForkService(
      PlanningRunReader records,
      PlanService plans,
      WorkspaceAuthorizationService workspaceAuthorization,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      ModelConnectionService connections,
      RunEvidenceRecordService evidence,
      RunForkRepository forks,
      CostLimitPort costs,
      dev.workbench.store.RunIterationRecordService iterations,
      PlanEdgeContractStore contractsStore,
      org.springframework.transaction.support.TransactionTemplate tx,
      dev.workbench.modelconnection.ModelPolicyService modelPolicies) {
    this.records = records;
    this.plans = plans;
    this.contractsStore = contractsStore;
    this.workspaceAuthorization = workspaceAuthorization;
    this.taskCreations = taskCreations;
    this.runs = runs;
    this.connections = connections;
    this.evidence = evidence;
    this.forks = forks;
    this.costs = costs;
    this.iterations = iterations;
    this.tx = tx;
    this.modelPolicies = modelPolicies;
  }

  /** 兼容不含边契约存储的完整装配（既有测试与旧调用点）。 */
  public RunForkService(
      PlanningRunReader records,
      PlanService plans,
      WorkspaceAuthorizationService workspaceAuthorization,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      ModelConnectionService connections,
      RunEvidenceRecordService evidence,
      RunForkRepository forks,
      CostLimitPort costs,
      dev.workbench.store.RunIterationRecordService iterations,
      org.springframework.transaction.support.TransactionTemplate tx) {
    this(
        records,
        plans,
        workspaceAuthorization,
        taskCreations,
        runs,
        connections,
        evidence,
        forks,
        costs,
        iterations,
        null,
        tx);
  }

  /** 兼容不涉及调改轮次覆盖的测试构造。 */
  public RunForkService(
      PlanningRunReader records,
      PlanService plans,
      WorkspaceAuthorizationService workspaceAuthorization,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      ModelConnectionService connections,
      RunEvidenceRecordService evidence,
      RunForkRepository forks,
      CostLimitPort costs,
      dev.workbench.store.RunIterationRecordService iterations) {
    this(
        records,
        plans,
        workspaceAuthorization,
        taskCreations,
        runs,
        connections,
        evidence,
        forks,
        costs,
        iterations,
        null,
        null);
  }

  /** 兼容不涉及调改轮次覆盖的测试构造。 */
  public RunForkService(
      PlanningRunReader records,
      PlanService plans,
      WorkspaceAuthorizationService workspaceAuthorization,
      CandidateRunPersister taskCreations,
      CandidateRunDispatcher runs,
      ModelConnectionService connections,
      RunEvidenceRecordService evidence,
      RunForkRepository forks,
      CostLimitPort costs) {
    this(
        records,
        plans,
        workspaceAuthorization,
        taskCreations,
        runs,
        connections,
        evidence,
        forks,
        costs,
        null,
        null,
        null);
  }

  public Forked fork(String sourceRunId, Request request) {
    RunSnapshot source = records.runSnapshot(sourceRunId);
    // 与服务端资格使用同一组判定与文案；提交时仍然逐项复验，不能只信前端展示。
    requireTerminal(source);
    TaskDefinition rawTask = records.taskDefinition(source.taskId().toString());
    // 若源运行属于同任务第 2+ 轮调改并覆盖了模型/连接，必须以该轮实际生效配置作为分叉基线。
    TaskDefinition task = effectiveSource(sourceRunId, rawTask);
    requireWorkspace(task);
    requireFileScope(task);

    var request2 = request == null ? new Request(null, null, null, null, null) : request;
    String addendum = addendum(request2.promptAddendum());
    // 先复验工作区授权与模型权限，再复制图：权限不满足时不必继续算一份跑不起来的计划。
    var prepared = prepare(task);
    ModelMode mode = mode(task, request2);
    String connectionId = connection(task, mode, request2.modelConnectionId());
    // 跨平台/跨连接切换模型前一次性冻结预算与价格绑定：缺价格/币种冲突在落库前拒绝，且不再二次查价。
    // BYOK 有父硬预算时同样必须继承：同连接沿用父冻结价，换连接按目标连接冻结参考单价并校验币种，
    // 绝不静默丢弃父费用上限。
    var preparedLimit = costs.prepareInheritedLimit(sourceRunId, mode, connectionId);
    String nodeKey = nodeKey(sourceRunId, request2.sourceNodeKey());
    var plan = plan(sourceRunId, nodeKey, addendum);

    String taskId = UUID.randomUUID().toString();
    String runId = UUID.randomUUID().toString();
    var forkTask = taskDefinition(task, UUID.fromString(taskId), mode, connectionId, addendum);
    String message =
        "从运行 " + sourceRunId + " 分叉" + (nodeKey == null ? "整图重跑" : "（源节点 " + nodeKey + "）") + "。";
    // 任务、叉记录、审计事件与预算继承必须同一事务提交：任一步失败都不留下孤儿运行。
    Runnable persist =
        () -> {
          taskCreations.persistFromCandidate(
              forkTask,
              UUID.fromString(runId),
              PlanCandidateConfirmationService.defaultRunLimits(),
              message,
              plan,
              prepared,
              null);
          forks.save(
              new RunForkEntity(
                  runId,
                  sourceRunId,
                  nodeKey,
                  blank(request2.checkpointId()),
                  addendum,
                  mode.code(),
                  connectionId,
                  Instant.now().toString()));
          evidence.event(runId, EventType.FORK_STARTED, message);
          preparedLimit.ifPresent(limit -> costs.applyPreparedLimit(runId, limit));
        };
    if (tx == null) persist.run();
    else tx.executeWithoutResult(status -> persist.run());
    // 事务提交成功后才派发；派发失败不会留下已派发却没有计划或授权的运行。
    runs.dispatchConfirmed(runId);
    return new Forked(runId, taskId, task.workspaceId(), sourceRunId);
  }

  /**
   * 还原所选源运行实际生效的模型模式与连接（与调度器 {@code WorkflowScheduler.effectiveTask} 同口径）。
   */
  private TaskDefinition effectiveSource(String sourceRunId, TaskDefinition task) {
    if (iterations == null || task == null) return task;
    return iterations
        .note(sourceRunId)
        .map(
            note -> {
              if (note.modelMode() == null || note.modelMode().isBlank()) return task;
              ModelMode overrideMode = ModelMode.fromCode(note.modelMode());
              String overrideConnection =
                  overrideMode == ModelMode.USER ? note.modelConnectionId() : null;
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

  public ForkList forks(String sourceRunId) {
    var inspection = inspect(sourceRunId);
    return new ForkList(
        sourceRunId,
        forks.findByParentRunIdOrderByCreatedAt(sourceRunId).stream()
            .map(
                row ->
                    new ForkSource(
                        row.getRunId(),
                        row.getParentRunId(),
                        row.getSourceNodeKey(),
                        row.getCheckpointId(),
                        row.getPromptAddendum(),
                        row.getModelMode(),
                        row.getModelConnectionId(),
                        row.getCreatedAt()))
            .toList(),
        inspection.eligibility());
  }

  /**
   * 只读分叉资格：与 {@link #fork(String, Request)} 使用同一组结构性断言和文案，不写任何记录。
   *
   * <p>覆盖源运行终态、工作区、文件范围、计划节点、系统检查节点、节点规格、定义引用与依赖边界； 工作区授权、模型权限、预算价格与连接归属仍在提交时复验，因此资格通过不等于提交一定成功。
   */
  public Eligibility eligibility(String sourceRunId) {
    return inspect(sourceRunId).eligibility();
  }

  /** 资格评估的中间结果：终态之前的失败不需要读取任务与计划。 */
  private record Inspection(RunSnapshot source, TaskDefinition task, Eligibility eligibility) {}

  private Inspection inspect(String sourceRunId) {
    RunSnapshot source = records.runSnapshot(sourceRunId);
    if (!TERMINAL.contains(source.status().name()))
      return new Inspection(
          source, null, blocked(REASON_NOT_TERMINAL, notTerminalMessage(source), List.of(), List.of()));
    TaskDefinition task =
        effectiveSource(sourceRunId, records.taskDefinition(source.taskId().toString()));
    if (task.workspaceId() == null)
      return new Inspection(source, task, blocked(REASON_NO_WORKSPACE, NO_WORKSPACE_MESSAGE));
    if (task.fileScopes() == null || task.fileScopes().isEmpty())
      return new Inspection(source, task, blocked(REASON_NO_FILE_SCOPE, NO_FILE_SCOPE_MESSAGE));
    List<PlanNode> nodes = plans.find(sourceRunId);
    if (nodes.isEmpty())
      return new Inspection(source, task, blocked(REASON_PLAN_EMPTY, PLAN_EMPTY_MESSAGE));
    var structural = structure(nodes, plans.specsByNode(sourceRunId));
    if (structural.hasBlockers())
      return new Inspection(
          source,
          task,
          blocked(structural.reasonCode(), structural.summary(), structural.nodes(), structural.edges()));
    return new Inspection(
        source, task, new Eligibility(true, REASON_OK, "", List.of(), List.of()));
  }

  /**
   * 结构性阻断项的唯一判定处：`fork()` 与资格都从这里取结论。
   *
   * <p>系统检查节点无法被 {@link CandidateRunPlan.Node} 表达，当前分叉只能复制 Agent 节点； 缺规格与缺定义引用分别归因，绝不猜测或回填历史数据。
   */
  private static Structural structure(List<PlanNode> nodes, Map<UUID, PlanNodeSpec> specs) {
    var nodeBlockers = new ArrayList<BlockerNode>();
    var edgeBlockers = new ArrayList<BlockerEdge>();
    var keysById = new LinkedHashMap<UUID, String>();
    for (PlanNode node : nodes) keysById.put(node.id(), node.key());
    for (PlanNode node : nodes) {
      String label = keyOf(node);
      if (node.systemCheck()) {
        nodeBlockers.add(
            new BlockerNode(
                node.id().toString(),
                node.key(),
                node.label(),
                REASON_SYSTEM_CHECK_UNSUPPORTED,
                "源计划节点 " + label + " 是系统检查节点，当前分叉只能复制 Agent 节点。"));
        continue;
      }
      if (!specs.containsKey(node.id()))
        nodeBlockers.add(
            new BlockerNode(
                node.id().toString(),
                node.key(),
                node.label(),
                REASON_NODE_SPEC_MISSING,
                "源计划节点 " + label + " 缺少规格，无法安全复制。"));
      if (node.definitionRef() == null)
        nodeBlockers.add(
            new BlockerNode(
                node.id().toString(),
                node.key(),
                node.label(),
                REASON_DEFINITION_REFERENCE_MISSING,
                "源计划节点 " + label + " 缺少定义引用，无法安全复制。"));
    }
    for (PlanNode node : nodes) {
      for (UUID dependency : node.dependencyIds()) {
        if (keysById.containsKey(dependency)) continue;
        edgeBlockers.add(
            new BlockerEdge(
                dependency.toString(),
                node.id().toString(),
                REASON_DEPENDENCY_OUT_OF_PLAN,
                "源计划节点 " + keyOf(node) + " 的依赖不在同一计划内。"));
      }
    }
    return new Structural(nodeBlockers, edgeBlockers);
  }

  /** 结构化阻断结果：原因码取第一个阻断项，节点/边列表保留全部可定位证据。 */
  private record Structural(List<BlockerNode> nodes, List<BlockerEdge> edges) {
    boolean hasBlockers() {
      return !nodes.isEmpty() || !edges.isEmpty();
    }

    String reasonCode() {
      return !nodes.isEmpty() ? nodes.getFirst().reasonCode() : edges.getFirst().reasonCode();
    }

    String summary() {
      // 人类可读原因取第一个阻断项，并在多项时标注总数；完整可定位列表仍由 nodes/edges 返回。
      int total = nodes.size() + edges.size();
      String first = nodes.isEmpty() ? edges.getFirst().message() : nodes.getFirst().message();
      return total == 1 ? first : first + "（共 " + total + " 个阻断项）";
    }
  }

  private static String keyOf(PlanNode node) {
    return node.key() == null ? node.id().toString() : node.key();
  }

  private static Eligibility blocked(String reasonCode, String reason) {
    return blocked(reasonCode, reason, List.of(), List.of());
  }

  private static Eligibility blocked(
      String reasonCode, String reason, List<BlockerNode> nodes, List<BlockerEdge> edges) {
    return new Eligibility(false, reasonCode, reason, nodes, edges);
  }

  private static final String NO_WORKSPACE_MESSAGE = "该运行没有工作区，无法分叉。";
  private static final String NO_FILE_SCOPE_MESSAGE = "源任务没有授权文件范围，无法分叉。";
  private static final String PLAN_EMPTY_MESSAGE = "源运行没有可复制的计划节点，无法分叉。";

  private static String notTerminalMessage(RunSnapshot source) {
    return "只有已结束的运行才能分叉，当前状态为 " + source.status().name() + "。";
  }

  private static void requireTerminal(RunSnapshot source) {
    if (!TERMINAL.contains(source.status().name()))
      throw new IllegalStateException(notTerminalMessage(source));
  }

  private static void requireWorkspace(TaskDefinition task) {
    if (task.workspaceId() == null) throw new IllegalStateException(NO_WORKSPACE_MESSAGE);
  }

  private static void requireFileScope(TaskDefinition task) {
    if (task.fileScopes() == null || task.fileScopes().isEmpty())
      throw new IllegalStateException(NO_FILE_SCOPE_MESSAGE);
  }

  /**
   * 按源运行已落库的计划重建受控图。
   *
   * <p>节点顺序、依赖、读写范围、产出与验收条件全部原样复制；只有被点名的节点会追加一条补充要求。 缺规格或缺定义引用的源计划直接拒绝，而不是复制一份跑不起来的图。
   */
  private CandidateRunPlan plan(String sourceRunId, String nodeKey, String addendum) {
    List<PlanNode> nodes = plans.find(sourceRunId);
    if (nodes.isEmpty()) throw new IllegalStateException(PLAN_EMPTY_MESSAGE);
    Map<UUID, PlanNodeSpec> specs = plans.specsByNode(sourceRunId);
    // 与只读资格共用同一组结构性判定；即便资格刚通过，提交事务里仍重新核对一次。
    var structural = structure(nodes, specs);
    if (structural.hasBlockers())
      throw new IllegalStateException(
          structural.nodes().isEmpty()
              ? structural.edges().getFirst().message()
              : structural.nodes().getFirst().message());
    Map<UUID, String> keysById = new LinkedHashMap<>();
    for (PlanNode node : nodes) keysById.put(node.id(), node.key());
    var planNodes = new ArrayList<CandidateRunPlan.Node>();
    for (PlanNode node : nodes) {
      PlanNodeSpec spec = specs.get(node.id());
      if (spec == null)
        throw new IllegalStateException("源计划节点 " + keyOf(node) + " 缺少规格，无法安全复制。");
      if (node.definitionRef() == null)
        throw new IllegalStateException("源计划节点 " + keyOf(node) + " 缺少定义引用，无法安全复制。");
      var dependencies = new ArrayList<String>();
      for (UUID dependency : node.dependencyIds()) {
        String key = keysById.get(dependency);
        if (key == null)
          throw new IllegalStateException("源计划节点 " + keyOf(node) + " 的依赖不在同一计划内。");
        dependencies.add(key);
      }
      var acceptance = new ArrayList<>(spec.acceptanceCriteria());
      if (addendum != null && node.key().equals(nodeKey)) acceptance.add("分叉补充要求：" + addendum);
      planNodes.add(
          new CandidateRunPlan.Node(
              node.key(),
              node.label(),
              node.phase(),
              node.definitionRef(),
              dependencies,
              spec.readFiles(),
              spec.writeFiles(),
              spec.outputs(),
              acceptance,
              binding(node)));
    }
    var source = plans.workflowPlan(sourceRunId);
    var budgets = new LinkedHashMap<String, CandidateRunPlan.NodeBudget>();
    for (PlanNode node : nodes) {
      var budget = node.budget();
      if (budget == null) continue;
      budgets.put(
          node.key(), new CandidateRunPlan.NodeBudget(budget.maxModelCalls(), budget.maxToolCalls()));
    }
    var contracts = new ArrayList<CandidateRunPlan.EdgeContract>();
    if (contractsStore != null) {
      for (var row : contractsStore.list(sourceRunId)) {
        UUID from;
        UUID to;
        try {
          from = UUID.fromString(row.fromNodeId());
          to = UUID.fromString(row.toNodeId());
        } catch (IllegalArgumentException invalid) {
          continue;
        }
        String fromKey = keysById.get(from);
        String toKey = keysById.get(to);
        if (fromKey == null || toKey == null) continue;
        contracts.add(
            new CandidateRunPlan.EdgeContract(
                fromKey, toKey, row.contractJson(), row.contractSha256()));
      }
    }
    // 分叉必须保留 v2 语义：范围、尝试上限、节点预算与边契约逐项复制，否则补充要求会让摘要与权限悄悄变宽或变窄。
    // 只有拿不到源计划版本的旧装配（独立单元桩）才退回 v1：生产路径由真实仓储保证非空。
    if (source == null)
      return new CandidateRunPlan(1, digest(planNodes), planNodes, edges(sourceRunId, keysById));
    var overrides =
        plans == null
            ? java.util.Map
                .<String, CandidateRunPlan.ModelOverride>of()
            : java.util.Optional.ofNullable(plans.modelOverridesByKey(sourceRunId))
                .orElseGet(java.util.Map::of);
    return new CandidateRunPlan(
        2,
        digest(planNodes),
        planNodes,
        edges(sourceRunId, keysById),
        source.scope().name(),
        source.maxAttempts(),
        Map.copyOf(budgets),
        List.copyOf(contracts),
        sourceReference(sourceRunId),
        java.util.Map.copyOf(overrides));
  }

  /** 来源蓝图引用；未写入或历史运行返回 null。 */
  private CandidateRunPlan.Source sourceReference(String runId) {
    if (contractsStore == null) return null;
    var raw = contractsStore.source(runId);
    if (raw.isEmpty()) return null;
    Object version = raw.get("version");
    return new CandidateRunPlan.Source(
        String.valueOf(raw.get("blueprintId")),
        version == null ? 1 : ((Number) version).intValue(),
        String.valueOf(raw.get("graphSha256")));
  }

  /**
   * 复制节点的 Agent 选择记录：私有 Agent 的 source/reason/名称/规格摘要与组件都必须保真，
   * 否则物化层会写出「kind=PRIVATE 但 source=BUILTIN、未指定私有 Agent」的自相矛盾证据。
   */
  private static dev.workbench.framework.workflow.plan.AgentBinding binding(PlanNode node) {
    var info = node.agentBinding();
    if (info == null || node.definitionRef() == null) return null;
    return new dev.workbench.framework.workflow.plan.AgentBinding(
        node.definitionRef().id(),
        node.definitionRef().version(),
        info.source(),
        info.reason(),
        info.name(),
        info.specSha256(),
        null,
        null,
        components(info.componentsJson(), "skills"),
        components(info.componentsJson(), "tools"));
  }

  private static List<dev.workbench.framework.workflow.plan.BindingComponent> components(
      String body, String field) {
    if (body == null || body.isBlank()) return List.of();
    try {
      var node = JSON.readTree(body).path(field);
      if (!node.isArray()) return List.of();
      var result = new ArrayList<dev.workbench.framework.workflow.plan.BindingComponent>();
      for (var item : node)
        result.add(
            new dev.workbench.framework.workflow.plan.BindingComponent(
                item.path("id").asText(null),
                item.path("version").asInt(0),
                item.path("name").asText(null),
                item.path("kind").asText(null),
                item.path("sha256").asText(null)));
      return result;
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      // 组件快照损坏时宁可留空，也不伪造组件；source/name/spec 仍完整保留。
      return List.of();
    }
  }

  /** 反思回边按节点键重新指向新图；指向不存在节点的历史回边不再复制。 */
  private List<RevisionEdge> edges(String sourceRunId, Map<UUID, String> keysById) {
    var result = new ArrayList<RevisionEdge>();
    for (var edge : plans.revisionEdges(sourceRunId)) {
      String reviewer = keysById.get(edge.reviewerNodeId());
      String target = keysById.get(edge.targetNodeId());
      if (reviewer == null || target == null) continue;
      result.add(new RevisionEdge(reviewer, target, edge.maxRevisions()));
    }
    return List.copyOf(result);
  }

  /** 图摘要必须由受控图内容决定，保证同一份分叉图在任一次重建后摘要一致。 */
  private static String digest(List<CandidateRunPlan.Node> nodes) {
    var digest = new CanonicalDigest("run-fork-plan-v1");
    digest.field(nodes.size());
    for (var node : nodes) {
      digest.field(node.key());
      digest.field(node.title());
      digest.field(node.phase());
      digest.field(node.definition().id());
      digest.field(node.definition().version());
      digest.field(node.dependsOn().size());
      for (String dependency : node.dependsOn()) digest.field(dependency);
      digest.field(node.readFiles().size());
      for (String path : node.readFiles()) digest.field(path);
      digest.field(node.writeFiles().size());
      for (String path : node.writeFiles()) digest.field(path);
      digest.field(node.outputs().size());
      for (var output : node.outputs())
        digest
            .field(output.kind().name())
            .field(output.path())
            .field(String.valueOf(output.required()));
      digest.field(node.acceptanceCriteria().size());
      for (String item : node.acceptanceCriteria()) digest.field(item);
    }
    return digest.hex();
  }

  /** 工作区授权按当前规则复验；与源任务冻结范围不一致时拒绝分叉。 */
  private WorkspaceAuthorizationService.Prepared prepare(TaskDefinition task) {
    var scopes = task.fileScopes();
    // 服务端展开过的整仓范围（超过手工选择上限）按目录授权复验：逐条核对仍在授权目录内、未被排除、当前可读，
    // 不能把已冻结的展开结果重新当成「用户手工选了 200 个文件」而误杀。
    if (scopes.size() > AuthorizedFileSet.MAX_EXPLICIT)
      return workspaceAuthorization.reverifyDirectories(
          task.workspaceId(), List.of("."), List.of(), scopes);
    var prepared =
        workspaceAuthorization.prepare(
            task.workspaceId(), scopes, List.of(), List.of());
    if (!new HashSet<>(prepared.effectiveFiles()).equals(new HashSet<>(scopes)))
      throw new IllegalStateException("工作区授权已变化，请重新授权后再分叉。");
    return prepared;
  }

  private ModelMode mode(TaskDefinition task, Request request) {
    ModelMode mode =
        request.modelMode() == null || request.modelMode().isBlank()
            ? task.modelMode()
            : ModelMode.fromCode(request.modelMode().strip());
    // 历史 MOCK/DEEPSEEK 运行仍可完整回看，但生产策略下禁止据此继续假跑。
    if (modelPolicies != null) modelPolicies.requireMode(mode, "分叉运行");
    return mode;
  }

  /**
   * 模型覆盖的权限校验。
   *
   * <p>两种模式的特权完全不同：宿主机全局 DeepSeek 密钥是平台特权，只有 {@code DEEPSEEK} 才需要；自带 Key
   * 走的是用户自己的额度与已启用连接，普通用户即可，不能误加平台特权校验。生产策略下不再静默回退默认连接。
   */
  private String connection(TaskDefinition source, ModelMode mode, String requested) {
    if (mode == ModelMode.DEEPSEEK) {
      connections.requireLegacyKeyAccess();
      return null;
    }
    if (mode != ModelMode.USER) return null;
    if (requested != null && !requested.isBlank()) return connections.requireEnabledOwned(requested);
    // 未显式覆盖时完整继承源任务的连接，并复验其归属权与启用状态，避免分叉出必然失败的死任务。
    if (source.modelMode() == ModelMode.USER
        && source.modelConnectionId() != null
        && !source.modelConnectionId().isBlank())
      return connections.requireEnabledOwned(source.modelConnectionId());
    boolean legacyFallback = modelPolicies == null || modelPolicies.legacyFallbackAllowed();
    if (!legacyFallback)
      throw new dev.workbench.framework.api.CodedClientException(
          dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
          "源运行没有可继承的自有模型连接；分叉前请显式选择已启用的 BYOK/Ollama 连接。");
    return connections
        .defaultConnectionId()
        .orElseThrow(
            () -> new IllegalArgumentException("请先在「设置 → 模型与 API Key」配置并启用模型连接。"));
  }

  private String nodeKey(String sourceRunId, String requested) {
    if (requested == null || requested.isBlank()) return null;
    String key = requested.strip();
    boolean exists = plans.find(sourceRunId).stream().anyMatch(node -> key.equals(node.key()));
    if (!exists) throw new IllegalArgumentException("源运行没有节点 " + key + "，无法从该处分叉。");
    return key;
  }

  private static String addendum(String value) {
    if (value == null) return null;
    String text = value.strip();
    if (text.isEmpty()) return null;
    if (text.length() > MAX_ADDENDUM)
      throw new IllegalArgumentException("补充说明最多 " + MAX_ADDENDUM + " 字。");
    return text;
  }

  private static String blank(String value) {
    return value == null || value.isBlank() ? null : value.strip();
  }  /** 分叉任务与候选确认使用同一套字段语义，约束里保留源任务约束并追加分叉补充。 */
  private TaskDefinition taskDefinition(
      TaskDefinition source, UUID taskId, ModelMode mode, String connectionId, String addendum) {
    var constraints = new ArrayList<>(source.constraints());
    if (addendum != null) constraints.add("分叉补充：" + addendum);
    return new TaskDefinition(
        taskId,
        source.goal(),
        Scenario.NORMAL,
        mode,
        source.workspaceId(),
        source.fileScopes().getFirst(),
        source.writeEnabled(),
        null,
        // 记忆开关、角色/工具预算与模型连接都完整继承：What-If 前后只应有用户显式改动的变量不同。
        source.memoryEnabled(),
        constraints,
        source.acceptanceCriteria(),
        TaskEntryKind.CODE,
        source.fileScopes(),
        source.roleBudgets(),
        source.toolBudgets(),
        connectionId,
        source.locale() == null
            ? dev.workbench.framework.prompt.PromptResourceLoader.ZH_CN
            : source.locale(),
        source.runtimeRagEnabled());
  }
}
