package dev.workbench.orchestration;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.bug.BugService;
import dev.workbench.domain.*;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import dev.workbench.planning.EntryPolicyService;
import dev.workbench.planning.EntryRouteService;
import dev.workbench.workspace.AuthorizedFileSet;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import dev.workbench.workspace.WorkspaceService;
import java.util.List;

/** 创建任务的校验、入口策略、任务/运行初始化与提交前派发编排。 */
final class RunCreationService {
  private final TaskCreationService taskCreations;
  private final WorkspaceService workspaces;
  private final BugService bugs;
  private final ObjectMapper json;
  private final EntryPolicyService entryPolicies;
  private final EntryRouteService entryRoutes;
  private final WorkspaceAuthorizationService workspaceAuthorization;
  private final WorkflowScheduler workflows;
  private final RunDispatchService dispatcher;
  private final dev.workbench.modelconnection.ModelConnectionService connections;
  private final dev.workbench.modelconnection.ModelPolicyService modelPolicies;

  RunCreationService(
      TaskCreationService taskCreations,
      WorkspaceService workspaces,
      BugService bugs,
      ObjectMapper json,
      EntryPolicyService entryPolicies,
      EntryRouteService entryRoutes,
      WorkspaceAuthorizationService workspaceAuthorization,
      WorkflowScheduler workflows,
      RunDispatchService dispatcher,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.modelconnection.ModelPolicyService modelPolicies) {
    this.taskCreations = taskCreations;
    this.workspaces = workspaces;
    this.bugs = bugs;
    this.json = json;
    this.entryPolicies = entryPolicies;
    this.entryRoutes = entryRoutes;
    this.workspaceAuthorization = workspaceAuthorization;
    this.workflows = workflows;
    this.dispatcher = dispatcher;
    this.connections = connections;
    this.modelPolicies = modelPolicies;
  }

  /** 创建一个个人示例任务并排队；不触发真实代码工具。 */
  String create(CreateTaskRequest request) {
    return create(request, null, false);
  }

  /** 内部启动绑定入口：允许教学启动在同一创建事务中原子绑定 {@code lesson_launch}。 */
  String create(
      CreateTaskRequest request,
      dev.workbench.store.LessonLaunchStore.LaunchBinding launchBinding) {
    return create(request, launchBinding, false);
  }

  /** 内部受信任入口：仅允许教学演示绑定或系统固定种子评测套件放行内置 MOCK 模型。 */
  String create(
      CreateTaskRequest request,
      dev.workbench.store.LessonLaunchStore.LaunchBinding launchBinding,
      boolean internalEvaluationSeed) {
    Draft draft = new Draft();
    draft.launchBinding = launchBinding;
    draft.internalEvaluationSeed = internalEvaluationSeed;
    readGoal(request, draft);
    resolveWorkspace(request, draft);
    readLimits(request, draft);
    readEntry(request, draft);
    buildEntities(request, draft);
    persist(draft);
    return draft.runId;
  }

