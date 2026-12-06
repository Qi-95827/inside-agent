package dev.workbench.planning;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.definition.AgentDefinition;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.framework.workflow.check.SystemCheckRegistry;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanDefinition;
import dev.workbench.framework.workflow.plan.PlanFactory;
import dev.workbench.framework.workflow.plan.PlanNodeKind;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanNodeStatus;
import dev.workbench.framework.workflow.plan.RevisionEdge;
import dev.workbench.framework.workflow.plan.WorkflowDefinition;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import dev.workbench.persistence.entity.PlanNodeAgentBindingEntity;
import dev.workbench.persistence.entity.PlanNodeEntity;
import dev.workbench.persistence.entity.PlanNodeSpecEntity;
import dev.workbench.persistence.entity.PlanRevisionEdgeEntity;
import dev.workbench.persistence.repository.PlanGraphRepository;
import dev.workbench.persistence.repository.PlanNodeAgentBindingRepository;
import dev.workbench.persistence.repository.PlanNodeSpecRepository;
import dev.workbench.persistence.repository.PlanRevisionEdgeRepository;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 计划物化：把固定计划、受控模板与已确认候选写成计划头、节点、依赖、节点规格、Agent 绑定与反思回边。
 *
 * <p>调用方必须已经开启事务：这里只做写入与受信引用核对，不自行提交，也不会在失败时留下半成品计划。
 */
final class PlanInitializationWriter {
  private final PlanFactory factory;
  private final AgentDefinitionCatalog definitions;
  private final SystemCheckRegistry checks;
  private final PlanGraphRepository graphStore;
  private final PlanNodeSpecRepository specStore;
  private final PlanNodeAgentBindingRepository bindings;
  private final PlanRevisionEdgeRepository revisionEdgeStore;
  private final PlanNodeViewMapper views;
  /** 边契约与来源蓝图只在 v2 候选计划出现；null 表示当前装配没有该存储（兼容独立单元验证）。 */
  private final PlanEdgeContractStore contracts;

  PlanInitializationWriter(
      PlanFactory factory,
      AgentDefinitionCatalog definitions,
      SystemCheckRegistry checks,
      PlanGraphRepository graphStore,
      PlanNodeSpecRepository specStore,
      PlanNodeAgentBindingRepository bindings,
      PlanRevisionEdgeRepository revisionEdgeStore,
      PlanNodeViewMapper views,
      PlanEdgeContractStore contracts) {
    this.factory = factory;
    this.definitions = definitions;
    this.checks = checks;
    this.graphStore = graphStore;
    this.specStore = specStore;
    this.bindings = bindings;
    this.revisionEdgeStore = revisionEdgeStore;
    this.views = views;
    this.contracts = contracts;
  }

  /** 兼容没有边契约存储的旧装配。 */
  PlanInitializationWriter(
      PlanFactory factory,
      AgentDefinitionCatalog definitions,
      SystemCheckRegistry checks,
      PlanGraphRepository graphStore,
      PlanNodeSpecRepository specStore,
      PlanNodeAgentBindingRepository bindings,
      PlanRevisionEdgeRepository revisionEdgeStore,
      PlanNodeViewMapper views) {
    this(
        factory,
        definitions,
        checks,
        graphStore,
        specStore,
        bindings,
        revisionEdgeStore,
        views,
        null);
  }

  /** 节点与依赖必须在同一事务写入；当前只创建服务端支持的固定计划。 */
  void initialize(String runId, boolean includeCoder) {
    PlanDefinition plan = factory.create(includeCoder);
    var workflow = plan.workflow();
    var ids = new java.util.LinkedHashMap<String, String>();
    for (var node : workflow.nodes()) ids.put(node.id(), UUID.randomUUID().toString());
    int sequence = 0;
    for (int i = 0; i < plan.nodes().size(); i++) {
      var node = plan.nodes().get(i);
      var workflowNode = workflow.nodes().get(i);
      AgentRole prerequisite =
          node.dependencies().isEmpty() ? null : node.dependencies().getFirst();
      var definition = workflowNode.agent();
      if (definitions.resolve(definition).permissionProfile() != node.role())
        throw new IllegalStateException("旧计划角色与 Agent 定义权限配置不一致。");
      String fingerprint = definitions.fingerprint(definition);
      var saved =
          new PlanNodeEntity(ids.get(workflowNode.id()), runId, ++sequence, PlanNodeStatus.PENDING);
      saved.setRoleCode(node.role().name());
      saved.setPrerequisiteRole(prerequisite == null ? null : prerequisite.name());
      saved.setDefinition(definition.id(), definition.version(), fingerprint);
      graphStore.saveNode(saved);
    }
    saveEdges(runId, workflow, ids);
  }

