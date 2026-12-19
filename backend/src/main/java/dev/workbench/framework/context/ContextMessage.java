package dev.workbench.framework.context;

import dev.workbench.framework.trace.ToolOrigin;
import java.util.List;

/**
 * 与框架无关的一条上下文消息。
 *
 * <p>工具结果使用 {@code TOOL} 角色和可选 {@code toolCallId}；压缩时必须保持工具调用与结果成对， 不能只删除其中一侧。正文始终按不可信数据处理。
 *
 * @param originalIndex 该消息在本次模型请求原始列表中的下标；压缩后可据此精确还原为原始 SDK 对象， {@code null}
 *     表示这是压缩器新生成的消息（摘要检查点或硬保护通知），必须重新构建
 * @param toolOrigin 单条工具结果消息对应的平台来源凭证；仅在直接传递或 1:1 卸载改写时保留，缺失时不靠猜
 * @param derivedOrigins 摘要合并产生的派生来源集合（仅建立 {@code DERIVED_FROM} 关系，不宣称原块仍被直接消费）
 * @param inputOrigins 工作流输入来源元数据集合（压缩改写或摘要合并时统一降级为 {@code DERIVED_FROM} 且清空 {@code receiptKey}）
 */
public record ContextMessage(
    String role,
    String name,
    String content,
    String toolCallId,
    Integer originalIndex,
    ToolOrigin toolOrigin,
    List<ToolOrigin> derivedOrigins,
    List<AgentInput.Origin> inputOrigins) {
  public ContextMessage {
    role = role == null || role.isBlank() ? "USER" : role.strip().toUpperCase();
    name = name == null ? null : name;
    content = content == null ? "" : content;
    toolCallId = toolCallId == null || toolCallId.isBlank() ? null : toolCallId;
    derivedOrigins = derivedOrigins == null ? List.of() : List.copyOf(derivedOrigins);
    inputOrigins = inputOrigins == null ? List.of() : List.copyOf(inputOrigins);
  }

  /** 兼容未携带 {@code inputOrigins} 的 7 参构造器。 */
  public ContextMessage(
      String role,
      String name,
      String content,
      String toolCallId,
      Integer originalIndex,
      ToolOrigin toolOrigin,
      List<ToolOrigin> derivedOrigins) {
    this(role, name, content, toolCallId, originalIndex, toolOrigin, derivedOrigins, List.of());
  }

  /** 兼容保留原始下标与平台工具来源的构造器。 */
  public ContextMessage(
      String role,
      String name,
      String content,
      String toolCallId,
      Integer originalIndex) {
    this(role, name, content, toolCallId, originalIndex, null, List.of(), List.of());
  }

  /** 压缩器新建消息（无原始下标）。 */
  public ContextMessage(String role, String name, String content, String toolCallId) {
    this(role, name, content, toolCallId, null, null, List.of(), List.of());
  }

  public ContextMessage(String role, String content) {
    this(role, null, content, null, null, null, List.of(), List.of());
  }

  /** 单条工具消息改写（如 L1 卸载或 L3 摘录）时显式保留来源凭证与摘要派生关系。 */
  public ContextMessage withRewrittenToolContent(String rewrittenContent) {
    List<ToolOrigin> derived =
        toolOrigin == null ? derivedOrigins : List.of(toolOrigin);
    List<AgentInput.Origin> derivedInputs =
        inputOrigins.stream()
            .filter(o -> o != null)
            .map(
                o ->
                    new AgentInput.Origin(
                        o.receiverAttemptId(),
                        o.dependencyNodeId(),
                        o.sourceKind(),
                        o.sourceNodeId(),
                        o.sourceExecutionId(),
                        o.inputOrdinal(),
                        o.fieldKind(),
                        null,
                        "DERIVED_FROM",
                        o.schemaVersion()))
            .distinct()
            .limit(64)
            .toList();
    return new ContextMessage(
        role, name, rewrittenContent, toolCallId, null, toolOrigin, derived, derivedInputs);
  }

  public boolean toolResult() {
    return "TOOL".equals(role);
  }

  /** 是否为带工具调用的助手消息：此类消息与随后匹配的 TOOL 结果构成不可分割的原子组。 */
  public boolean toolCall() {
    return "ASSISTANT".equals(role) && toolCallId != null;
  }
}