  private void readGoal(CreateTaskRequest request, Draft draft) {
    draft.locale =
        dev.workbench.framework.prompt.PromptResourceLoader.normalizeLocale(
            request.locale() == null || request.locale().isBlank()
                ? org.springframework.context.i18n.LocaleContextHolder.getLocale().toLanguageTag()
                : request.locale());
    draft.goal = request.goal() == null ? "" : request.goal().trim();
    if (draft.goal.isEmpty() || draft.goal.length() > 500) {
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.goal"));
    }
    draft.scenario = Scenario.fromCode(request.scenario() == null ? "normal" : request.scenario());
    String connectionId =
        request.modelConnectionId() == null ? null : request.modelConnectionId().strip();
    String requested =
        request.modelMode() == null || request.modelMode().isBlank()
            ? null
            : request.modelMode().strip();
    if (connections == null) {
      // 兼容只构造队列边界的单元测试：没有 BYOK 服务时保持内置模式。
      draft.mode = ModelMode.fromCode(requested == null ? "mock" : requested);
      return;
    }
    // 生产默认关闭 MOCK 与宿主机旧密钥；只有测试兼容开关打开时才允许旧客户端「缺省回退」。
    boolean legacyFallback = modelPolicies == null || modelPolicies.legacyFallbackAllowed();
    if (requested == null) {
      // 生产严格模式下，客户端只带连接、不带模式仍然一律拒绝：绝不允许连接反向推断调用者的模型意图。
      if (!legacyFallback)
        throw new dev.workbench.framework.api.CodedClientException(
            dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
            "创建运行必须显式声明 modelMode 并选择已启用的自有模型连接（BYOK/Ollama）；" + "内置模拟模型在生产环境已关闭。");
      // 兼容旧客户端：仅在完全缺省模式时，优先使用默认自带 Key 连接，否则回到 mock。
      if (connectionId != null && !connectionId.isEmpty()) {
        draft.modelConnectionId = connections.requireEnabledOwned(connectionId);
        draft.mode = ModelMode.USER;
      } else {
        var fallback = connections.defaultConnectionId();
        if (fallback.isPresent()) {
          draft.modelConnectionId = fallback.get();
          draft.mode = ModelMode.USER;
        } else draft.mode = ModelMode.MOCK;
      }
    } else {
      ModelMode requestedMode = ModelMode.fromCode(requested);
      draft.mode = requestedMode;
      if (requestedMode == ModelMode.USER) {
        if (connectionId != null && !connectionId.isEmpty()) {
          String explicitOwner =
              draft.launchBinding == null ? null : draft.launchBinding.connectionOwnerId();
          draft.modelConnectionId =
              explicitOwner != null
                  ? connections.requireEnabledOwnedForUser(connectionId, explicitOwner)
                  : connections.requireEnabledOwned(connectionId);
        } else if (!legacyFallback) {
          throw new dev.workbench.framework.api.CodedClientException(
              dev.workbench.modelconnection.ModelPolicyService.MODEL_CONNECTION_REQUIRED,
              "使用自带 Key 运行必须显式提供 modelConnectionId（不再静默回退默认连接）。");
        } else {
          draft.modelConnectionId =
              connections
                  .defaultConnectionId()
                  .orElseThrow(
                      () -> new IllegalArgumentException("请先在「设置 → 模型与 API Key」配置并启用模型连接。"));
        }
      } else {
        // 显式 MOCK/DEEPSEEK 优先于任何连接：不得被 modelConnectionId 静默改写成 USER。
        boolean allowInternalMock =
            requestedMode == ModelMode.MOCK
                && ((draft.launchBinding != null && draft.launchBinding.builtinDemo())
                    || draft.internalEvaluationSeed);
        if (modelPolicies != null) {
          if (requestedMode == ModelMode.MOCK && !allowInternalMock)
            modelPolicies.requireMockAllowed("创建运行");
          if (requestedMode == ModelMode.DEEPSEEK) modelPolicies.requireHostLegacyAllowed("创建运行");
        }
      }
    }
    // 所有分支的统一收口：MOCK 与宿主机旧密钥必须在策略层显式放行（严格模式已在上面先行拒绝）。
    boolean allowInternalMock =
        draft.mode == ModelMode.MOCK
            && ((draft.launchBinding != null && draft.launchBinding.builtinDemo())
                || draft.internalEvaluationSeed);
    if (modelPolicies != null) {
      if (draft.mode == ModelMode.MOCK && !allowInternalMock)
        modelPolicies.requireMockAllowed("创建运行");
      if (draft.mode == ModelMode.DEEPSEEK) modelPolicies.requireHostLegacyAllowed("创建运行");
      if (draft.mode == ModelMode.USER)
        modelPolicies.requireUserConnection(draft.modelConnectionId, "创建运行");
    }
    // 使用宿主机全局 DeepSeek 密钥属于特权动作：多用户模式下普通用户必须走自己的连接。
    if (draft.mode == ModelMode.DEEPSEEK) connections.requireLegacyKeyAccess();
  }

