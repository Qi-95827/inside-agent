package dev.workbench.framework.tool;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.Scenario;
import dev.workbench.framework.agent.execution.AgentRuntime;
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
    boolean runtimeRagEnabled) {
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
        false);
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
        null);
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
    locale =
        locale == null || locale.isBlank()
            ? "zh-CN"
            : locale.strip().toLowerCase(java.util.Locale.ROOT).startsWith("en")
                ? "en-US"
                : "zh-CN";
    runId = runId == null || runId.isBlank() ? null : runId.strip();
  }
}
