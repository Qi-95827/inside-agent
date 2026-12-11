package dev.workbench.framework.tool;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.Scenario;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.skill.SkillManual;
import java.util.List;
import java.util.Objects;
import java.util.concurrent.atomic.AtomicReference;

/** 单次 Agent 调用内的可信工具依赖，授权集合不可由模型改变。 */
public record AgentToolContext(
    ObjectMapper json,
    String workspaceId,
    List<String> authorizedPaths,
    Scenario scenario,
    AgentRuntime runtime,
    AtomicReference<RuntimeException> failure,
    List<String> writePaths,
    String locale,
    String runId,
    boolean runtimeRagEnabled,
    List<SkillManual> skillManuals,
    SecurityHookPort securityHooks,
    WorkspaceSnapshotPort workspaceSnapshots,
    SubagentGrant subagent) {

  /** 兼容未携带只读子分队授权的旧装配：端口缺失，派发工具在装配阶段即被拒绝。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths,
      String locale,
      String runId,
      boolean runtimeRagEnabled,
      List<SkillManual> skillManuals,
      SecurityHookPort securityHooks,
      WorkspaceSnapshotPort workspaceSnapshots) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        writePaths,
        locale,
        runId,
        runtimeRagEnabled,
        skillManuals,
        securityHooks,
        workspaceSnapshots,
        SubagentGrant.disabled());
  }

  /** 兼容未携带 H1 端口的旧装配；H1 槽位保持未启用。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths,
      String locale,
      String runId,
      boolean runtimeRagEnabled,
      List<SkillManual> skillManuals) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        writePaths,
        locale,
        runId,
        runtimeRagEnabled,
        skillManuals,
        null,
        null);
  }
  /** 兼容未携带 JIT 技能手册的旧装配：手册集为空，按需翻书工具无法装配。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths,
      String locale,
      String runId,
      boolean runtimeRagEnabled) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        writePaths,
        locale,
        runId,
        runtimeRagEnabled,
        List.of());
  }

  /** 兼容未携带运行期 RAG 授权的旧装配：默认关闭。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths,
      String locale,
      String runId) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        writePaths,
        locale,
        runId,
        false,
        List.of());
  }

  /** 旧调用没有运行标识；需要运行归属的工具会拒绝装配。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths,
      String locale) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        writePaths,
        locale,
        null,
        false,
        List.of());
  }

  /** 旧调用没有任务语言；工具描述回退中文。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      List<String> writePaths) {
    this(json, workspaceId, authorizedPaths, scenario, runtime, failure, writePaths, null, null);
  }

  /** 旧调用没有节点级写范围时，写工具沿用整个授权文件集合。 */
  public AgentToolContext(
      ObjectMapper json,
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure) {
    this(
        json,
        workspaceId,
        authorizedPaths,
        scenario,
        runtime,
        failure,
        authorizedPaths,
        null,
        null);
  }

  public AgentToolContext {
    Objects.requireNonNull(json, "工具 JSON 处理器不能为空");
    Objects.requireNonNull(scenario, "运行场景不能为空");
    Objects.requireNonNull(runtime, "运行控制不能为空");
    Objects.requireNonNull(failure, "工具失败状态不能为空");
    if (authorizedPaths == null
        || (workspaceId == null && !authorizedPaths.isEmpty())
        || (workspaceId != null && authorizedPaths.isEmpty())) {
      throw new IllegalArgumentException("工具上下文的工作区授权范围无效。");
    }
    authorizedPaths = List.copyOf(authorizedPaths);
    writePaths = writePaths == null ? List.of() : List.copyOf(writePaths);
    if (!authorizedPaths.containsAll(writePaths))
      throw new IllegalArgumentException("工具写入范围必须属于读取范围。");
    skillManuals =
        skillManuals == null
            ? List.of()
            : List.copyOf(skillManuals.stream().filter(Objects::nonNull).toList());
    subagent = subagent == null ? SubagentGrant.disabled() : subagent;
    locale =
        locale == null || locale.isBlank()
            ? "zh-CN"
            : locale.strip().toLowerCase(java.util.Locale.ROOT).startsWith("en")
                ? "en-US"
                : "zh-CN";
    runId = runId == null || runId.isBlank() ? null : runId.strip();
  }

  /** 按标识查本次节点授权的手册；未授权的标识一律不可见。 */
  public java.util.Optional<SkillManual> skillManual(String skillId) {
    if (skillId == null) return java.util.Optional.empty();
    return skillManuals.stream().filter(manual -> manual.matches(skillId)).findFirst();
  }
}
