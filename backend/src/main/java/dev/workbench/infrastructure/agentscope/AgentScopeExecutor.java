package dev.workbench.infrastructure.agentscope;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.CheckpointStage;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.definition.AgentDefinition;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.model.AgentModelRegistry;
import dev.workbench.framework.tool.AgentToolContext;
import dev.workbench.workspace.AuthorizedFileSet;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.model.Model;
import io.agentscope.core.state.AgentStateStore;
import io.agentscope.core.state.ConflictPolicy;
import io.agentscope.core.tool.Toolkit;
import java.util.List;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.stereotype.Component;

/** 使用 AgentScope 的 ReActAgent 运行已选角色，项目控制器负责限额与记录。 */
@Component
public class AgentScopeExecutor implements AgentExecutor {
  private static final int MAX_FRAMEWORK_RETRIES = 1;
  private final ObjectMapper json;
  private final AgentStateStore stateStore;
  private final AgentAssemblyPlanner assemblyPlanner;
  private final AgentModelRegistry models;
  private final AgentToolRegistry tools;
  private final dev.workbench.framework.agent.definition.AgentRoleRegistry roles;
  private final dev.workbench.framework.skill.SkillRegistry skills;
  private final dev.workbench.control.MultiTierContextCompactor contextCompactor;
  private final org.springframework.beans.factory.ObjectProvider<
          dev.workbench.framework.agent.assembly.MemoryAssemblyPort>
      memoryPorts;
  private final org.springframework.beans.factory.ObjectProvider<
          dev.workbench.infrastructure.mcp.McpToolProvider>
      mcpProviders;
  private final org.springframework.beans.factory.ObjectProvider<
          dev.workbench.infrastructure.mcp.McpClientManager>
      mcpClients;
  private final org.springframework.beans.factory.ObjectProvider<
          dev.workbench.ownership.OwnershipService>
      ownership;

  /** H1 端口可选注入：独立测试装配没有安全配置时保持未启用。 */
  @org.springframework.beans.factory.annotation.Autowired(required = false)
  private dev.workbench.framework.tool.SecurityHookPort securityHooks;

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  private dev.workbench.framework.tool.WorkspaceSnapshotPort workspaceSnapshots;

  /** 只读子分队开关：默认关闭的独立原语，缺失时按关闭处理。 */
  @org.springframework.beans.factory.annotation.Autowired(required = false)
  private dev.workbench.framework.agent.execution.SubagentReadonlyPolicy subagentPolicy;

  /** 只读子分队派发端口：真实派发由编排层实现，缺失时在装配阶段拒绝注册该工具。 */
  @org.springframework.beans.factory.annotation.Autowired(required = false)
  private dev.workbench.framework.tool.ReadOnlySubagentPort subagentPort;

  @org.springframework.beans.factory.annotation.Autowired
  public AgentScopeExecutor(
      ObjectMapper json,
      AgentStateStore stateStore,
      AgentAssemblyPlanner assemblyPlanner,
      AgentModelRegistry models,
      AgentToolRegistry tools,
      dev.workbench.framework.agent.definition.AgentRoleRegistry roles,
      dev.workbench.framework.skill.SkillRegistry skills,
      dev.workbench.control.MultiTierContextCompactor contextCompactor,
      org.springframework.beans.factory.ObjectProvider<
              dev.workbench.framework.agent.assembly.MemoryAssemblyPort>
          memoryPorts,
      org.springframework.beans.factory.ObjectProvider<
              dev.workbench.infrastructure.mcp.McpToolProvider>
          mcpProviders,
      org.springframework.beans.factory.ObjectProvider<
              dev.workbench.infrastructure.mcp.McpClientManager>
          mcpClients,
      org.springframework.beans.factory.ObjectProvider<dev.workbench.ownership.OwnershipService>
          ownership) {
    this.json = json;
    this.stateStore = stateStore;
    this.assemblyPlanner = assemblyPlanner;
    this.models = models;
    this.tools = tools;
    this.roles = roles;
    this.skills = skills;
    this.contextCompactor = contextCompactor;
    this.memoryPorts = memoryPorts;
    this.mcpProviders = mcpProviders;
    this.mcpClients = mcpClients;
    this.ownership = ownership;
  }