  /** 由创建运行事务调用，先保存计划和节点，再保存引用这些节点的边。 */
  void initializeWorkflow(
      String runId,
      WorkflowTemplate template,
      TaskDefinition task,
      boolean reviewRequired,
      String time) {
    String versionId = UUID.randomUUID().toString();
    var scope = template.scope();
    String authorization = scope.authorizationDigest(task);
    boolean hasSystemCheck =
        template.steps().stream().anyMatch(step -> step.kind() == PlanNodeKind.SYSTEM_CHECK);
    if (hasSystemCheck && scope == WorkflowTemplate.Scope.TEXT_ONLY)
      throw new IllegalArgumentException("系统检查节点只能用于工作区范围的模板。");
    // 先核对全部受信引用，再写入任何计划记录，避免留下半成品计划。
    boolean hasWorkspaceReader = false;
    for (var step : template.steps()) {
      if (step.kind() == PlanNodeKind.SYSTEM_CHECK) {
        checks.resolve(step.check());
        continue;
      }
      var definition = definitions.resolve(step.agent());
      PlanExecutionGuard.validateDefinition(scope, definition);
      hasWorkspaceReader |= !definition.tools().isEmpty();
    }
    var workflow =
        new WorkflowDefinition(
            template.steps().stream()
                .map(
                    step ->
                        new WorkflowDefinition.Node(
                            step.key(), step.agent(), step.check(), step.dependencies()))
                .toList());
    var ids = new java.util.LinkedHashMap<String, String>();
    graphStore.savePlan(
        versionId,
        runId,
        template.id(),
        template.version(),
        reviewRequired,
        reviewRequired ? null : time,
        scope.name(),
        authorization,
        template.maxAttempts());
    // 节点外键引用计划头，先让同一事务中的后续读取看到计划行。
    graphStore.flush();
    // 模板规格只能冻结本次任务已授权的文件范围；这里只做只读投影，绝不把目录或排除规则重新展开。
    // 目录级授权（例如整个工作区 "."）没有可枚举文件名时保持“无规格”，由分叉资格诚实报告缺失，
    // 绝不能用空集合冒充“已授权且不可写”而破坏执行守卫的一致性检查。
    var authorizedFiles =
        task.fileScopes() == null ? List.<String>of() : List.copyOf(task.fileScopes());
    boolean specifiable = !authorizedFiles.isEmpty();
    String specSource = specifiable ? templateSpecSourceSha(template, authorization, authorizedFiles) : null;
    int sequence = 0;
    for (var step : template.steps()) {
      String nodeId = UUID.randomUUID().toString();
      ids.put(step.key(), nodeId);
      if (step.kind() == PlanNodeKind.SYSTEM_CHECK) {
        // 检查只读取已结算的前置结果，不能使用 Agent 定义、角色或工具权限；也不为它伪造节点规格。
        int nodeSequence = ++sequence;
        var saved = new PlanNodeEntity(nodeId, runId, nodeSequence, PlanNodeStatus.PENDING);
        saved.setPlanVersionId(versionId);
        saved.setNodeKey(step.key());
        saved.setNodeLabel(step.label());
        saved.setPhaseKey(step.phase());
        saved.setWorkspaceRead(false);
        saved.setWorkspaceWrite(false);
        saved.setNodeKind(PlanNodeKind.SYSTEM_CHECK);
        saved.setCheck(step.check().id(), step.check().version());
        graphStore.saveNode(saved);
        continue;
      }
      var definition = definitions.resolve(step.agent());
      boolean workspaceRead = !definition.tools().isEmpty();
      boolean workspaceWrite = definition.tools().contains(ToolKind.WORKSPACE_WRITE);
      int nodeSequence = ++sequence;
      var saved = new PlanNodeEntity(nodeId, runId, nodeSequence, PlanNodeStatus.PENDING);
      saved.setDefinition(
          step.agent().id(), step.agent().version(), definitions.fingerprint(step.agent()));
      saved.setPlanVersionId(versionId);
      saved.setNodeKey(step.key());
      saved.setNodeLabel(step.label());
      saved.setPhaseKey(step.phase());
      saved.setPermissionRole(definition.permissionProfile().name());
      saved.setWorkspaceRead(workspaceRead);
      saved.setWorkspaceWrite(workspaceWrite);
      saved.setMaxNodeModelCalls(step.budget() == null ? null : step.budget().maxModelCalls());
      saved.setMaxNodeToolCalls(step.budget() == null ? null : step.budget().maxToolCalls());
      saved.setNodeKind(PlanNodeKind.AGENT);
      graphStore.saveNode(saved);
      // 模板节点同样冻结读写范围：读节点=本次已授权文件，写节点=本次已授权文件；无工具节点为空。
      // 这里直接复用任务落库的有效文件集合，不重新展开目录、不追加排除项，授权范围只可能相等或为空。
      if (specifiable) {
        saveTemplateSpec(
            runId,
            nodeId,
            step.key(),
            specSource,
            workspaceRead ? authorizedFiles : List.of(),
            workspaceWrite ? authorizedFiles : List.of());
      }
    }
    if (scope.hasWorkspace() && !hasWorkspaceReader)
      throw new IllegalArgumentException("工作区模板缺少读取节点。");
    saveEdges(runId, workflow, ids);
    graphStore.flush();
    var nodes = views.find(runId);
    if (scope.allowsWrite()) PlanExecutionGuard.requireIndependentReview(nodes);
    // 图摘要绑定节点规格摘要，执行前守卫会重算并拒绝任何被静默替换的模板规格。
    String graphFingerprint =
        PlanGraphFingerprint.fingerprint(
            nodes, scope, authorization, template.maxAttempts(), views.specsByNode(runId));
    graphStore.updateGraphSha256(versionId, graphFingerprint);
    graphStore.flush();
  }

