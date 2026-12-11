package dev.workbench.framework.tool;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.agent.execution.AgentRuntime;
import java.util.List;
import java.util.Objects;

/**
 * 只读子分队派发端口：框架层只声明契约，真实派发由上层编排实现。
 *
 * <p>端口存在的唯一目的是让工具声明不必反向依赖编排层（{@code framework} 不得依赖
 * {@code orchestration}），同时保证「深度封顶、子实例注册、账本落库」三件事由同一个实现独占。
 *
 * <p>本端口不是并发许可：一次调用只允许短窗口只读检索，且子分队上下文必须物理缺失写入与派发工具。
 */
public interface ReadOnlySubagentPort {
  /** 派发一次只读子分队；实现必须在返回前完成账本落库。 */
  Result launch(Request request);

  /** 一次派发的全部服务端事实；全部来自父节点已冻结的授权，不接受模型自带清单。 */
  record Request(
      String runId,
      String parentAgentId,
      String parentNodeId,
      AgentRole role,
      String workspaceId,
      List<String> readPaths,
      Scenario scenario,
      ModelMode modelMode,
      String modelConnectionId,
      AgentDefinitionRef definitionRef,
      String expectedDefinitionSha256,
      String locale,
      boolean runtimeRagEnabled,
      AgentRuntime runtime,
      String question,
      String purpose,
      int depth,
      int maxSummaryChars) {
    public Request {
      readPaths = readPaths == null ? List.of() : List.copyOf(readPaths);
      question = question == null ? "" : question.strip();
      purpose = purpose == null || purpose.isBlank() ? "只读探索" : purpose.strip();
      if (purpose.length() > 200) purpose = purpose.substring(0, 200);
      maxSummaryChars = maxSummaryChars <= 0 ? 4000 : maxSummaryChars;
    }
  }

  /**
   * 一次派发的如实结果；{@code status} 只使用稳定枚举名，失败与拒绝都不伪装成成功。
   *
   * <p>{@code rejected} 为真的结果代表「子分队没有产生任何成功产物」，父节点可以继续推进；
   * 它不等于运行失败，也不等于预算被绕过。
   */
  record Result(
      String status,
      String childAgentId,
      int toolCalls,
      Integer inputTokens,
      Integer outputTokens,
      Long costMicros,
      Integer parentSavedTokensEst,
      String summary,
      String message,
      boolean rejected) {
    public Result {
      summary = summary == null ? "" : summary;
      message = message == null ? "" : message;
    }

    /** 深度封顶拒绝：由工具在参数校验/执行前直接给出，不产生任何子实例。 */
    public static Result depthRejected(String message) {
      return new Result("REJECTED", null, 0, null, null, null, null, "", message, true);
    }

    /** 成功返回精炼摘要。 */
    public static Result succeeded(
        String childAgentId,
        int toolCalls,
        Integer inputTokens,
        Integer outputTokens,
        Long costMicros,
        Integer parentSavedTokensEst,
        String summary) {
      return new Result(
          "SUCCEEDED",
          childAgentId,
          toolCalls,
          inputTokens,
          outputTokens,
          costMicros,
          parentSavedTokensEst,
          summary,
          "",
          false);
    }

    public boolean succeeded() {
      return "SUCCEEDED".equals(status) && !rejected;
    }
  }

  /** 端口不可用时的稳定原因；装配阶段即拒绝，而不是注册一个永远失败的工具。 */
  static ReadOnlySubagentPort unavailable(String reason) {
    Objects.requireNonNull(reason, "原因不能为空");
    return request -> new Result("REJECTED", null, 0, null, null, null, null, "", reason, true);
  }
}