  private void resolveWorkspace(CreateTaskRequest request, Draft draft) {
    draft.workspaceId =
        request.workspaceId() == null || request.workspaceId().isBlank()
            ? null
            : request.workspaceId();
    draft.fileScope =
        request.fileScope() == null || request.fileScope().isBlank()
            ? null
            : request.fileScope().replace('\\', '/');
    draft.hasFileList = request.fileScopes() != null && !request.fileScopes().isEmpty();
    if (draft.hasFileList && draft.fileScope != null)
      throw new IllegalArgumentException("请使用文件列表或单文件字段，不能同时指定。");
    draft.writeEnabled = Boolean.TRUE.equals(request.writeEnabled());
    draft.memoryEnabled = Boolean.TRUE.equals(request.memoryEnabled());
    draft.runtimeRagEnabled = Boolean.TRUE.equals(request.runtimeRagEnabled());
    draft.bugId = request.bugId() == null || request.bugId().isBlank() ? null : request.bugId();
    if (draft.bugId != null
        && (draft.workspaceId == null
            || bugs.list().stream().noneMatch(b -> b.id().equals(draft.bugId))))
      throw new IllegalArgumentException("模拟 Bug 必须关联有效工作区。");
    draft.directoryScopes =
        request.directoryScopes() == null ? List.of() : request.directoryScopes();
    draft.excludedPaths = request.excludedPaths() == null ? List.of() : request.excludedPaths();
    draft.maxCostMicros = request.maxCostMicros();
    // M1 解除历史禁令：BYOK 同样可以使用参考单价的费用硬预算（冻结/取价按连接键校验）。
    if (!draft.directoryScopes.isEmpty() && draft.workspaceId == null)
      throw new IllegalArgumentException("目录授权必须选择工作区。");
    if (!draft.excludedPaths.isEmpty() && draft.directoryScopes.isEmpty())
      throw new IllegalArgumentException("排除规则必须配合目录授权使用。");
    if (draft.workspaceId == null) {
      if (draft.fileScope != null || draft.hasFileList || draft.writeEnabled || draft.memoryEnabled)
        throw new IllegalArgumentException(
            dev.workbench.framework.i18n.LocalizedMessages.get(
                "validation.task.workspaceRequired"));
      return;
    }
    authorizeWorkspace(request, draft);
  }

  private void authorizeWorkspace(CreateTaskRequest request, Draft draft) {
    List<String> requested =
        draft.hasFileList
            ? request.fileScopes()
            : draft.fileScope == null ? List.<String>of() : List.of(draft.fileScope);
    if (workspaceAuthorization != null) {
      draft.workspaceScope =
          workspaceAuthorization.prepare(
              draft.workspaceId, requested, draft.directoryScopes, draft.excludedPaths);
      draft.fileScopes = draft.workspaceScope.effectiveFiles();
    } else {
      draft.fileScopes = new AuthorizedFileSet(requested).paths();
    }
    if (draft.fileScopes.isEmpty())
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.fileRequired"));
    try {
      if (json.writeValueAsString(draft.fileScopes).length() > 20_000)
        throw new IllegalArgumentException("授权文件路径总长度超过允许范围。");
    } catch (JsonProcessingException e) {
      throw new IllegalArgumentException("授权文件路径无法处理。", e);
    }
    for (String path : draft.fileScopes) workspaces.read(draft.workspaceId, path);
    draft.fileScope = draft.fileScopes.getFirst();
  }

  private void readLimits(CreateTaskRequest request, Draft draft) {
    draft.tokenLimit = request.maxReportedTokens();
    if (draft.tokenLimit != null && (draft.tokenLimit < 1 || draft.tokenLimit > 1_000_000))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.maxTokens"));
    draft.identicalLimit = request.maxIdenticalTools();
    if (draft.identicalLimit != null && (draft.identicalLimit < 1 || draft.identicalLimit > 20))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.identicalTools"));
    draft.agentRounds = request.maxAgentRounds();
    draft.agentTools = request.maxAgentTools();
    if (draft.agentRounds != null && (draft.agentRounds < 1 || draft.agentRounds > 20))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.agentRounds"));
    if (draft.agentTools != null && (draft.agentTools < 0 || draft.agentTools > 20))
      throw new IllegalArgumentException(
          dev.workbench.framework.i18n.LocalizedMessages.get("validation.task.agentTools"));
    draft.roleBudgets =
        request.roleBudgets() == null
            ? java.util.Map.<AgentRole, RoleBudget>of()
            : request.roleBudgets();
    if (draft.roleBudgets.entrySet().stream()
        .anyMatch(entry -> entry.getKey() == null || entry.getValue() == null))
      throw new IllegalArgumentException("角色限额不能包含空角色或空配置。");
    draft.roleBudgets = java.util.Map.copyOf(draft.roleBudgets);
    draft.toolBudgets =
        request.toolBudgets() == null
            ? java.util.Map.<ToolKind, Integer>of()
            : request.toolBudgets();
    if (draft.toolBudgets.entrySet().stream()
        .anyMatch(
            entry ->
                entry.getKey() == null
                    || entry.getValue() == null
                    || entry.getValue() < 0
                    || entry.getValue() > 20))
      throw new IllegalArgumentException("工具限额必须使用已知工具和 0 至 20 的整数。");
    draft.toolBudgets = java.util.Map.copyOf(draft.toolBudgets);
  }