  /**
   * 模板节点规格来源摘要：绑定模板标识、版本、范围、授权摘要与本次已授权文件。
   *
   * <p>该摘要写入既有 {@code candidate_sha256} 列，作为「这份规格由哪个冻结模板版本生成」的不可猜测凭据； 历史模板运行没有该行，分叉资格会诚实报告 {@code NODE_SPEC_MISSING}，不做回填。
   */
  static String templateSpecSourceSha(
      WorkflowTemplate template, String authorization, List<String> authorizedFiles) {
    var digest = new CanonicalDigest("plan-template-node-spec-v1");
    digest.field(template.id());
    digest.field(template.version());
    digest.field(template.scope().name());
    digest.field(authorization);
    var files = authorizedFiles == null ? List.<String>of() : authorizedFiles;
    digest.field(files.size());
    for (String path : files) digest.field(path);
    return digest.hex();
  }

  /** 保存一个模板节点的冻结规格；产出与验收条件在模板路径没有声明，保持为空而不是编造。 */
  private void saveTemplateSpec(
      String runId,
      String nodeId,
      String nodeKey,
      String specSource,
      List<String> readFiles,
      List<String> writeFiles) {
    var outputs = List.<PlanNodeSpec.Output>of();
    var acceptance = List.<String>of();
    specStore.save(
        new PlanNodeSpecEntity(
            nodeId,
            runId,
            nodeKey,
            specSource,
            views.writeJson(readFiles),
            views.writeJson(writeFiles),
            views.writeJson(outputs),
            views.writeJson(acceptance),
            PlanNodeSpec.digest(specSource, nodeKey, readFiles, writeFiles, outputs, acceptance)));
  }

