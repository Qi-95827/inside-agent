package dev.workbench.inbox;

/**
 * 收件箱条目的来源类型。
 *
 * <p>声明顺序即「同一时刻跨类型并列」时的确定性优先级：工具审批 → 信息补充 → Git 交付审批。
 */
public enum InboxItemType {
  TOOL_APPROVAL,
  SUPPLEMENT,
  GIT_DELIVERY
}
