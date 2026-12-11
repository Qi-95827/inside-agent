package dev.workbench.delivery;

import static dev.workbench.delivery.ExecutionViewSupport.doubleValue;
import static dev.workbench.delivery.ExecutionViewSupport.integer;
import static dev.workbench.delivery.ExecutionViewSupport.label;
import static dev.workbench.delivery.ExecutionViewSupport.longValue;
import static dev.workbench.delivery.ExecutionViewSupport.nullable;
import static dev.workbench.delivery.ExecutionViewSupport.parseUuid;
import static dev.workbench.delivery.ExecutionViewSupport.safe;

import dev.workbench.delivery.ExecutionViewService.AttemptView;
import dev.workbench.delivery.ExecutionViewService.CheckInputView;
import dev.workbench.delivery.ExecutionViewService.CheckReceiptView;
import dev.workbench.delivery.ExecutionViewService.CheckView;
import dev.workbench.delivery.ExecutionViewService.HandoffView;
import dev.workbench.delivery.ExecutionViewService.ModelCallView;
import dev.workbench.delivery.ExecutionViewService.NodeDetail;
import dev.workbench.delivery.ExecutionViewService.NodeEventView;
import dev.workbench.delivery.ExecutionViewService.ToolCallView;
import dev.workbench.delivery.ExecutionViewService.ToolEvidenceView;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.WorkflowAttempt;
import dev.workbench.framework.workflow.plan.WorkflowCheck;
import dev.workbench.framework.workflow.plan.WorkflowHandoff;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.RunStateStore;
import dev.workbench.task.WorkflowExecutionService;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/** 单节点详情与尝试、模型、工具、检查、交接和事件证据投影。 */
@Component
final class ExecutionNodeDetailProjector {
  private final RunStateStore runs;
  private final AgentAssemblyRecordService agents;
  private final PlanService plans;
  private final WorkflowExecutionService workflows;
  private final EventRepository events;
  private final ExecutionGraphProjector graph;
  private final dev.workbench.ownership.OwnershipService ownership;
  private final dev.workbench.store.GlassboxTraceStore traces;
  private final dev.workbench.framework.agent.definition.AgentDefinitionCatalog definitions;
  /** 只读子分队双账本；独立验证装配没有该存储时按「未派出」投影。 */
  private final dev.workbench.store.SubagentLedgerStore subagentLedger;

  ExecutionNodeDetailProjector(
      RunStateStore runs,
      AgentAssemblyRecordService agents,
      PlanService plans,
      WorkflowExecutionService workflows,
      EventRepository events,
      ExecutionGraphProjector graph,
      dev.workbench.ownership.OwnershipService ownership,
      dev.workbench.store.GlassboxTraceStore traces,
      dev.workbench.framework.agent.definition.AgentDefinitionCatalog definitions) {
    this(runs, agents, plans, workflows, events, graph, ownership, traces, definitions, null);
  }

  @Autowired
  ExecutionNodeDetailProjector(
      RunStateStore runs,
      AgentAssemblyRecordService agents,
      PlanService plans,
      WorkflowExecutionService workflows,
      EventRepository events,
      ExecutionGraphProjector graph,
      dev.workbench.ownership.OwnershipService ownership,
      dev.workbench.store.GlassboxTraceStore traces,
      dev.workbench.framework.agent.definition.AgentDefinitionCatalog definitions,
      dev.workbench.store.SubagentLedgerStore subagentLedger) {
    this.runs = runs;
    this.agents = agents;
    this.plans = plans;
    this.workflows = workflows;
    this.events = events;
    this.graph = graph;
    this.ownership = ownership;
    this.traces = traces;
    this.definitions = definitions;
    this.subagentLedger = subagentLedger;
  }