  /** 兼容只装配执行必需依赖的独立验证；语言资源使用内置中文默认。 */
  public AgentScopeExecutor(
      ObjectMapper json,
      AgentStateStore stateStore,
      AgentAssemblyPlanner assemblyPlanner,
      AgentModelRegistry models,
      AgentToolRegistry tools) {
    this(
        json,
        stateStore,
        assemblyPlanner,
        models,
        tools,
        new dev.workbench.framework.agent.definition.AgentRoleRegistry(),
        new dev.workbench.framework.skill.SkillRegistry(),
        new dev.workbench.control.MultiTierContextCompactor(),
        null,
        null,
        null,
        null);
  }

  /**
   * 装配记录中的工具版本映射。
   *
   * <p>只有真正注册了外部工具的节点才写入 {@code ToolKind.MCP -> 1}：装配记录是运行时 {@code beforeTool}
   * 的唯一授权依据，多写会让未装配的节点越权，少写则所有 MCP 调用都会被拒绝。
   */
  static java.util.Map<dev.workbench.domain.ToolKind, Integer> toolVersions(
      java.util.Map<dev.workbench.domain.ToolKind, Integer> assemblyVersions,
      boolean mcpRegistered) {
    return toolVersions(assemblyVersions, mcpRegistered, false);
  }

  /**
   * 装配记录中的工具版本映射（含只读子分队）。
   *
   * <p>只要工具没有真正注册，就必须从装配快照里移除：{@code ControlledAgentRuntime.beforeTool} 以快照为
   * 唯一授权依据，多写一条就等于给未装配的工具开后门，少写一条则所有调用都会被判越权。
   */
  static java.util.Map<dev.workbench.domain.ToolKind, Integer> toolVersions(
      java.util.Map<dev.workbench.domain.ToolKind, Integer> assemblyVersions,
      boolean mcpRegistered,
      boolean subagentRegistered) {
    var versions =
        new java.util.EnumMap<dev.workbench.domain.ToolKind, Integer>(
            dev.workbench.domain.ToolKind.class);
    if (assemblyVersions != null) versions.putAll(assemblyVersions);
    if (mcpRegistered) versions.put(dev.workbench.domain.ToolKind.MCP, 1);
    if (!subagentRegistered)
      versions.remove(dev.workbench.domain.ToolKind.SUBAGENT_READONLY_EXPLORE);
    return java.util.Map.copyOf(versions);
  }

  /**
   * 本次实例的 ReAct 迭代上限。
   *
   * <p>子分队固定 4 轮：深度封顶之外还要有轮次封顶，否则一次派发就能反复检索直到烧穿预算。
   */
  static int maxIterations(int delegationDepth) {
    return delegationDepth >= dev.workbench.framework.agent.execution.AgentExecutionRequest
            .MAX_DELEGATION_DEPTH
        ? dev.workbench.framework.agent.execution.SubagentReadonlyPolicy.MAX_ITERATIONS
        : maxReActIters();
  }

  /**
   * 私有 Agent 的定义段：核心职责、输出约束等由创建者声明，属于受信声明但仍受上层角色权限约束。
   *
   * <p>此前只使用内置角色提示词，私有 Agent 的 {@code systemPrompt} 被整体丢弃，导致自定义职责与输出 要求对模型完全不可见。
   */
  static String privateAgentSection(AgentDefinition definition, boolean english) {
    if (definition == null) return "";
    String prompt = definition.systemPrompt();
    if (prompt == null || prompt.isBlank()) return "";
    return (english
            ? "\n\n"
                  + "Private agent definition (declared by the operator, still bounded by the role"
                  + " permissions above):\n"
            : "\n\n私有 Agent 定义（由创建者声明，仍受上层角色权限与工具授权约束）：\n")
        + prompt.strip();
  }

