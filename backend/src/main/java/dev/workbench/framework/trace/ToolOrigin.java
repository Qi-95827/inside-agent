package dev.workbench.framework.trace;

/**
 * 工具结果块的平台级来源凭证：把平台工具执行 ID 与发起该调用的模型请求引用绑定在一起。
 *
 * <p>无模型发起的规则动作允许 {@code request} 为空；构造后随结果消息显式传播至下一轮输入。
 */
public record ToolOrigin(String toolCallId, RequestRef request) {

  public ToolOrigin {
    toolCallId = toolCallId == null || toolCallId.isBlank() ? null : toolCallId.strip();
  }
}
