package dev.workbench.framework.planning;

/**
 * 规划模型适配边界。
 *
 * <p>只交换用户已确认的任务输入和规则；不创建执行 Agent、不签发工具授权，也不把模型文字 当作用户审批。自动化测试可以替换实现，生产实现使用独立模型调用。
 */
public interface PlanCandidateModel {
  /**
   * @param instructions 固定规划规则，包含协议与安全边界
   * @param input 已确认的任务输入快照（JSON）
   * @return 模型原文及可获得的用量；没有回传用量时保持 null，不能记为 0
   */
  Reply propose(String instructions, String input);

  /** 指定用户自带 Key 连接时优先使用该连接；默认实现忽略连接，保持本地规则与测试替身兼容。 */
  default Reply propose(String instructions, String input, String modelConnectionId) {
    return propose(instructions, input);
  }

  /**
   * 该实现在没有连接时会读取宿主机全局遗留密钥。
   *
   * <p>只有真正持有全局凭据的生产适配器返回 {@code true}，服务端据此在外呼前强制管理员权限校验；
   * 测试替身与本地规则实现返回 {@code false}，避免把「不存在的凭据风险」误报成权限错误。
   */
  default boolean usesHostLegacyKey() {
    return false;
  }

  record Reply(String text, String modelName, Integer inputTokens, Integer outputTokens) {}
}