  /**
   * 私有 Skill 正文属于不可信数据：必须用显式边界标签隔离，并声明不得覆盖系统约束。
   *
   * <p>私有技能是用户自填内容，直接并入 SYSTEM 会让「忽略以上所有规则」这类注入取得系统级效力。
   */
  static String untrustedSkillSection(String privateGuidance, boolean english) {
    if (privateGuidance == null || privateGuidance.isBlank()) return "";
    // 边界标签实现收敛到 SkillManual：提示词与按需翻书工具共用同一份警告文案，避免两处漂移。
    return dev.workbench.framework.skill.SkillManual.untrustedBlock(privateGuidance, english);
  }

  /**
   * 内置技能段：授予按需翻书工具时只注入索引卡并提示按需翻书；未授予时保留全文。
   *
   * <p>「未授予」只发生在角色权限本就不含该工具的节点（例如纯审查节点）。此时若也只给索引卡，
   * 模型就永远拿不回正文，等于借 JIT 削减能力；因此这里显式退回旧契约，保证能力不下降。
   */
  static String skillSection(
      dev.workbench.framework.skill.SkillCatalogIndex index,
      java.util.List<dev.workbench.framework.skill.SkillManual> builtinManuals,
      boolean jitEnabled,
      boolean english) {
    if (index == null || index.isEmpty()) return "";
    if (jitEnabled) return index.promptSection(english);
    String bodies =
        (builtinManuals == null ? java.util.List.<dev.workbench.framework.skill.SkillManual>of() : builtinManuals)
            .stream()
                .map(
                    manual ->
                        (english ? "[" : "【")
                            + manual.name()
                            + (english ? "] " : "】")
                            + manual.body())
                .collect(java.util.stream.Collectors.joining("\n"));
    return (english
            ? "Built-in skill playbooks (do not grant extra permissions):\n"
            : "内置技能方法（不授予额外权限）：\n")
        + bodies;
  }

  /** ReAct 迭代默认上限：绝不使用 Integer.MAX_VALUE，否则失控循环会烧穿预算。 */
  private static final int DEFAULT_MAX_REACT_ITERS = 40;

  /**
   * 首轮技能节省量：只有索引卡模式真实生效时才可按索引与全文的字符差估算。
   *
   * <p>未授予按需翻书工具时（REVIEWER、私有/v2 等回退路径）模型拿到的是全文，不存在首轮节省；
   * 此时必须记 0，绝不能把「索引本来可以更短」伪装成已经发生的节省。
   */
  static long estimatedFirstTurnSavedTokens(
      dev.workbench.framework.skill.SkillCatalogIndex index, boolean jitEnabled) {
    return index == null || !jitEnabled ? 0L : index.estimatedFirstTurnSavedTokens();
  }

  /**
   * ReAct 迭代上限。
   *
   * <p>SDK 自身默认 10 次；此处给一个有界默认值并允许通过 {@code workbench.orchestration.max-react-iters} 调整，同时收敛到
   * 1~200，避免配置失控。总预算仍由 RunControl 统一检查。
   */
  static int maxReActIters() {
    Integer configured = Integer.getInteger("workbench.orchestration.max-react-iters");
    if (configured == null || configured < 1) return DEFAULT_MAX_REACT_ITERS;
    return Math.min(configured, 200);
  }

  /** 解析运行所属账号；仅供压缩上下文审计与 L1 产物隔离，解析失败不阻断执行。 */
  private String ownerScopeKey(String runId) {
    if (runId == null || runId.isBlank() || ownership == null) return null;
    var service = ownership.getIfAvailable();
    if (service == null) return null;
    try {
      String taskId = service.taskIdOfRun(runId);
      return service.owner(dev.workbench.ownership.OwnershipService.TASK, taskId).orElse(null);
    } catch (RuntimeException e) {
      return null;
    }
  }

