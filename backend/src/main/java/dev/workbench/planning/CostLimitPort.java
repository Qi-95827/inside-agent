package dev.workbench.planning;

import dev.workbench.domain.ModelMode;

/**
 * 费用上限继承端口。
 *
 * <p>{@code planning} 需要把源运行的预算沿用给分叉/恢复出的新运行，但直接依赖 {@code task.CostService}
 * 会与既有的 {@code task → planning} 方向形成包循环。这里用小粒度端口反转依赖：
 * 实现仍由 {@code task.CostService} 提供，Spring 按类型注入。
 */
public interface CostLimitPort {
  /** 父运行剩余额度与价格绑定的不可变快照：一次冻结、一次落库，中途改价不再影响子运行。 */
  record PreparedInheritedLimit(
      long remainingMicros, String defaultPriceVersionId, String modelPriceVersionsJson) {}

  /** 把父运行剩余的费用上限继承给子运行；无父预算时实现应为无操作。 */
  void inheritLimit(String parentRunId, String childRunId);

  /**
   * 在落库前一次性解析要继承的预算：剩余额度、父预算币种与目标模型价格绑定全部冻结。
   *
   * <p>父运行没有预算记录时返回空。BYOK 子运行在有父预算时同样要继承：同连接沿用父冻结单价，
   * 换连接则在落库前冻结新连接参考单价并校验币种，缺价/跨币种直接拒绝而不是静默置空账本。
   */
  default java.util.Optional<PreparedInheritedLimit> prepareInheritedLimit(
      String parentRunId, ModelMode childMode) {
    return prepareInheritedLimit(parentRunId, childMode, null);
  }

  /**
   * 带子运行目标连接的预算继承解析；默认委托两参方法保持接口向后兼容。
   *
   * @param childConnectionId 子运行实际生效的 BYOK 连接；非 USER 模式忽略
   */
  default java.util.Optional<PreparedInheritedLimit> prepareInheritedLimit(
      String parentRunId, ModelMode childMode, String childConnectionId) {
    return prepareInheritedLimit(parentRunId, childMode);
  }

  /** 用已冻结的快照写子运行预算账本；不得二次查价。 */
  default void applyPreparedLimit(String childRunId, PreparedInheritedLimit prepared) {}

  /**
   * 校验分叉目标平台模型在父运行预算下的价格版本就绪性。
   *
   * <p>父运行有费用硬预算且子运行显式切到父运行未绑定的新平台模型时，若平台当前没有该模型的生效价格，
   * 必须在分叉落库前同步拒绝，避免派发出首次预留即受控停止的子运行。
   */
  default void requireForkPricingReady(String parentRunId, ModelMode childMode) {}

  /** 把父运行剩余费用上限继承给子运行，并在跨平台模型切换时按生效价格补全子运行的价格绑定。 */
  default void inheritLimit(String parentRunId, String childRunId, ModelMode childMode) {
    inheritLimit(parentRunId, childRunId);
  }
}