  /**
   * 把已确认的候选计划物化为运行计划、节点规格和依赖。
   *
   * <p>节点文件范围、产出契约和候选摘要一起保存；确认事务提交后运行才能派发。图摘要使用 v6 协议，额外绑定每个节点的规格摘要，防止持久化规格被静默替换。
   */
  void initializeFromCandidate(
      String runId, CandidateRunPlan candidatePlan, TaskDefinition task, String time) {
    // 纯文本蓝图没有工作区：必须落到 TEXT_ONLY 范围，否则 authorizationDigest 会因缺少工作区而拒绝启动。
    // v2 计划显式携带范围与尝试上限，优先采用，避免编辑过的蓝图被历史推导静默改写。
    var scope =
        candidatePlan.scopeType() != null
            ? WorkflowTemplate.Scope.valueOf(candidatePlan.scopeType())
            : task.workspaceId() == null && !task.writeEnabled()
                ? WorkflowTemplate.Scope.TEXT_ONLY
                : task.writeEnabled()
                    ? WorkflowTemplate.Scope.WORKSPACE_WRITE_AUTHORIZED
                    : WorkflowTemplate.Scope.WORKSPACE_READ_ONLY;
    int maxAttempts = candidatePlan.maxAttempts() == null ? 2 : candidatePlan.maxAttempts();
    String authorization = scope.authorizationDigest(task);
    String versionId = UUID.randomUUID().toString();
    var definitionsByKey = new java.util.LinkedHashMap<String, AgentDefinition>();
    for (var node : candidatePlan.nodes()) {
      var definition = definitions.resolve(node.definition());
      PlanExecutionGuard.validateDefinition(scope, definition);
      if (!node.readFiles().isEmpty() && definition.tools().isEmpty())
        throw new IllegalArgumentException("读取工作区的节点缺少受信工具定义。");
      if (!node.writeFiles().isEmpty() && !definition.tools().contains(ToolKind.WORKSPACE_WRITE))
        throw new IllegalArgumentException("写入节点缺少受信写入工具。");
      definitionsByKey.put(node.key(), definition);
    }
    graphStore.savePlan(
        versionId, runId, "plan-candidate", 1, false, time, scope.name(), authorization, maxAttempts);
    // 先 flush 保证计划行已经插入，再在同事务内写来源引用；否则 UPDATE 会命中 0 行。
    graphStore.flush();
    if (candidatePlan.source() != null && contracts != null)
      contracts.saveSource(
          runId,
          candidatePlan.source().blueprintId(),
          candidatePlan.source().version(),
          candidatePlan.source().graphSha256());
    graphStore.flush();
    var ids = new java.util.LinkedHashMap<String, String>();
    int sequence = 0;
    for (var node : candidatePlan.nodes()) {
      var definition = definitionsByKey.get(node.key());
      String nodeId = UUID.randomUUID().toString();
      ids.put(node.key(), nodeId);
      var saved = new PlanNodeEntity(nodeId, runId, ++sequence, PlanNodeStatus.PENDING);
      saved.setPlanVersionId(versionId);
      saved.setNodeKey(node.key());
      saved.setNodeLabel(node.title());
      saved.setPhaseKey(node.phase());
      saved.setDefinition(
          node.definition().id(),
          node.definition().version(),
          definitions.fingerprint(node.definition()));
      saved.setPermissionRole(definition.permissionProfile().name());
      saved.setWorkspaceRead(!node.readFiles().isEmpty());
      saved.setWorkspaceWrite(!node.writeFiles().isEmpty());
      saved.setNodeKind(PlanNodeKind.AGENT);
      var budget = candidatePlan.nodeBudgets().get(node.key());
      if (budget != null) {
        // 蓝图节点预算落到既有列：调度与运行控制直接按 plan_nodes 读取，无需新的运行期通道。
        saved.setMaxNodeModelCalls(budget.maxModelCalls());
        saved.setMaxNodeToolCalls(budget.maxToolCalls());
      }
      var modelOverride = candidatePlan.modelOverrides().get(node.key());
      if (modelOverride != null) saved.setModelOverrideJson(views.writeJson(modelOverride));
      graphStore.saveNode(saved);
      saveBinding(saved, runId, node, definition, time);
      String specSha =
          PlanNodeSpec.digest(
              candidatePlan.candidateSha256(),
              node.key(),
              node.readFiles(),
              node.writeFiles(),
              node.outputs(),
              node.acceptanceCriteria());
      specStore.save(
          new PlanNodeSpecEntity(
              nodeId,
              runId,
              node.key(),
              candidatePlan.candidateSha256(),
              views.writeJson(node.readFiles()),
              views.writeJson(node.writeFiles()),
              views.writeJson(node.outputs()),
              views.writeJson(node.acceptanceCriteria()),
              specSha));
    }
    for (var node : candidatePlan.nodes())
      for (String dependency : node.dependsOn())
        graphStore.saveEdge(runId, ids.get(node.key()), ids.get(dependency));
    persistedRevisionEdges(runId, ids, candidatePlan.revisionEdges(), time);
    persistedEdgeContracts(runId, ids, candidatePlan.edgeContracts());
    graphStore.flush();
    var nodes = views.find(runId);
    if (scope.allowsWrite()) PlanExecutionGuard.requireIndependentReview(nodes);
    graphStore.updateGraphSha256(
        versionId,
        PlanGraphFingerprint.fingerprint(
            nodes,
            scope,
            authorization,
            maxAttempts,
            views.specsByNode(runId),
            views.bindingsByNode(runId),
            views.revisionEdges(runId),
            persistedContracts(candidatePlan.edgeContracts(), ids),
            candidatePlan.source(),
            candidatePlan.modelOverrides()));
    graphStore.flush();
  }