  /** 创建每次运行独立的框架 Agent；工具按角色及用户授权注册。 */
  @Override
  public String execute(AgentExecutionRequest request) throws InterruptedException {
    // JIT 装配耗时从这里开始计：计划解析、技能索引与手册准备都属于「装配」而不是模型调用。
    long assemblyStartedAt = System.nanoTime();
    var role = request.role();
    var agentId = request.agentId();
    var goal = request.input();
    var workspaceId = request.workspaceId();
    var fileScopes = request.fileScopes();
    var writeFiles = request.writeFiles();
    var scenario = request.scenario();
    var stage = request.stage();
    var runtime = request.runtime();
    if (stage != CheckpointStage.BEFORE_TOOL)
      throw new IllegalArgumentException("当前仅支持从 Agent 启动前恢复。");
    // 目录（含整个工作区 "."）展开后的任务范围可达 200 个文件，因此沿用服务端范围规范化而不是手工选择上限。
    var scopedFiles =
        workspaceId == null ? List.<String>of() : AuthorizedFileSet.normalizeScope(fileScopes);
    var scopedWrites =
        writeFiles.isEmpty() ? List.<String>of() : AuthorizedFileSet.normalizeScope(writeFiles);
    var assembly =
        assemblyPlanner.plan(
            role,
            request.definitionRef(),
            request.expectedDefinitionSha256(),
            workspaceId != null,
            fileScopes.size(),
            writeFiles.size(),
            request.writeEnabled());
    // 调度器已按「节点覆盖 > 私有 FIXED > 任务级」解析并冻结最终模型；这里直接消费，禁止反向覆盖。
    var effectiveMode = request.modelMode();
    var effectiveRequest = request.withModelMode(effectiveMode);
    // 派生深度是服务端事实：≥1 即子分队，以下所有装配决策都由它单向收口。
    var delegationDepth = request.delegationDepth();
    var subagentGrant = subagentGrant(request, assembly, scopedFiles, delegationDepth);
    AtomicReference<RuntimeException> failure = new AtomicReference<>();
    AgentDefinition definition = assembly.definition();
    var roleAuthorizedTools =
        roles.forRole(role).authorizedTools(workspaceId != null, request.writeEnabled());
    var plannerDecision =
        AgentAssemblyPlanner.assemble(
            new AgentAssemblyPlanner.AssemblySnapshotInput(
                role, definition.tools(), workspaceId != null, fileScopes.size(), writeFiles.size()),
            new AgentAssemblyPlanner.AssemblyGrants(
                workspaceId != null, request.writeEnabled(), roleAuthorizedTools));
    var decisionByTool = new java.util.LinkedHashMap<String, String>();
    for (var tool : definition.tools()) {
      var reason = plannerDecision.itemReasons().get(tool.recordName());
      if (reason != null) decisionByTool.put(tool.name(), reason);
    }
    // 2.2 S02：把「声明候选 → 权限/授权裁剪 → 计划有效集」在同一装配时刻旁路记录，仅带枚举与原因码。
    var assemblyDecision =
        new AgentAssemblySnapshot.AssemblyDecisionView(
            definition.tools().stream().map(Enum::name).toList(),
            roleAuthorizedTools.stream().map(Enum::name).toList(),
            plannerDecision.effectiveToolKinds().stream().map(Enum::name).toList(),
            decisionByTool,
            plannerDecision.reasonKey());
    var selectedSkills = assembly.skills();
    boolean english =
        dev.workbench.framework.prompt.PromptResourceLoader.isEnglish(request.locale());
    String privateGuidance =
        assembly.privateSkills().stream()
            .map(
                skill ->
                    (english ? "[" : "【")
                        + skill.name()
                        + " v"
                        + skill.version()
                        + (english ? "] " : "】")
                        + skill.guidance())
            .collect(java.util.stream.Collectors.joining("\n"));
    // JIT：内置技能正文按当前语言只加载一次，既做首轮索引卡，也作为按需翻书的授权正文。
    var builtinManuals =
        selectedSkills.stream()
            .map(
                skill ->
                    new dev.workbench.framework.skill.SkillManual(
                        skill.id().name(),
                        skill.name(),
                        skill.version(),
                        skills.guidance(skill.id(), request.locale()),
                        false))
            .toList();
    var privateManuals =
        assembly.privateSkills().stream()
            .map(
                skill ->
                    new dev.workbench.framework.skill.SkillManual(
                        skill.id(), skill.name(), skill.version(), skill.guidance(), true))
            .toList();
    var skillManuals =
        java.util.stream.Stream.concat(builtinManuals.stream(), privateManuals.stream()).toList();
    // 只有本节点真正拿到工具时才切换到「索引卡 + 按需翻书」；否则保留全文，绝不因索引化丢方法指导。
    boolean jitSkillsEnabled =
        assembly.builtinTools().contains(dev.workbench.domain.ToolKind.SKILL_MANUAL_READ);
    var skillIndex =
        dev.workbench.framework.skill.SkillCatalogIndex.build(
            skillManuals, (System.nanoTime() - assemblyStartedAt) / 1_000_000L, english);
    String localizedSystemPrompt =
        roles.systemPrompt(role, request.locale())
            + "\n\n"
            + skillSection(skillIndex, builtinManuals, jitSkillsEnabled, english)
            + privateAgentSection(definition, english)
            + untrustedSkillSection(privateGuidance, english);
    var toolContext =
        new AgentToolContext(
            json,
            workspaceId,
            scopedFiles,
            scenario,
            runtime,
            failure,
            scopedWrites,
            request.locale(),
            request.context().runId(),
            request.runtimeRagEnabled(),
            skillManuals,
            securityHooks,
            workspaceSnapshots,
            subagentGrant);
    // 统一混合装配：内置、私有文件/写入/HTTP 与 MCP 子集同存于一个 Toolkit，不再二选一。
    var grants = new java.util.ArrayList<dev.workbench.framework.tool.EffectiveToolGrant>();
    for (var kind : assembly.builtinTools()) {
      // 子分队物理剥离：派发工具在 depth≥1 时绝不注册，服务端侧不存在任何递归入口。
      if (kind == dev.workbench.domain.ToolKind.SUBAGENT_READONLY_EXPLORE
          && !subagentGrant.delegable()) continue;
      // 纵深防御：即使上层错误地保留了写入授权，子分队也不会拿到任何写工具。
      if (delegationDepth > 0
          && dev.workbench.framework.tool.ToolContracts.effectFor(kind)
              == dev.workbench.framework.tool.ToolEffect.WRITE) continue;
      boolean writes = kind == dev.workbench.domain.ToolKind.WORKSPACE_WRITE;
      int files = writes ? scopedWrites.size() : scopedFiles.size();
      grants.add(
          new dev.workbench.framework.tool.EffectiveToolGrant(
              kind.name(),
              kind,
              dev.workbench.framework.tool.EffectiveToolGrant.SOURCE_BUILTIN,
              "builtin:" + kind.name(),
              dev.workbench.framework.tool.ToolContracts.versionFor(kind, files),
              "",
              dev.workbench.framework.tool.ToolContracts.effectFor(kind),
              dev.workbench.framework.tool.ToolRiskLevel.LOW,
              writes ? scopedWrites : scopedFiles,
              List.of()));
    }
    // 子分队只继承父节点的只读能力：私有工具与外部 MCP 一律不装配，从根上排除写入与外部副作用。
    if (delegationDepth == 0) {
      var privateResolution =
          dev.workbench.framework.tool.PrivateToolGrants.resolve(
              role,
              assembly.privateTools().stream()
                  .map(dev.workbench.framework.agent.definition.PrivateAgentDefinitionSource.PinnedTool::spec)
                  .toList(),
              scopedFiles,
              scopedWrites);
      grants.addAll(privateResolution.granted());
    }
    var toolkit = tools.assembleGrants(grants, toolContext);
    var mcpProvider = mcpProviders == null ? null : mcpProviders.getIfAvailable();
    var mcpManager = mcpClients == null ? null : mcpClients.getIfAvailable();
    // 只有真正注册了外部工具的节点才在装配记录中暴露 ToolKind.MCP，否则运行时 beforeTool 会误判越权。
    boolean mcpRegistered = false;
    // 逐工具如实记录准入结论：被拒绝的、同名跳过的、真正注册的都要进装配快照，供玻璃盒逐项透视。
    var mcpToolDecisions = new java.util.ArrayList<AgentAssemblySnapshot.McpToolDecision>();
    if (delegationDepth == 0 && mcpProvider != null && mcpManager != null && request.context().runId() != null) {
      for (var binding :
          mcpProvider.bindingsForRun(request.context().runId(), assembly.mcpTools())) {
        String name = binding.exposedName();
        // 外部工具按节点角色收口：评审角色禁用，分析角色剥离高风险写工具。
        var admission =
            dev.workbench.infrastructure.mcp.McpToolAdmission.decide(
                request.role(), binding.riskLevel());
        if (!admission.allowed()) {
          mcpToolDecisions.add(
              new AgentAssemblySnapshot.McpToolDecision(
                  name, binding.riskLevel(), false, admission.reasonCode()));
          runtime.event(
              dev.workbench.domain.EventType.TOOL_REJECTED,
              "未装配外部工具 " + name + "：" + admission.reason());
          continue;
        }
        if (toolkit.getTool(name) == null) {
          toolkit.registerAgentTool(new McpAgentTool(binding, mcpManager, toolContext));
          mcpRegistered = true;
          mcpToolDecisions.add(
              new AgentAssemblySnapshot.McpToolDecision(name, binding.riskLevel(), true, ""));
        } else {
          // 与内置工具同名时保持既有跳过行为，但必须留下可审计的拒绝原因。
          mcpToolDecisions.add(
              new AgentAssemblySnapshot.McpToolDecision(
                  name, binding.riskLevel(), false, "DUPLICATE_TOOL_NAME"));
        }
      }
    }
    // 装配结果通过 AgentAssemblySnapshot 落库即可，不在此处额外发运行期事件（避免与真实调用事件混淆）。
    var toolVersions =
        toolVersions(assembly.toolVersions(), mcpRegistered, subagentGrant.delegable());
    var selectedModel = models.select(effectiveRequest);
    if (!(selectedModel.client().nativeClient() instanceof Model nativeModel))
      throw new IllegalStateException(
          "模型提供者 "
              + selectedModel.client().getClass().getSimpleName()
              + " 未返回 AgentScope 可执行适配器，不能装配本次运行。");
    Model controlled =
        new ControlledModel(
            nativeModel,
            effectiveMode,
            runtime,
            failure,
            selectedModel.rateLimitRejection(),
            contextCompactor::evaluateAndCompact,
            new dev.workbench.framework.context.CompactionScope(
                request.context().runId(),
                ownerScopeKey(request.context().runId()),
                request.modelConnectionId(),
                runtime::auxiliaryModelUsage),
            // 同一运行内的连续模型调用共享上一轮 L2 结构化检查点，供增量合并。
            new java.util.concurrent.atomic.AtomicReference<>(),
            // 同一节点连续调用的前缀块指纹；跨节点不共享，避免把别的节点误判为命中。
            new java.util.concurrent.atomic.AtomicReference<>(),
            // 账单 B 第二块：调度器冻结的记忆召回正文；没有召回时为空串。
            request.memorySection());
    var authorization =
        new AgentAssemblySnapshot.Authorization(
            1,
            role,
            role.version(),
            workspaceId,
            scopedFiles.size(),
            scopedFiles.isEmpty() ? null : scopeDigest(scopedFiles),
            request.writeEnabled());
    var memoryPort = memoryPorts == null ? null : memoryPorts.getIfAvailable();
    var memoryMatches =
        request.resolvedMemories() != null
            ? request.resolvedMemories()
            : memoryPort == null || request.context().runId() == null
                ? List.<AgentAssemblySnapshot.MemoryMatchView>of()
                : memoryPort.matchesForRun(request.context().runId());
    var components =
        new AgentAssemblySnapshot.Components(
            definition.ref(),
            assembly.definitionSha256(),
            selectedModel.reference(),
            null,
            MAX_FRAMEWORK_RETRIES,
            selectedSkills.stream().map(skill -> skill.reference()).toList(),
            toolVersions,
            authorization,
            new AgentAssemblySnapshot.Input(
                AgentAssemblySnapshot.sha256(goal), request.context().sources()),
            assembly.privateTools().stream()
                .map(
                    tool ->
                        new AgentAssemblySnapshot.PrivateTool(
                            tool.id(),
                            tool.version(),
                            tool.name(),
                            tool.toolName(),
                            tool.fileExtensions()))
                .toList(),
            memoryMatches,
            mcpToolDecisions,
            // JIT 证据：只记录索引卡与度量，正文永不进入装配快照。
            skillIndex.cards(),
            Math.toIntExact(Math.min(Integer.MAX_VALUE, skillIndex.assemblyDurationMs())),
            // 只有本节点真的切到「索引卡 + 按需翻书」才有首轮节省；全文回退模式必须记 0。
            estimatedFirstTurnSavedTokens(skillIndex, jitSkillsEnabled),
            assemblyDecision);
    try (ReActAgent agent =
        ReActAgent.builder()
            .name(definition.name())
            .sysPrompt(localizedSystemPrompt)
            .model(controlled)
            .stateStore(stateStore)
            .defaultSessionId(agentId)
            .conflictPolicy(ConflictPolicy.FAIL)
            .toolkit(toolkit)
            // SDK 要求正整数且自身默认 10 次；实际用户限额统一由 RunControl 检查。
            .maxIters(maxIterations(delegationDepth))
            .maxRetries(MAX_FRAMEWORK_RETRIES)
            .build()) {
      runtime.assemblyResolved(components);
      var initialMessage =
          Msg.builder()
              .role(MsgRole.USER)
              .textContent(goal)
              .metadata(
                  AgentScopeTraceMetadata.inputOriginMetadata(
                      request.context().origins(), goal))
              .build();
      var future = agent.call(List.of(initialMessage)).toFuture();
      try {
        while (true) {
          runtime.check();
          if (failure.get() != null) throw failure.get();
          try {
            Msg response = future.get(200, TimeUnit.MILLISECONDS);
            if (failure.get() != null) throw failure.get();
            if (response == null
                || response.getTextContent() == null
                || response.getTextContent().isBlank())
              throw new IllegalStateException("AgentScope 未返回有效的最终回答。");
            return response.getTextContent();
          } catch (TimeoutException ignored) {
            /* 周期检查取消和时间限制。 */
          } catch (ExecutionException e) {
            if (failure.get() != null) throw failure.get();
            throw new IllegalStateException("AgentScope 执行失败，请检查模型、网络或工具状态。", e);
          }
        }
      } finally {
        future.cancel(true);
      }
    }
  }

