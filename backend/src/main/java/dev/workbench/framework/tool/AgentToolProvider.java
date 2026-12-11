package dev.workbench.framework.tool;

import dev.workbench.domain.Scenario;
import dev.workbench.domain.ToolKind;
import java.util.List;

/** 受信工具提供者只声明业务动作，SDK 注册由项目生成的网关包装器负责。 */
public interface AgentToolProvider {
  ToolKind kind();

  /** 契约版本由服务端依据任务范围确定，不能由模型选择。 */
  int contractVersion(int authorizedFileCount);

  /** 根据任务既有授权构造声明。实际动作在注册后的网关调用中执行。 */
  ToolSpecification<?> create(Scope scope);

  record Scope(
      String workspaceId,
      List<String> authorizedPaths,
      Scenario scenario,
      String locale,
      String runId,
      boolean runtimeRagEnabled,
      List<dev.workbench.framework.skill.SkillManual> skillManuals,
      SubagentGrant subagent) {
    /** 兼容未携带只读子分队授权的旧装配：派发端口缺失，派发工具在装配阶段即被拒绝。 */
    public Scope(
        String workspaceId,
        List<String> authorizedPaths,
        Scenario scenario,
        String locale,
        String runId,
        boolean runtimeRagEnabled,
        List<dev.workbench.framework.skill.SkillManual> skillManuals) {
      this(
          workspaceId,
          authorizedPaths,
          scenario,
          locale,
          runId,
          runtimeRagEnabled,
          skillManuals,
          SubagentGrant.disabled());
    }

    /** 兼容未携带 JIT 技能手册的旧装配：手册集为空，按需翻书工具会拒绝装配。 */
    public Scope(
        String workspaceId,
        List<String> authorizedPaths,
        Scenario scenario,
        String locale,
        String runId,
        boolean runtimeRagEnabled) {
      this(workspaceId, authorizedPaths, scenario, locale, runId, runtimeRagEnabled, List.of());
    }

    /** 兼容未携带运行期 RAG 授权的旧装配：默认关闭。 */
    public Scope(
        String workspaceId,
        List<String> authorizedPaths,
        Scenario scenario,
        String locale,
        String runId) {
      this(workspaceId, authorizedPaths, scenario, locale, runId, false, List.of());
    }

    /** 旧调用没有任务语言；工具描述回退中文。 */
    public Scope(String workspaceId, List<String> authorizedPaths, Scenario scenario) {
      this(workspaceId, authorizedPaths, scenario, null, null, false, List.of());
    }

    /** 兼容尚未传递运行标识的装配路径；需要运行归属的工具会拒绝装配。 */
    public Scope(
        String workspaceId, List<String> authorizedPaths, Scenario scenario, String locale) {
      this(workspaceId, authorizedPaths, scenario, locale, null, false, List.of());
    }

    public Scope {
      if (authorizedPaths == null) throw new IllegalArgumentException("工具授权文件清单不能为空。");
      authorizedPaths = List.copyOf(authorizedPaths);
      subagent = subagent == null ? SubagentGrant.disabled() : subagent;
      skillManuals =
          skillManuals == null
              ? List.of()
              : List.copyOf(skillManuals.stream().filter(java.util.Objects::nonNull).toList());
      locale =
          locale == null || locale.isBlank()
              ? "zh-CN"
              : locale.strip().toLowerCase(java.util.Locale.ROOT).startsWith("en")
                  ? "en-US"
                  : "zh-CN";
      runId = runId == null || runId.isBlank() ? null : runId.strip();
    }
  }
}