  /** 持久化节点选择的内置/私有定义版本、理由和组件快照；内置也记录来源以便页面解释。 */
  private void saveBinding(
      PlanNodeEntity node,
      String runId,
      CandidateRunPlan.Node planned,
      AgentDefinition definition,
      String time) {
    if (bindings == null) return;
    var binding = planned.binding();
    String components =
        binding == null
            ? null
            : views.writeJson(
                Map.of(
                    "skills", binding.skills(),
                    "tools", binding.tools()));
    bindings.save(
        new PlanNodeAgentBindingEntity(
            node.getId(),
            runId,
            definitions.isPrivate(planned.definition()) ? "PRIVATE" : "BUILTIN",
            planned.definition().id(),
            planned.definition().version(),
            binding == null ? definitions.fingerprint(planned.definition()) : binding.specSha256(),
            binding == null ? "BUILTIN" : binding.source(),
            binding == null ? "未指定私有 Agent，沿用角色对应的内置定义。" : binding.reason(),
            binding == null ? definition.name() : binding.name(),
            components,
            time));
  }

  /** 把候选声明的反思回边落库；节点键通过同一物化映射转成持久化节点标识。 */
  private void persistedRevisionEdges(
      String runId, Map<String, String> ids, List<RevisionEdge> edges, String time) {
    if (revisionEdgeStore == null || edges.isEmpty()) return;
    for (var edge : edges) {
      String reviewerId = ids.get(edge.fromReviewerNodeKey());
      String targetId = ids.get(edge.toTargetNodeKey());
      if (reviewerId == null || targetId == null)
        throw new IllegalArgumentException("反思回边引用了未物化的计划节点。");
      revisionEdgeStore.save(
          new PlanRevisionEdgeEntity(
              UUID.randomUUID().toString(),
              runId,
              reviewerId,
              targetId,
              edge.maxRevisions(),
              0,
              null,
              time,
              time));
    }
  }

  /** 把候选契约的节点键换成持久化节点标识，供图摘要按稳定顺序绑定。 */
  private static List<CandidateRunPlan.EdgeContract> persistedContracts(
      List<CandidateRunPlan.EdgeContract> contracts, Map<String, String> ids) {
    if (contracts == null || contracts.isEmpty()) return List.of();
    var result = new java.util.ArrayList<CandidateRunPlan.EdgeContract>();
    for (var contract : contracts) {
      String from = ids.get(contract.fromNodeKey());
      String to = ids.get(contract.toNodeKey());
      if (from == null || to == null) continue;
      result.add(
          new CandidateRunPlan.EdgeContract(from, to, contract.contractJson(), contract.contractSha256()));
    }
    return List.copyOf(result);
  }

  /** 把候选声明的边契约落库；端点必须已经在本次物化中生成。 */
  private void persistedEdgeContracts(
      String runId, Map<String, String> ids, List<CandidateRunPlan.EdgeContract> edges) {
    if (contracts == null || edges == null || edges.isEmpty()) return;
    for (var edge : edges) {
      String from = ids.get(edge.fromNodeKey());
      String to = ids.get(edge.toNodeKey());
      if (from == null || to == null)
        throw new IllegalArgumentException("边契约引用了未物化的计划节点：" + edge.fromNodeKey());
      contracts.save(runId, from, to, edge.contractJson(), edge.contractSha256());
    }
  }

  /** 按模板依赖保存节点边；节点键与持久化标识由调用方在同一事务内提供。 */
  private void saveEdges(
      String runId, WorkflowDefinition workflow, Map<String, String> ids) {
    for (var node : workflow.nodes()) {
      for (var prerequisite : node.dependencies()) {
        graphStore.saveEdge(runId, ids.get(node.id()), ids.get(prerequisite));
      }
    }
  }
}