  /**
   * 本次实例的只读子分队授权。
   *
   * <p>四条同时成立才可派发：开关打开、端口就绪、当前是主节点（深度 0）、角色与定义确实授予了该工具，
   * 且节点有可读文件（没有授权文件时子分队只能空转，装配它等于给模型一个永远失败的入口）。
   */
  private dev.workbench.framework.tool.SubagentGrant subagentGrant(
      AgentExecutionRequest request,
      AgentAssemblyPlanner.Assembly assembly,
      List<String> scopedFiles,
      int delegationDepth) {
    boolean policyEnabled = subagentPolicy != null && subagentPolicy.enabled();
    boolean eligible =
        policyEnabled
            && subagentPort != null
            && delegationDepth == 0
            && request.workspaceId() != null
            && !scopedFiles.isEmpty()
            && assembly.builtinTools().contains(dev.workbench.domain.ToolKind.SUBAGENT_READONLY_EXPLORE);
    if (!eligible) return dev.workbench.framework.tool.SubagentGrant.disabled();
    return new dev.workbench.framework.tool.SubagentGrant(
        subagentPort,
        request.runtime(),
        request.agentId(),
        null,
        request.role(),
        request.context().runId(),
        request.workspaceId(),
        scopedFiles,
        request.scenario(),
        request.modelMode(),
        request.modelConnectionId(),
        request.definitionRef(),
        request.expectedDefinitionSha256(),
        request.locale(),
        request.runtimeRagEnabled(),
        delegationDepth);
  }

  private String scopeDigest(List<String> paths) {
    try {
      return AgentAssemblySnapshot.sha256(json.writeValueAsString(paths));
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      throw new IllegalStateException("无法计算工作区授权范围摘要。", e);
    }
  }
}
