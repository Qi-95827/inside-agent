package dev.workbench.framework.workflow.plan;

import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.check.SystemCheckRef;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** 由受信代码注册的版本化模板；每个步骤要么执行一个 Agent，要么执行一个系统检查。 */
public record WorkflowTemplate(
    String id, int version, Scope scope, int maxAttempts, List<Step> steps) {
  public WorkflowTemplate(String id, int version, List<Step> steps) {
    this(id, version, Scope.TEXT_ONLY, steps);
  }

  public WorkflowTemplate(String id, int version, Scope scope, List<Step> steps) {
    this(id, version, scope, 2, steps);
  }

  public WorkflowTemplate {
    if (id == null || !id.matches("[a-z0-9-]{1,64}") || version < 1)
      throw new IllegalArgumentException("工作流模板标识或版本无效。");
    Objects.requireNonNull(scope);
    if (maxAttempts < 1 || maxAttempts > 2) throw new IllegalArgumentException("节点尝试上限无效。");
    steps = List.copyOf(steps);
    new WorkflowDefinition(
        steps.stream()
            .map(
                step ->
                    new WorkflowDefinition.Node(
                        step.key(), step.agent(), step.check(), step.dependencies()))
            .toList());
  }

  /** 应用到此次计划的用户限额，节点身份和模板权限保持由服务端决定。 */
  public WorkflowTemplate withNodeBudgets(Map<String, WorkflowNodeBudget> overrides) {
    if (overrides == null || overrides.isEmpty()) return this;
    for (var entry : overrides.entrySet()) {
      if (entry.getValue() == null
          || steps.stream().noneMatch(step -> step.key().equals(entry.getKey())))
        throw new IllegalArgumentException("节点预算必须对应所选模板的节点。");
    }
    return new WorkflowTemplate(
        id,
        version,
        scope,
        maxAttempts,
        steps.stream()
            .map(
                step ->
                    new Step(
                        step.key(),
                        step.label(),
                        step.phase(),
                        step.agent(),
                        step.dependencies(),
                        overrides.getOrDefault(step.key(), step.budget()),
                        step.kind(),
                        step.check()))
            .toList());
  }

  /** 服务端定义的动态模板授权边界。 */
  public enum Scope {
    TEXT_ONLY,
    WORKSPACE_READ_ONLY,
    WORKSPACE_WRITE_AUTHORIZED,
    /** 模拟 Bug 修复：要求 Bug 入口、显式写入授权和工作区文件集合。 */
    WORKSPACE_BUG_FIX;

    public boolean hasWorkspace() {
      return this != TEXT_ONLY;
    }

    public boolean allowsWrite() {
      return this == WORKSPACE_WRITE_AUTHORIZED || this == WORKSPACE_BUG_FIX;
    }

    /** Bug 修复模板必须绑定明确的模拟 Bug 及 Bug 入口。 */
    public boolean requiresBug() {
      return this == WORKSPACE_BUG_FIX;
    }

    /**
     * 模板允许的工具上限。
     *
     * <p>纯文本模板没有工作区，因此只允许不触达文件系统的能力声明（模拟检视、读取、搜索）：节点上没有工作区标识也没有
     * 授权文件集合，工具网关拿不到任何可访问路径，实际不可能读到文件。这与历史纯文本计划（ANALYST 内置定义同样声明 这三类能力）完全一致，收口包 G-2 之后由标准工作流承载同一行为。
     */
    public boolean permits(ToolKind tool) {
      // 按需翻书只回读本节点已绑定的技能手册；只读子分队只检索父节点已授权文件，二者都不扩大模板权限。
      if (tool == ToolKind.SKILL_MANUAL_READ || tool == ToolKind.SUBAGENT_READONLY_EXPLORE)
        return true;
      if (hasWorkspace())
        return tool == ToolKind.WORKSPACE_READ
            || tool == ToolKind.WORKSPACE_SEARCH
            || (allowsWrite() && tool == ToolKind.WORKSPACE_WRITE)
            // 受控 HTTP 工具不读写工作区，任何带工作区的模板都允许声明；角色准入另行收口。
            || tool == ToolKind.PRIVATE_HTTP;
      return tool == ToolKind.SIMULATED_INSPECTION
          || tool == ToolKind.WORKSPACE_READ
          || tool == ToolKind.WORKSPACE_SEARCH
          || tool == ToolKind.PRIVATE_HTTP;
    }

    /**
     * 计算该模板本次运行的授权摘要，并在越界时拒绝创建。
     *
     * <p>收口包 G-2 起，项目背景记忆不再是模板的排他项：记忆召回由 {@code WorkflowMemoryContext} 在节点装配阶段完成，
     * 同一份开关在动态工作流路径上同样生效，因此历史直跑轨下线后不再需要对模板拒绝记忆任务。
     */
    public String authorizationDigest(TaskDefinition task) {
      if (this == WORKSPACE_BUG_FIX) {
        if (task.entryKind() != TaskEntryKind.BUG || task.bugId() == null)
          throw new IllegalArgumentException("Bug 修复工作流需要从 Bug 入口绑定模拟 Bug。");
        if (!task.writeEnabled()) throw new IllegalArgumentException("Bug 修复工作流需要显式授权修改文件。");
        if (task.workspaceId() == null || task.fileScopes().isEmpty())
          throw new IllegalArgumentException("所选工作流需要工作区和授权文件。");
        var fields = new StringBuilder("bug-fix-v1|").append(task.bugId());
        fields.append('|').append(task.workspaceId());
        for (var path : task.fileScopes())
          fields.append('|').append(path.length()).append(':').append(path);
        return AgentAssemblySnapshot.sha256(fields.toString());
      }
      // 只有真正绑定了模拟 Bug 的任务必须走 Bug 修复模板；「Bug 入口但没有具体 Bug 绑定」属于纯文本观察任务，
      // 由通用/只读模板承载即可，不能因此拒绝创建请求。
      // 只读工作流可承载未授权修复的 Bug 观察：复现证据与只读定位均不触达写入能力；
      // 自动路由只会把这类任务交给 bug-analysis，写入型 bug-fix 仍独立要求 BUG 入口和显式写授权。
      if (task.bugId() != null && this != Scope.WORKSPACE_READ_ONLY)
        throw new IllegalArgumentException("所选动态模板不支持 Bug 任务。");
      if (task.writeEnabled() != allowsWrite())
        throw new IllegalArgumentException(allowsWrite() ? "所选工作流需要显式授权修改文件。" : "所选只读工作流不允许写入。");
      if (this == TEXT_ONLY) {
        if (task.workspaceId() != null) throw new IllegalArgumentException("纯文本模板不能关联工作区。");
        return null;
      }
      if (task.workspaceId() == null || task.fileScopes().isEmpty())
        throw new IllegalArgumentException("所选工作流需要工作区和授权文件。");
      var fields = new StringBuilder(task.workspaceId());
      for (var path : task.fileScopes())
        fields.append('|').append(path.length()).append(':').append(path);
      return AgentAssemblySnapshot.sha256(fields.toString());
    }
  }

  /**
   * 计划步骤。
   *
   * <p>Agent 步骤携带定义引用；系统检查步骤携带受信检查引用，二者不能同时存在。检查步骤不申请工具， 也不会创建 Agent 实例。
   */
  public record Step(
      String key,
      String label,
      String phase,
      AgentDefinitionRef agent,
      List<String> dependencies,
      WorkflowNodeBudget budget,
      PlanNodeKind kind,
      SystemCheckRef check) {
    public Step(
        String key,
        String label,
        String phase,
        AgentDefinitionRef agent,
        List<String> dependencies) {
      this(key, label, phase, agent, dependencies, null, PlanNodeKind.AGENT, null);
    }

    public Step(
        String key,
        String label,
        String phase,
        AgentDefinitionRef agent,
        List<String> dependencies,
        WorkflowNodeBudget budget) {
      this(key, label, phase, agent, dependencies, budget, PlanNodeKind.AGENT, null);
    }

    /** 构造不创建 Agent 实例的系统检查步骤。 */
    public static Step systemCheck(
        String key, String label, String phase, SystemCheckRef check, List<String> dependencies) {
      return new Step(
          key, label, phase, null, dependencies, null, PlanNodeKind.SYSTEM_CHECK, check);
    }

    public Step {
      if (label == null
          || label.isBlank()
          || label.length() > 120
          || phase == null
          || !phase.matches("[a-z0-9-]{1,64}")) throw new IllegalArgumentException("工作流步骤名称或阶段无效。");
      Objects.requireNonNull(kind, "工作流步骤类型不能为空");
      if ((kind == PlanNodeKind.AGENT) != (agent != null) || (agent != null) != (check == null))
        throw new IllegalArgumentException("工作流步骤必须且只能选择 Agent 定义或系统检查。");
      if (kind == PlanNodeKind.SYSTEM_CHECK && budget != null)
        throw new IllegalArgumentException("系统检查步骤不使用 Agent 节点预算。");
      dependencies = List.copyOf(dependencies);
    }
  }
}