  NodeDetail detail(String runId, String nodeIdText) {
    ownership.requireRun(runId);
    runs.runSnapshot(runId);
    UUID nodeId = parseUuid(nodeIdText, "节点标识格式无效");
    var plan = plans.workflowPlan(runId);
    var nodes = plans.find(runId);
    var node =
        nodes.stream()
            .filter(candidate -> candidate.id().equals(nodeId))
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("节点不属于该运行。"));
    var allAttempts = workflows.workflowAttempts(runId);
    var allChecks = workflows.workflowChecks(runId);
    var attempts = allAttempts.stream().filter(attempt -> attempt.nodeId().equals(nodeId)).toList();
    var checks = allChecks.stream().filter(check -> check.nodeId().equals(nodeId)).toList();
    var models = agents.models(runId);
    var tools = agents.tools(runId);
    var agentRows = agents.agents(runId);
    var assemblies = agents.agentAssemblies(runId);
    var handoffs = workflows.workflowHandoffs(runId);
    // 单节点详情只下推本节点实例产生的载荷：先按实例 ID 收敛调用 ID，再精确查询，
    // 绝不再为单个节点拉取同一次运行其他节点的 64KB 级正文。
    var nodeAgentIds =
        attempts.stream().map(attempt -> attempt.agentId().toString()).collect(java.util.stream.Collectors.toSet());
    var nodeModelCallIds = new java.util.LinkedHashSet<String>();
    var nodeToolCallIds = new java.util.LinkedHashSet<String>();
    for (var model : models) {
      if (nodeAgentIds.contains(String.valueOf(model.get("AGENT_ID")))
          && model.get("ID") != null) nodeModelCallIds.add(String.valueOf(model.get("ID")));
    }
    for (var tool : tools) {
      if (nodeAgentIds.contains(String.valueOf(tool.get("AGENT_ID")))
          && tool.get("ID") != null) nodeToolCallIds.add(String.valueOf(tool.get("ID")));
    }
    var modelPayloads = traces.modelPayloadsByIds(runId, nodeModelCallIds);
    var toolTraces = traces.toolTracesByIds(runId, nodeToolCallIds);
    var attemptViews =
        attempts.stream()
            .map(
                attempt ->
                    attemptView(
                        attempt, models, tools, agentRows, assemblies, modelPayloads, toolTraces))
            .toList();
    return new NodeDetail(
        ExecutionViewService.SCHEMA_VERSION,
        Instant.now().toString(),
        runId,
        graph.nodeView(
            node,
            nodes,
            ExecutionViewSupport.groupAttempts(allAttempts),
            ExecutionViewSupport.groupChecks(allChecks)),
        graph.dependencies(nodes, node),
        attemptViews,
        checks.stream().map(this::checkView).toList(),
        handoffs.stream()
            .filter(handoff -> nodeId.equals(handoff.receiverNodeId()))
            .map(handoff -> handoffView(handoff, nodes))
            .toList(),
        handoffs.stream()
            .filter(handoff -> nodeId.equals(handoff.senderNodeId()))
            .map(handoff -> handoffView(handoff, nodes))
            .toList(),
        workflows.workflowCheckReceipts(runId, nodeId).stream()
            .map(
                receipt ->
                    new CheckReceiptView(
                        receipt.checkId(),
                        receipt.dependencyNodeId(),
                        receipt.dependencyNodeLabel(),
                        receipt.receiverNodeId(),
                        receipt.receiverNodeLabel(),
                        receipt.receiverAttemptId(),
                        receipt.acceptedAt(),
                        receipt.summary(),
                        receipt.evidence()))
            .toList(),
        nodeEvents(runId, nodeId),
        nodeResult(node, attempts, checks, agentRows),
        toolFunnel(node, attempts, assemblies),
        // 按需翻书清单只来自真实调用记录与入参；解析不出标识就不补造。
        openedSkillIds(attemptViews),
        // 归属已在方法入口经 ownership.requireRun 校验，这里只读取本节点的真实派发行。
        subagentLedger(runId, nodeId, nodeAgentIds));
  }

  /** 本节点真实派发过的只读子分队账本；没有存储或没有记录时返回空列表（未派出）。 */
  private List<ExecutionViewService.SubagentLedgerView> subagentLedger(
      String runId, UUID nodeId, java.util.Set<String> nodeAgentIds) {
    if (subagentLedger == null) return List.of();
    return subagentLedger.forNode(runId, nodeId.toString(), nodeAgentIds).stream()
        .map(
            entry ->
                new ExecutionViewService.SubagentLedgerView(
                    entry.id(),
                    entry.subagentCallId(),
                    entry.purpose(),
                    entry.depth(),
                    entry.toolCalls(),
                    entry.parentSavedTokensEst(),
                    entry.subagentInputTokens(),
                    entry.subagentOutputTokens(),
                    entry.subagentCostMicros(),
                    entry.status(),
                    entry.createdAt()))
        .toList();
  }

  /** 本节点真实发生过的按需翻书技能标识；顺序按首次出现，重复翻阅只记一次。 */
  static List<String> openedSkillIds(List<AttemptView> attempts) {
    var opened = new java.util.LinkedHashSet<String>();
    for (var attempt : attempts == null ? List.<AttemptView>of() : attempts) {
      for (var tool : attempt.tools()) {
        if (!isSkillManualCall(tool.name())) continue;
        // 只有真实成功的调用才算「翻开过」：被拒绝/失败的调用即使留了入参也不能冒充成功阅读。
        if (!successfulToolCall(tool)) continue;
        String skillId = skillIdOf(tool.trace());
        if (skillId != null && !skillId.isBlank()) opened.add(skillId);
      }
    }
    return List.copyOf(opened);
  }

  /** 成功口径与调用记录一致：终态必须是 COMPLETED 且没有失败摘要。 */
  private static boolean successfulToolCall(ToolCallView tool) {
    return dev.workbench.domain.InvocationStatus.COMPLETED.name().equals(tool.status())
        && (tool.errorMessage() == null || tool.errorMessage().isBlank());
  }

  /** 记录名与模型侧工具名都接受：历史记录可能只有其中之一。 */
  private static boolean isSkillManualCall(String toolName) {
    return dev.workbench.agent.SkillManualReadTool.TOOL_NAME.equals(toolName)
        || dev.workbench.domain.ToolKind.SKILL_MANUAL_READ.name().equals(toolName);
  }

  /**
   * 从工具入参里取 skillId。
   *
   * <p>技能标识被限制在 {@code [A-Za-z0-9._-]}，因此这里不需要完整 JSON 解析；正文里出现同样的
   * 键也只是普通文本，不会被当成一次翻阅。入参缺失（历史载荷已清理）时返回 null。
   */
  private static String skillIdOf(dev.workbench.framework.trace.GlassboxModels.ToolCallTrace trace) {
    if (trace == null || trace.inputArgs() == null || trace.inputArgs().isBlank()) return null;
    var matcher =
        java.util.regex.Pattern.compile("\"skillId\"\\s*:\\s*\"([A-Za-z0-9._-]{1,64})\"")
            .matcher(trace.inputArgs());
    return matcher.find() ? matcher.group(1) : null;
  }

  /**
   * 按**指定尝试**投影工具漏斗（交接三列的双端对照入口）。
   *
   * <p>没有该尝试的装配快照时返回 {@code null}，让调用方显式标注「无装配证据」，绝不回退到最近一次尝试。
   */
  ExecutionViewService.ToolFunnelView attemptToolFunnel(
      String runId, String nodeIdText, String attemptIdText) {
    ownership.requireRun(runId);
    runs.runSnapshot(runId);
    UUID nodeId = parseUuid(nodeIdText, "节点标识格式无效");
    UUID attemptId = parseUuid(attemptIdText, "尝试标识格式无效");
    var nodes = plans.find(runId);
    var node =
        nodes.stream()
            .filter(candidate -> candidate.id().equals(nodeId))
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("节点不属于该运行。"));
    var attempt =
        workflows.workflowAttempts(runId).stream()
            .filter(candidate -> candidate.id().equals(attemptId))
            .filter(candidate -> candidate.nodeId().equals(nodeId))
            .findFirst()
            .orElseThrow(() -> new IllegalArgumentException("尝试不属于该节点。"));
    var assemblies = agents.agentAssemblies(runId);
    var snapshot =
        assemblies.stream()
            .filter(recorded -> recorded.agentId().equals(attempt.agentId()))
            .map(dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded::snapshot)
            .findFirst()
            .orElse(null);
    if (snapshot == null) return null;
    var definition = definitions.resolve(snapshot.components().definition());
    return ToolFunnelProjector.project(node, snapshot, definition, attempt.number());
  }

  /**
   * 由最近一次尝试的装配快照计算真实工具漏斗；没有装配记录时返回 null，前端只展示「无装配证据」而不是猜裁剪。
   */
  private ExecutionViewService.ToolFunnelView toolFunnel(
      PlanNode node,
      List<WorkflowAttempt> attempts,
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies) {
    // 与前端一致：按 attemptNo 降序找最近一次「拥有装配快照」的尝试，而不是只看最大 attemptNo。
    var latest = latestAttemptWithAssembly(attempts, assemblies);
    if (latest == null) return null;
    var snapshot =
        assemblies.stream()
            .filter(recorded -> recorded.agentId().equals(latest.agentId()))
            .map(dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded::snapshot)
            .findFirst()
            .orElse(null);
    if (snapshot == null) return null;
    var definition = definitions.resolve(snapshot.components().definition());
    return ToolFunnelProjector.project(node, snapshot, definition, latest.number());
  }

  /** 三端统一口径：最近一次拥有装配快照的尝试（按 number 降序），与前端 latestAssemblyAttempt 一致。 */
  static WorkflowAttempt latestAttemptWithAssembly(
      List<WorkflowAttempt> attempts,
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies) {
    if (attempts == null || assemblies == null) return null;
    return attempts.stream()
        .filter(
            attempt ->
                assemblies.stream().anyMatch(recorded -> recorded.agentId().equals(attempt.agentId())))
        .max(java.util.Comparator.comparingInt(WorkflowAttempt::number))
        .orElse(null);
  }

  private AttemptView attemptView(
      WorkflowAttempt attempt,
      List<Map<String, Object>> models,
      List<Map<String, Object>> tools,
      List<Map<String, Object>> agents,
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies,
      Map<String, dev.workbench.framework.trace.GlassboxModels.ModelCallPayload> modelPayloads,
      Map<String, dev.workbench.framework.trace.GlassboxModels.ToolCallTrace> toolTraces) {
    String agentId = attempt.agentId().toString();
    String result =
        agents.stream()
            .filter(row -> agentId.equals(nullable(row.get("ID"))))
            .map(row -> nullable(row.get("RESULT")))
            .filter(Objects::nonNull)
            .findFirst()
            .orElse(null);
    return new AttemptView(
        attempt.id().toString(),
        attempt.number(),
        agentId,
        attempt.status().name(),
        attempt.startedAt() == null ? null : attempt.startedAt().toString(),
        attempt.updatedAt() == null ? null : attempt.updatedAt().toString(),
        attempt.stopCause() == null ? null : attempt.stopCause().name(),
        models.stream()
            .filter(row -> agentId.equals(nullable(row.get("AGENT_ID"))))
            .map(row -> modelView(row, modelPayloads))
            .toList(),
        tools.stream()
            .filter(row -> agentId.equals(nullable(row.get("AGENT_ID"))))
            .map(row -> toolView(row, toolTraces))
            .toList(),
        result,
        assemblies.stream()
            .filter(recorded -> recorded.agentId().toString().equals(agentId))
            .map(dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded::snapshot)
            .findFirst()
            .orElse(null));
  }

  private ModelCallView modelView(
      Map<String, Object> row,
      Map<String, dev.workbench.framework.trace.GlassboxModels.ModelCallPayload> payloads) {
    String id = nullable(row.get("ID"));
    return new ModelCallView(
        id,
        nullable(row.get("MODEL_NAME")),
        nullable(row.get("STATUS")),
        integer(row.get("INPUT_TOKENS")),
        integer(row.get("OUTPUT_TOKENS")),
        longValue(row.get("DURATION_MS")),
        nullable(row.get("CREATED_AT")),
        nullable(row.get("UPDATED_AT")),
        nullable(row.get("ERROR_MESSAGE")),
        id == null ? null : payloads.get(id),
        integer(row.get("VENDOR_CACHE_HIT_TOKENS")),
        integer(row.get("VENDOR_CACHE_MISS_TOKENS")),
        integer(row.get("VENDOR_CACHE_WRITE_TOKENS")),
        nullable(row.get("CACHE_BILLING_SOURCE")),
        nullable(row.get("PREFIX_SHA256")),
        doubleValue(row.get("LOCAL_PREFIX_HIT_RATIO")),
        integer(row.get("PREFIX_BREAK_BLOCK_INDEX")));
  }

  private ToolCallView toolView(
      Map<String, Object> row,
      Map<String, dev.workbench.framework.trace.GlassboxModels.ToolCallTrace> traces) {
    String id = nullable(row.get("ID"));
    return new ToolCallView(
        id,
        nullable(row.get("TOOL_NAME")),
        integer(row.get("TOOL_VERSION")),
        nullable(row.get("STATUS")),
        longValue(row.get("DURATION_MS")),
        nullable(row.get("CREATED_AT")),
        nullable(row.get("UPDATED_AT")),
        nullable(row.get("RESULT")),
        nullable(row.get("ERROR_MESSAGE")),
        nullable(row.get("RESOURCE_VERSION")),
        id == null ? null : traces.get(id));
  }

  private CheckView checkView(WorkflowCheck check) {
    return new CheckView(
        check.id().toString(),
        check.attemptNo(),
        check.check().id(),
        check.check().version(),
        check.status().name(),
        check.summary(),
        check.evidence(),
        check.externalEvidenceId(),
        check.evidenceCurrent(),
        check.inputsSha256(),
        check.startedAt() == null ? null : check.startedAt().toString(),
        check.finishedAt() == null ? null : check.finishedAt().toString(),
        check.inputs().stream()
            .map(
                input ->
                    new CheckInputView(
                        input.dependencyNodeId().toString(),
                        input.sourceKind().name(),
                        input.sourceAttemptId() == null ? null : input.sourceAttemptId().toString(),
                        input.sourceCheckId() == null ? null : input.sourceCheckId().toString(),
                        input.sourceRunId().toString(),
                        input.resultSha256(),
                        input.sourceResult()))
            .toList());
  }

  private HandoffView handoffView(WorkflowHandoff handoff, List<PlanNode> nodes) {
    return new HandoffView(
        handoff.version(),
        handoff.senderNodeId().toString(),
        label(nodes, handoff.senderNodeId()),
        handoff.senderAttemptId().toString(),
        handoff.senderAgentId().toString(),
        handoff.receiverNodeId().toString(),
        label(nodes, handoff.receiverNodeId()),
        handoff.receiverAttemptId().toString(),
        handoff.receiverAgentId().toString(),
        handoff.dependencyNodeId() == null ? null : handoff.dependencyNodeId().toString(),
        handoff.dependencyNodeId() == null ? null : label(nodes, handoff.dependencyNodeId()),
        handoff.acceptedAt() == null ? null : handoff.acceptedAt().toString(),
        handoff.sourceRunId() == null ? null : handoff.sourceRunId().toString(),
        handoff.sourceResult(),
        handoff.toolEvidence().stream()
            .map(
                evidence ->
                    new ToolEvidenceView(
                        evidence.toolCallId().toString(),
                        evidence.tool().name(),
                        evidence.version(),
                        evidence.resourceVersion()))
            .toList(),
        dev.workbench.framework.trace.StructuredHandoffExtractor.extract(handoff));
  }

  private String nodeResult(
      PlanNode node,
      List<WorkflowAttempt> attempts,
      List<WorkflowCheck> checks,
      List<Map<String, Object>> agents) {
    if (node.systemCheck()) {
      return checks.stream()
          .reduce((first, second) -> second)
          .map(check -> safe(check.summary(), safe(check.evidence(), null)))
          .orElse(null);
    }
    var latest = attempts.stream().max(Comparator.comparingInt(WorkflowAttempt::number));
    if (latest.isEmpty()) return null;
    String agentId = latest.get().agentId().toString();
    return agents.stream()
        .filter(row -> agentId.equals(nullable(row.get("ID"))))
        .map(row -> nullable(row.get("RESULT")))
        .filter(Objects::nonNull)
        .findFirst()
        .orElse(null);
  }

  private List<NodeEventView> nodeEvents(String runId, UUID nodeId) {
    return events
        .findByRunIdAndNodeIdAndRunSeqIsNotNullOrderByRunSeqAsc(runId, nodeId.toString())
        .stream()
        .map(
            event ->
                new NodeEventView(
                    event.getId(),
                    event.getEventType(),
                    event.getMessage(),
                    event.getCreatedAt(),
                    event.getAttemptId(),
                    event.getCheckId(),
                    event.getModelCallId(),
                    event.getToolCallId(),
                    event.getReasonCode()))
        .toList();
  }
}