  private void readEntry(CreateTaskRequest request, Draft draft) {
    draft.constraints = validatedItems(request.constraints(), "约束");
    draft.acceptance = validatedItems(request.acceptanceCriteria(), "验收条件");
    // 旧构造器/旧客户端以非空 bugId 表达「模拟 Bug 任务」而没有 entryKind 字段；进入标准工作流前必须保留这一语义，
    // 不能误落到 GENERAL 后又被标准路由硬送进写入模板。是否允许写入仍只由显式 writeEnabled 决定。
    draft.entryKind =
        request.entryKind() == null
            ? (draft.bugId == null ? TaskEntryKind.GENERAL : TaskEntryKind.BUG)
            : request.entryKind();
    draft.entryValidation =
        switch (draft.entryKind) {
          case REQUIREMENT, DESIGN, CODE, TEST ->
              entryPolicies.validate(
                  draft.entryKind,
                  draft.goal,
                  draft.workspaceId,
                  draft.writeEnabled,
                  draft.fileScopes,
                  draft.acceptance);
          default -> null;
        };
    draft.effectiveAcceptance =
        draft.entryValidation == null ? draft.acceptance : draft.entryValidation.acceptance();
    draft.routeDecision =
        entryRoutes == null
            ? null
            : entryRoutes.route(
                draft.entryKind,
                draft.workspaceId,
                draft.writeEnabled,
                draft.fileScopes,
                draft.directoryScopes,
                request.workflowTemplate());
    draft.selectedTemplate =
        request.workflowTemplate() != null
            ? request.workflowTemplate()
            : draft.routeDecision == null ? null : draft.routeDecision.templateId();
  }

  private void buildEntities(CreateTaskRequest request, Draft draft) {
    draft.taskId = dev.workbench.domain.WorkbenchIds.newId();
    draft.runId = dev.workbench.domain.WorkbenchIds.newId();
    draft.task =
        new TaskDefinition(
            java.util.UUID.fromString(draft.taskId),
            draft.goal,
            draft.scenario,
            draft.mode,
            draft.workspaceId,
            draft.fileScope,
            draft.writeEnabled,
            draft.bugId,
            draft.memoryEnabled,
            draft.constraints,
            draft.effectiveAcceptance,
            draft.entryKind,
            draft.fileScopes,
            draft.roleBudgets,
            draft.toolBudgets,
            draft.modelConnectionId,
            draft.locale,
            draft.runtimeRagEnabled);
    draft.limits =
        new RunLimits(
            request.maxRounds(),
            request.maxTools(),
            request.maxPerTool(),
            draft.tokenLimit,
            draft.identicalLimit,
            request.maxSeconds(),
            draft.agentRounds,
            draft.agentTools);
    draft.reviewPlan = Boolean.TRUE.equals(request.reviewPlan());
    WorkflowTemplate template =
        draft.selectedTemplate == null ? null : workflows.template(draft.selectedTemplate);
    // 既有接口契约保持向后兼容：未声明动态模板（显式或入口规则路由）时不接受执行前确认与节点预算。
    if (draft.reviewPlan && template == null) throw new IllegalArgumentException("只有动态模板支持执行前确认。");
    if (template == null && request.nodeBudgets() != null && !request.nodeBudgets().isEmpty())
      throw new IllegalArgumentException("只有动态模板支持节点预算。");
    if (template == null) {
      // 收口包 G-2：遗留直跑轨已下线，未声明模板的任务一律物化为标准内置工作流，绝不再落「无计划运行」。
      String standard =
          request.entryKind() == null
                  && draft.bugId != null
                  && !draft.bugId.isBlank()
                  && draft.writeEnabled
              ? StandardWorkflowRouting.BUG_FIX_LEGACY
              : StandardWorkflowRouting.templateFor(
                  draft.bugId, draft.workspaceId, draft.writeEnabled);
      template = workflows.template(standard);
    }
    if (template != null) {
      if (draft.task.bugId() != null
          && !draft.task.writeEnabled()
          && !StandardWorkflowRouting.BUG_ANALYSIS.equals(template.id()))
        throw new IllegalArgumentException("只读 Bug 任务必须使用 bug-analysis 工作流。");
      template.scope().authorizationDigest(draft.task);
      if (template.scope().requiresBug() && !bugs.supports(draft.task.bugId()))
        throw new IllegalArgumentException("所选模拟 Bug 不存在或当前不受支持。");
      template = template.withNodeBudgets(request.nodeBudgets());
    }
    draft.template = template;
    boolean english = dev.workbench.framework.prompt.PromptResourceLoader.isEnglish(draft.locale);
    draft.createdMessage =
        draft.mode == ModelMode.DEEPSEEK
            ? english
                ? "Task created: AgentScope uses DeepSeek Flash and may call simulated tools."
                : "任务已创建：AgentScope 使用 DeepSeek Flash，可调用模拟工具。"
            : draft.mode == ModelMode.USER
                ? english
                    ? "Task created: using your own model connection and API key."
                    : "任务已创建：使用你自带的模型连接与 API Key。"
                : english
                    ? "Task created: AgentScope uses the simulated model and simulated tools."
                    : "任务已创建：AgentScope 使用模拟模型和模拟工具。";
  }

