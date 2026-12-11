package dev.workbench.studio;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunLimits;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.persistence.entity.PrivateAgentVersionEntity;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.planning.BlueprintRunLauncher;
import dev.workbench.studio.BlueprintModels.Draft;
import dev.workbench.studio.BlueprintModels.LaunchRequest;
import dev.workbench.studio.BlueprintModels.LaunchView;
import dev.workbench.studio.BlueprintModels.Node;
import dev.workbench.studio.BlueprintModels.RevisionEdge;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import dev.workbench.workspace.WorkspaceService;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * 蓝图启动：幂等键校验 + 工作区展开 + 写集互斥 + 单事务物化。
 *
 * <p>已知边界（本迭代显式声明）：路径模式目前只接受字面相对路径，含通配符的模式直接拒绝（{@code GLOB_NOT_SUPPORTED}），
 * 以避免把 {@code src/**} 误展开成整个目录；写集互斥使用本类实现的显式两两不相交校验，而不是复用候选计划冲突分析器。
 */
@Service
public class BlueprintLaunchService {
  private static final RunLimits DEFAULT_LIMITS = new RunLimits(12, 12, 6, null, 3, 240, 10, 10);

  private final BlueprintService blueprints;
  private final StudioStore store;
  private final ExecutionScopeResolver scopes;
  private final WorkspaceService workspaces;
  private final WorkspaceAuthorizationService authorizations;
  private final AgentDefinitionCatalog definitions;
  private final BlueprintRunLauncher launcher;
  private final dev.workbench.store.RunRecordReadPort records;
  /** BYOK 连接复核：user 覆盖必须在启动前确认已启用且归属当前用户。 */
  private final dev.workbench.modelconnection.ModelConnectionService connections;
  private final dev.workbench.privateagent.PrivateAgentCatalog privateAgents;
  private final dev.workbench.task.CostService costs;
  private final dev.workbench.planning.PlanService plans;
  private final dev.workbench.store.GlassboxTraceStore traces;
  /** 启动事务边界：物化、幂等记录与派发注册必须在同一事务内。 */
  private final org.springframework.transaction.support.TransactionTemplate transactions;
  private final ObjectMapper json;
  private final dev.workbench.modelconnection.ModelPolicyService modelPolicies;

  /** 兼容不注入统一策略的旧单元测试装配；生产装配使用带策略的十七参构造器。 */
  public BlueprintLaunchService(
      BlueprintService blueprints,
      StudioStore store,
      ExecutionScopeResolver scopes,
      WorkspaceService workspaces,
      WorkspaceAuthorizationService authorizations,
      AgentDefinitionCatalog definitions,
      BlueprintRunLauncher launcher,
      dev.workbench.store.RunRecordReadPort records,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.privateagent.PrivateAgentCatalog privateAgents,
      dev.workbench.task.CostService costs,
      dev.workbench.planning.PlanService plans,
      dev.workbench.store.GlassboxTraceStore traces,
      org.springframework.transaction.support.TransactionTemplate transactions,
      ObjectMapper json) {
    this(
        blueprints,
        store,
        scopes,
        workspaces,
        authorizations,
        definitions,
        launcher,
        records,
        connections,
        privateAgents,
        costs,
        plans,
        traces,
        transactions,
        json,
        null);
  }

  @org.springframework.beans.factory.annotation.Autowired
  public BlueprintLaunchService(
      BlueprintService blueprints,
      StudioStore store,
      ExecutionScopeResolver scopes,
      WorkspaceService workspaces,
      WorkspaceAuthorizationService authorizations,
      AgentDefinitionCatalog definitions,
      BlueprintRunLauncher launcher,
      dev.workbench.store.RunRecordReadPort records,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.privateagent.PrivateAgentCatalog privateAgents,
      dev.workbench.task.CostService costs,
      dev.workbench.planning.PlanService plans,
      dev.workbench.store.GlassboxTraceStore traces,
      org.springframework.transaction.support.TransactionTemplate transactions,
      ObjectMapper json,
      dev.workbench.modelconnection.ModelPolicyService modelPolicies) {
    this.blueprints = blueprints;
    this.store = store;
    this.scopes = scopes;
    this.workspaces = workspaces;
    this.authorizations = authorizations;
    this.definitions = definitions;
    this.launcher = launcher;
    this.records = records;
    this.connections = connections;
    this.privateAgents = privateAgents;
    this.costs = costs;
    this.plans = plans;
    this.traces = traces;
    this.transactions = transactions;
    this.json = json;
    this.modelPolicies = modelPolicies;
  }

  /**
   * 启动一次蓝图运行。
   *
   * <p>同一 {@code (owner, clientRequestId)}：同参返回原运行（{@code replayed=true}）；异参返回 409。
   *
   * <p>事务边界：物化、幂等记录与「提交后派发」的注册都在同一个事务里（{@link #transactions}）。
   * 并发同键由唯一约束兜底：冲突方回滚后独立查回胜者，同参复用、异参 409；不会二次派发。
   */
  public LaunchView launch(String blueprintId, int version, LaunchRequest request) {
    if (request == null) throw new IllegalArgumentException("启动请求不能为空。");
    String requestSha = requestDigest(blueprintId, version, request);
    String clientRequestId =
        request.clientRequestId() == null || request.clientRequestId().isBlank()
            ? null
            : request.clientRequestId().strip();
    try {
      return transactions.execute(
          status -> launchInTransaction(blueprintId, version, request, requestSha));
    } catch (org.springframework.dao.DataIntegrityViolationException conflict) {
      if (clientRequestId == null) throw conflict;
      var winner =
          store
              .findLaunch(scope(), clientRequestId)
              .orElseThrow(() -> conflict);
      if (!winner.requestSha256().equals(requestSha))
        throw new ResponseStatusException(
            HttpStatus.CONFLICT, "同一幂等键已用于不同参数的启动请求。");
      return new LaunchView(winner.runId(), taskId(winner.runId()), null, true);
    }
  }

  private LaunchView launchInTransaction(
      String blueprintId, int version, LaunchRequest request, String requestSha) {
    boolean idempotent = request.clientRequestId() != null && !request.clientRequestId().isBlank();
    if (idempotent) {
      var existing = store.findLaunch(scope(), request.clientRequestId().strip());
      if (existing.isPresent()) {
        if (!existing.get().requestSha256().equals(requestSha))
          throw new ResponseStatusException(
              HttpStatus.CONFLICT, "同一幂等键已用于不同参数的启动请求。");
        return new LaunchView(existing.get().runId(), taskId(existing.get().runId()), null, true);
      }
    }
    var versionRow = blueprints.requireVersion(blueprintId, version);
    var snapshot = store.normalizedGraph(versionRow).snapshot();
    if (!BlueprintGraph.digest(json, snapshot).equals(versionRow.graphSha256()))
      throw new ResponseStatusException(
          HttpStatus.CONFLICT, "蓝图规范化子表与版本摘要不一致，拒绝启动（数据可能被篡改）。");
    String workspaceId = requireOwnedWorkspace(request.workspaceId());
    String scopeType = BlueprintGraph.normalizedScope(snapshot.requiredScope());
    boolean writeScope = "WORKSPACE_WRITE_AUTHORIZED".equals(scopeType);
    if (writeScope && workspaceId == null)
      throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "写入蓝图必须指定工作区。");
    var expanded = expand(snapshot, workspaceId);
    requireDisjointWrites(expanded);
    var resolved = resolveModelsAndBudgets(snapshot, request);
    var prepared =
        authorizations.prepare(
            workspaceId,
            expanded.allFiles(),
            List.of(),
            List.of());
    var plan =
        plan(
            snapshot,
            expanded,
            resolved,
            scopeType,
            blueprintId,
            version,
            versionRow.graphSha256());
    var task =
        task(
            request,
            snapshot,
            workspaceId,
            writeScope,
            prepared.effectiveFiles());
    String runId = UUID.randomUUID().toString();
    launcher.launch(
        new BlueprintRunLauncher.Launch(
            task,
            UUID.fromString(runId),
            DEFAULT_LIMITS,
            plan,
            prepared,
            resolved.pricing(),
            "蓝图「" + snapshot.name() + "」v" + version + " 已按工作区展开并启动。"));
    if (idempotent) {
      store.insertLaunch(
          scope(),
          request.clientRequestId().strip(),
          requestSha,
          blueprintId,
          version,
          runId);
    }
    persistBreakpoints(snapshot, runId);
    return new LaunchView(runId, task.id().toString(), workspaceId, false);
  }

  /**
   * 预设断点：节点自身 {@code breakpointBefore} 与交接边的 {@code breakpointOnHandoff}（接收节点）合并归一，
   * 在物化后的同一事务内写入 {@code workflow_plan_controls.breakpoints_json}，派发前即生效。
   */
  private void persistBreakpoints(Draft snapshot, String runId) {
    var keys = new LinkedHashSet<String>();
    for (var node : snapshot.nodes()) if (node.breakpointBefore()) keys.add(node.key());
    for (var edge : snapshot.edges()) if (edge.breakpointOnHandoff()) keys.add(edge.to());
    if (keys.isEmpty()) return;
    var ids =
        plans.find(runId).stream()
            .filter(node -> keys.contains(node.key()))
            .map(node -> node.id().toString())
            .toList();
    if (ids.isEmpty()) return;
    traces.updatePlanControl(
        runId, null, new dev.workbench.store.GlassboxTraceStore.CollectionOrNull(ids));
  }

  /** 逐节点展开后的文件集合。 */
  private record Expanded(Map<String, List<String>> reads, Map<String, List<String>> writes) {
    List<String> allFiles() {
      var files = new LinkedHashSet<String>();
      reads.values().forEach(files::addAll);
      writes.values().forEach(files::addAll);
      return List.copyOf(files);
    }
  }

  private Expanded expand(Draft snapshot, String workspaceId) {
    var reads = new LinkedHashMap<String, List<String>>();
    var writes = new LinkedHashMap<String, List<String>>();
    boolean needsGlob = snapshot.nodes().stream().anyMatch(node -> hasGlob(node));
    var authorized = workspaceId == null || !needsGlob ? List.<String>of() : authorizedFiles(workspaceId);
    for (var node : snapshot.nodes()) {
      reads.put(node.key(), expandPatterns(node.key(), node.readPatterns(), "read", authorized));
      writes.put(node.key(), expandPatterns(node.key(), node.writePatterns(), "write", authorized));
      if (!reads.get(node.key()).containsAll(writes.get(node.key())))
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "节点写入范围必须属于读取范围：" + node.key());
      if (workspaceId == null && !reads.get(node.key()).isEmpty())
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "纯文本蓝图不能声明工作区文件：" + node.key());
    }
    return new Expanded(reads, writes);
  }

  private boolean hasGlob(Node node) {
    return concat(node.readPatterns(), node.writePatterns()).stream()
        .filter(java.util.Objects::nonNull)
        .anyMatch(BlueprintLaunchService::isGlob);
  }

  private static List<String> concat(List<String> left, List<String> right) {
    var result = new ArrayList<String>();
    if (left != null) result.addAll(left);
    if (right != null) result.addAll(right);
    return result;
  }

  private static boolean isGlob(String pattern) {
    return pattern.contains("*") || pattern.contains("?") || pattern.contains("[") || pattern.contains("{");
  }

  /** 工作区当前授权文件集，用于把 glob 展开为具体路径；读取失败直接阻断启动。 */
  private List<String> authorizedFiles(String workspaceId) {
    try {
      return workspaces.authorizedFiles(workspaceId, List.of("."), List.of());
    } catch (RuntimeException error) {
      throw new ResponseStatusException(
          HttpStatus.UNPROCESSABLE_ENTITY, "无法读取工作区授权文件集：" + error.getMessage(), error);
    }
  }

  /**
   * 安全展开：只允许工作区内规范相对路径；glob 只在当前授权文件集内匹配。
   *
   * <p>写模式匹配为空直接阻断，避免「以为写了却什么也没写」；展开后的具体路径仍要经过写集互斥校验。
   */
  private List<String> expandPatterns(
      String nodeKey, List<String> patterns, String kind, List<String> authorized) {
    var result = new LinkedHashSet<String>();
    if (patterns == null) return List.copyOf(result);
    for (String raw : patterns) {
      if (raw == null || raw.isBlank()) continue;
      String pattern = raw.strip().replace('\\', '/');
      if (pattern.startsWith("/") || pattern.contains(".."))
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "路径必须是工作区内的相对路径：" + pattern);
      if (!isGlob(pattern)) {
        if (!authorized.isEmpty() && !authorized.contains(pattern))
          throw new ResponseStatusException(
              HttpStatus.UNPROCESSABLE_ENTITY,
              "路径不在授权文件集内：" + pattern + "（节点 " + nodeKey + " 的 " + kind + " 模式）");
        result.add(pattern);
        continue;
      }
      var matcher = java.nio.file.FileSystems.getDefault().getPathMatcher("glob:" + pattern);
      var matched =
          authorized.stream()
              .filter(file -> matcher.matches(java.nio.file.Path.of(file)))
              .toList();
      if (matched.isEmpty() && "write".equals(kind))
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "写模式未匹配任何授权文件：" + pattern + "（节点 " + nodeKey + "）");
      result.addAll(matched);
    }
    return List.copyOf(result);
  }

  /** 只接受字面相对路径；通配符一律拒绝，避免「模式匹配整个目录」造成超授权。 */
  private List<String> literal(String nodeKey, List<String> patterns, String kind) {
    var result = new ArrayList<String>();
    for (String pattern : patterns) {
      if (pattern == null || pattern.isBlank()) continue;
      String value = pattern.strip().replace('\\', '/');
      if (value.contains("*") || value.contains("?") || value.contains("["))
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY,
            "GLOB_NOT_SUPPORTED：" + nodeKey + " 的" + kind + "模式含通配符，当前只接受字面相对路径。");
      if (value.startsWith("/") || value.contains(".."))
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "路径必须是工作区内的相对路径：" + value);
      result.add(value);
    }
    return List.copyOf(new LinkedHashSet<>(result));
  }

  /** 写集必须两两不相交：同一文件不允许被两个节点同时声明写入。 */
  private void requireDisjointWrites(Expanded expanded) {
    Map<String, String> owner = new LinkedHashMap<>();
    for (var entry : expanded.writes().entrySet()) {
      for (String file : entry.getValue()) {
        String previous = owner.putIfAbsent(file, entry.getKey());
        if (previous != null && !previous.equals(entry.getKey()))
          throw new ResponseStatusException(
              HttpStatus.UNPROCESSABLE_ENTITY,
              "写集冲突：" + file + " 同时被 " + previous + " 与 " + entry.getKey() + " 写入。");
      }
    }
  }

  private CandidateRunPlan plan(
      Draft snapshot,
      Expanded expanded,
      Resolved resolved,
      String scopeType,
      String blueprintId,
      int version,
      String graphSha256) {
    var nodes = new ArrayList<CandidateRunPlan.Node>();
    var dependencies = dependencyMap(snapshot);
    for (var node : snapshot.nodes()) {
      var outputs =
          node.outputs().stream()
              .map(
                  path ->
                      new PlanNodeSpec.Output(PlanNodeSpec.Kind.FILE, path, false))
              .toList();
      nodes.add(
          new CandidateRunPlan.Node(
              node.key(),
              node.label(),
              // 阶段键会进入工作流步骤校验（只允许小写与连字符），语义角色必须在此归一。
              node.semanticRole().toLowerCase(java.util.Locale.ROOT),
              definitionRef(node),
              dependencies.getOrDefault(node.key(), List.of()),
              expanded.reads().get(node.key()),
              expanded.writes().get(node.key()),
              outputs,
              List.of()));
    }
    var revisionEdges =
        snapshot.revisionEdges().stream()
            .map(
                edge ->
                    new dev.workbench.framework.workflow.plan.RevisionEdge(
                        edge.reviewer(), edge.target(), edge.maxRevisions()))
            .toList();
    var budgets = resolved.budgets();
    var contracts = new ArrayList<CandidateRunPlan.EdgeContract>();
    for (var edge : snapshot.edges()) {
      if (edge.handoffContract() == null) continue;
      String contractJson =
          dev.workbench.framework.tool.CanonicalJson.canonical(
              json, json.valueToTree(edge.handoffContract()));
      contracts.add(
          new CandidateRunPlan.EdgeContract(
              edge.from(),
              edge.to(),
              contractJson,
              dev.workbench.framework.tool.CanonicalJson.sha256(contractJson)));
    }
    return new CandidateRunPlan(
        2,
        BlueprintGraph.digest(json, snapshot),
        nodes,
        revisionEdges,
        scopeType,
        snapshot.maxAttempts() == null ? 2 : snapshot.maxAttempts(),
        resolved.budgets(),
        List.copyOf(contracts),
        new CandidateRunPlan.Source(blueprintId, version, graphSha256),
        resolved.modelOverrides());
  }

  /** 启动期冻结结果：逐节点最终模型、预算与整次运行的定价。 */
  private record Resolved(
      Map<String, CandidateRunPlan.ModelOverride> modelOverrides,
      Map<String, CandidateRunPlan.NodeBudget> budgets,
      dev.workbench.planning.BudgetPricing pricing) {}

  /**
   * 逐节点解析最终生效模型并合并预算：
   * {@code node.modelOverride > privateAgent.FIXED > launchRequest.model}。
   *
   * <p>BYOK：连接不存在或不属于当前用户 → 404；本人连接被禁用 → 422；宿主全局 deepseek 需管理员/历史领取资格。
   * 定价只对 BYOK 组合冻结（mock/宿主 deepseek 不产生计费预留）。
   */
  private Resolved resolveModelsAndBudgets(Draft snapshot, LaunchRequest request) {
    // 生产默认关闭 MOCK 与宿主机旧密钥：任务级模式也必须先经过统一策略，避免只校验节点覆写。
    boolean legacyFallback = modelPolicies == null || modelPolicies.legacyFallbackAllowed();
    String taskMode;
    if (request.modelMode() == null || request.modelMode().isBlank()) {
      if (!legacyFallback)
        throw new dev.workbench.framework.api.CodedClientException(
            dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
            "启动蓝图为运行必须显式选择模型模式与已启用的自有模型连接（BYOK/Ollama）。");
      taskMode = "mock";
    } else {
      taskMode = request.modelMode().strip().toLowerCase(Locale.ROOT);
    }
    var overrides = new LinkedHashMap<String, CandidateRunPlan.ModelOverride>();
    var budgets = new LinkedHashMap<String, CandidateRunPlan.NodeBudget>();
    var priceRequests =
        new java.util.ArrayList<dev.workbench.planning.CandidateBudgetValidator.PriceRequest>();
    var priceKeys = new LinkedHashSet<String>();
    for (var node : snapshot.nodes()) {
      var privateVersion = privateVersion(node);
      Integer defaultModelCalls = null;
      Integer defaultToolCalls = null;
      if (privateVersion != null) {
        var budget = parseDefaultBudget(privateVersion.getDefaultBudgetJson(), node.key());
        defaultModelCalls = budget.maxModelCalls();
        defaultToolCalls = budget.maxToolCalls();
      }
      Integer modelCalls =
          node.budget() == null ? null : node.budget().maxModelCalls();
      Integer toolCalls =
          node.budget() == null ? null : node.budget().maxToolCalls();
      Integer mergedModelCalls = modelCalls != null ? modelCalls : defaultModelCalls;
      Integer mergedToolCalls = toolCalls != null ? toolCalls : defaultToolCalls;
      if (mergedModelCalls != null || mergedToolCalls != null)
        budgets.put(
            node.key(), new CandidateRunPlan.NodeBudget(mergedModelCalls, mergedToolCalls));

      String resolvedMode = taskMode;
      String connectionId = null;
      var nodeOverride = node.modelOverride();
      if (nodeOverride != null && nodeOverride.mode() != null && !nodeOverride.mode().isBlank()) {
        resolvedMode = nodeOverride.mode().strip().toLowerCase(Locale.ROOT);
        connectionId = nodeOverride.connectionId();
      } else {
        var fixed =
            "private".equalsIgnoreCase(node.agentKind())
                ? privateAgents.fixedModelMode(
                    new AgentDefinitionRef(node.definitionId(), node.definitionVersion()))
                : java.util.Optional.<dev.workbench.domain.ModelMode>empty();
        if (fixed.isPresent()) resolvedMode = fixed.get().code();
        else if ("user".equals(taskMode)) connectionId = request.modelConnectionId();
      }
      dev.workbench.domain.ModelMode mode;
      try {
        mode = dev.workbench.domain.ModelMode.fromCode(resolvedMode);
      } catch (RuntimeException invalid) {
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "节点「" + node.label() + "」的模型模式无效：" + resolvedMode);
      }
      if (mode == dev.workbench.domain.ModelMode.USER) {
        requireOwnedConnection(node.label(), connectionId);
        addPriceRequest(
            priceRequests,
            priceKeys,
            dev.workbench.domain.ModelKind.USER_CONNECTION,
            connectionId);
      } else {
        connectionId = null;
        if (mode == dev.workbench.domain.ModelMode.MOCK && modelPolicies != null)
          modelPolicies.requireMockAllowed("蓝图节点「" + node.label() + "」");
        if (mode == dev.workbench.domain.ModelMode.DEEPSEEK && modelPolicies != null)
          modelPolicies.requireHostLegacyAllowed("蓝图节点「" + node.label() + "」");
        addPriceRequest(
            priceRequests, priceKeys, dev.workbench.domain.ModelKind.forMode(mode), null);
      }
      if (mode == dev.workbench.domain.ModelMode.DEEPSEEK) connections.requireLegacyKeyAccess();
      overrides.put(
          node.key(), new CandidateRunPlan.ModelOverride(mode.code(), connectionId));
    }
    // 费用硬预算只在用户显式填写时冻结：未填时允许无参考单价的 Ollama/BYOK 正常启动，
    // 不再强加平台默认预算，也不再因缺参考单价把纯本地蓝图挡在门外。
    var pricing =
        request.maxCostMicros() == null
            ? null
            : costs.requireBudgetPricingFor(priceRequests, request.maxCostMicros());
    return new Resolved(Map.copyOf(overrides), Map.copyOf(budgets), pricing);
  }

  /** 同一连接/模型只冻结一次；不同 BYOK 连接各自生成复合键。 */
  private static void addPriceRequest(
      java.util.List<dev.workbench.planning.CandidateBudgetValidator.PriceRequest> requests,
      java.util.Set<String> keys,
      dev.workbench.domain.ModelKind kind,
      String connectionId) {
    String key =
        kind == dev.workbench.domain.ModelKind.USER_CONNECTION
            ? "user:" + connectionId
            : kind.code();
    if (keys.add(key))
      requests.add(
          new dev.workbench.planning.CandidateBudgetValidator.PriceRequest(kind, connectionId));
  }

  private void requireOwnedConnection(String nodeLabel, String connectionId) {
    if (connectionId == null || connectionId.isBlank())
      throw new ResponseStatusException(
          HttpStatus.UNPROCESSABLE_ENTITY, "节点「" + nodeLabel + "」的 user 模型覆盖缺少连接。");
    try {
      connections.requireEnabledOwned(connectionId);
    } catch (org.springframework.dao.EmptyResultDataAccessException missingOrForeign) {
      throw new ResponseStatusException(
          HttpStatus.NOT_FOUND, "节点「" + nodeLabel + "」的模型连接不存在或无权访问。");
    } catch (IllegalArgumentException foreign) {
      throw new ResponseStatusException(
          HttpStatus.NOT_FOUND, "节点「" + nodeLabel + "」的模型连接不存在或无权访问。");
    } catch (IllegalStateException disabled) {
      throw new ResponseStatusException(
          HttpStatus.UNPROCESSABLE_ENTITY, "节点「" + nodeLabel + "」的模型连接未启用。");
    }
  }

  private PrivateAgentVersionEntity privateVersion(Node node) {
    if (!"private".equalsIgnoreCase(node.agentKind())) return null;
    try {
      return privateAgents.version(
          scope(), new AgentDefinitionRef(node.definitionId(), node.definitionVersion()));
    } catch (org.springframework.dao.EmptyResultDataAccessException missing) {
      throw new ResponseStatusException(
          HttpStatus.NOT_FOUND, "节点「" + node.label() + "」的私有 Agent 不存在或无权访问。");
    }
  }

  private record DefaultBudget(Integer maxModelCalls, Integer maxToolCalls) {}

  private DefaultBudget parseDefaultBudget(String budgetJson, String nodeKey) {
    if (budgetJson == null || budgetJson.isBlank()) return new DefaultBudget(null, null);
    try {
      var root = json.readTree(budgetJson);
      Integer modelCalls = root.hasNonNull("maxModelCalls") ? root.get("maxModelCalls").asInt() : null;
      Integer toolCalls = root.hasNonNull("maxToolCalls") ? root.get("maxToolCalls").asInt() : null;
      return new DefaultBudget(modelCalls, toolCalls);
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      throw new ResponseStatusException(
          HttpStatus.UNPROCESSABLE_ENTITY, "私有 Agent 默认预算不是有效 JSON：" + nodeKey);
    }
  }

  /**
   * user 模式覆盖必须在启动前复核 BYOK 连接：缺失连接是参数问题（422），
   * 而「未启用或不属于当前用户」与其他跨用户资源隔离保持一致，统一 **404**，不泄露存在性。
   */


  /** 边方向：{@code from -> to} 表示 to 依赖 from。 */
  private Map<String, List<String>> dependencyMap(Draft snapshot) {
    var result = new LinkedHashMap<String, List<String>>();
    for (var edge : snapshot.edges())
      result.computeIfAbsent(edge.to(), key -> new ArrayList<>()).add(edge.from());
    return result;
  }

  private AgentDefinitionRef definitionRef(Node node) {
    String kind = node.agentKind().strip().toLowerCase(Locale.ROOT);
    if ("private".equals(kind)) {
      if (node.definitionVersion() == null)
        throw new ResponseStatusException(
            HttpStatus.UNPROCESSABLE_ENTITY, "私有 Agent 节点必须固定版本：" + node.key());
      return new AgentDefinitionRef(node.definitionId(), node.definitionVersion());
    }
    AgentRole role = AgentRole.valueOf(kind.toUpperCase(Locale.ROOT));
    return definitions.forLegacyRole(role);
  }

  private TaskDefinition task(
      LaunchRequest request,
      Draft snapshot,
      String workspaceId,
      boolean writeScope,
      List<String> effectiveFiles) {
    boolean legacyFallback = modelPolicies == null || modelPolicies.legacyFallbackAllowed();
    String requested = request.modelMode();
    if (requested == null || requested.isBlank()) {
      if (!legacyFallback)
        throw new dev.workbench.framework.api.CodedClientException(
            dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
            "启动蓝图为运行必须显式选择模型模式与已启用的自有模型连接（BYOK/Ollama）。");
    }
    ModelMode mode =
        ModelMode.fromCode(
            requested == null || requested.isBlank() ? "mock" : requested.strip());
    String goal =
        request.goal() == null || request.goal().isBlank()
            ? snapshot.description() == null ? snapshot.name() : snapshot.description()
            : request.goal().strip();
    String connectionId =
        request.modelConnectionId() == null || request.modelConnectionId().isBlank()
            ? null
            : request.modelConnectionId();
    if (mode == ModelMode.USER) {
      if (connectionId == null && !legacyFallback)
        throw new dev.workbench.framework.api.CodedClientException(
            dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
            "BYOK 蓝图运行必须显式提供 modelConnectionId。");
      if (connectionId != null) connections.requireEnabledOwned(connectionId);
    } else {
      connectionId = null;
      if (modelPolicies != null && mode == ModelMode.MOCK)
        modelPolicies.requireMockAllowed("蓝图启动");
      if (modelPolicies != null && mode == ModelMode.DEEPSEEK)
        modelPolicies.requireHostLegacyAllowed("蓝图启动");
      if (mode == ModelMode.DEEPSEEK) connections.requireLegacyKeyAccess();
    }
    List<String> fileScopes =
        effectiveFiles.isEmpty() ? List.of() : List.copyOf(effectiveFiles);
    return new TaskDefinition(
        UUID.randomUUID(),
        goal,
        Scenario.NORMAL,
        mode,
        workspaceId,
        fileScopes.isEmpty() ? null : fileScopes.getFirst(),
        writeScope,
        null,
        false,
        request.constraints(),
        request.acceptanceCriteria(),
        TaskEntryKind.CODE,
        fileScopes,
        Map.of(),
        Map.of(),
        connectionId,
        dev.workbench.framework.prompt.PromptResourceLoader.ZH_CN,
        Boolean.TRUE.equals(request.runtimeRagEnabled()));
  }

  /** 工作区归属校验：不属于当前账号一律 404，不泄露存在性。 */
  private String requireOwnedWorkspace(String workspaceId) {
    if (workspaceId == null || workspaceId.isBlank()) return null;
    boolean owned =
        workspaces.listOwned().stream().anyMatch(workspace -> workspace.id().equals(workspaceId));
    if (!owned) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "工作区不存在或无权访问。");
    return workspaceId;
  }

  private String requestDigest(String blueprintId, int version, LaunchRequest request) {
    Map<String, Object> canonical = new LinkedHashMap<>();
    canonical.put("blueprintId", blueprintId);
    canonical.put("version", version);
    canonical.put("workspaceId", request.workspaceId());
    canonical.put("goal", request.goal());
    canonical.put("modelMode", request.modelMode());
    canonical.put("modelConnectionId", request.modelConnectionId());
    canonical.put("constraints", request.constraints());
    canonical.put("acceptanceCriteria", request.acceptanceCriteria());
    // 升级前旧摘要没有该键：只有显式填写预算时才参与摘要，保证无预算请求仍命中历史幂等记录。
    if (request.maxCostMicros() != null)
      canonical.put("maxCostMicros", request.maxCostMicros());
    // 升级前旧摘要没有该键：只有显式 true 才参与摘要，null/false 必须保持历史摘要字节一致。
    if (Boolean.TRUE.equals(request.runtimeRagEnabled()))
      canonical.put("runtimeRagEnabled", true);
    return dev.workbench.framework.tool.CanonicalJson.digest(json, canonical);
  }

  private String taskId(String runId) {
    var snapshot = records.runSnapshot(runId);
    return snapshot == null || snapshot.taskId() == null ? null : snapshot.taskId().toString();
  }

  private String scope() {
    return scopes.current().ownerScopeKey();
  }

  static RunLimits defaultLimits() {
    return DEFAULT_LIMITS;
  }

  /** 供测试断言：暴露修订边的目标判定，避免测试重复实现角色规则。 */
  static boolean revisionTargetAllowed(String agentKind) {
    String kind = agentKind == null ? "" : agentKind.strip().toLowerCase(Locale.ROOT);
    return "coder".equals(kind) || "analyst".equals(kind);
  }

  static boolean isReviewer(RevisionEdge edge, Map<String, Node> nodes) {
    var reviewer = nodes.get(edge.reviewer());
    return reviewer != null
        && "reviewer".equals(
            reviewer.agentKind() == null
                ? ""
                : reviewer.agentKind().strip().toLowerCase(Locale.ROOT));
  }
}