  private void persist(Draft draft) {
    boolean english = dev.workbench.framework.prompt.PromptResourceLoader.isEnglish(draft.locale);
    String persistedMessage =
        draft.template == null
            ? draft.createdMessage
            : draft.reviewPlan
                ? english
                    ? "Workflow plan saved and awaiting user confirmation."
                    : "工作流计划已保存，等待用户确认。"
                : english ? "Workflow plan saved and awaiting execution." : "工作流计划已保存，等待执行。";
    boolean review = draft.template != null && draft.reviewPlan;
    java.util.UUID runUuid = java.util.UUID.fromString(draft.runId);
    if (draft.launchBinding == null) {
      taskCreations.persist(
          draft.task,
          runUuid,
          draft.limits,
          persistedMessage,
          draft.template,
          review,
          draft.entryValidation,
          draft.routeDecision,
          draft.workspaceScope,
          draft.maxCostMicros);
    } else {
      taskCreations.persist(
          draft.task,
          runUuid,
          draft.limits,
          persistedMessage,
          draft.template,
          review,
          draft.entryValidation,
          draft.routeDecision,
          draft.workspaceScope,
          draft.maxCostMicros,
          draft.launchBinding);
      dispatcher.trackLessonRun(draft.runId);
    }
    // 事务已提交；待确认计划仍等待用户批准，不触发派发。
    if (!draft.reviewPlan) dispatcher.dispatchAfterCommit(draft.runId);
  }

  private static List<String> validatedItems(List<String> values, String label) {
    if (values == null) return List.of();
    if (values.size() > 10) throw new IllegalArgumentException(label + "最多 10 条。");
    var result = new java.util.ArrayList<String>();
    for (String value : values) {
      if (value == null || value.isBlank() || value.strip().length() > 300)
        throw new IllegalArgumentException(label + "每条需为 1 至 300 字。");
      result.add(value.strip());
    }
    return List.copyOf(result);
  }

  /** 校验过程中的可变创建草稿，保持原有校验顺序与字段来源。 */
  private static final class Draft {
    String goal;
    String locale;
    Scenario scenario;
    ModelMode mode;
    String modelConnectionId;
    String workspaceId;
    String fileScope;
    boolean hasFileList;
    boolean writeEnabled;
    boolean memoryEnabled;
    boolean runtimeRagEnabled;
    String bugId;
    List<String> directoryScopes;
    List<String> excludedPaths;
    Long maxCostMicros;
    List<String> fileScopes = List.of();
    WorkspaceAuthorizationService.Prepared workspaceScope;
    Long tokenLimit;
    Integer identicalLimit;
    Integer agentRounds;
    Integer agentTools;
    java.util.Map<AgentRole, RoleBudget> roleBudgets;
    java.util.Map<ToolKind, Integer> toolBudgets;
    List<String> constraints;
    List<String> acceptance;
    TaskEntryKind entryKind;
    EntryPolicyService.Validation entryValidation;
    List<String> effectiveAcceptance;
    EntryRouteService.Decision routeDecision;
    String selectedTemplate;
    String taskId;
    String runId;
    TaskDefinition task;
    RunLimits limits;
    boolean reviewPlan;
    WorkflowTemplate template;
    String createdMessage;
    dev.workbench.store.LessonLaunchStore.LaunchBinding launchBinding;
    boolean internalEvaluationSeed;
  }
}
