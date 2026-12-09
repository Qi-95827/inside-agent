package dev.workbench.planning;

import dev.workbench.domain.ModelKind;
import java.util.List;

/** 确认时冻结的实际模型价格版本；后续发布新价格不影响本次运行。 */
public record BudgetPricing(long maxCostMicros, List<ModelPrice> prices) {
  public BudgetPricing {
    if (maxCostMicros < 1 || maxCostMicros > 1_000_000_000L)
      throw new IllegalArgumentException("费用硬预算须在 1 到 1000000000 微单位之间。");
    prices = List.copyOf(prices);
  }

  public ModelPrice forModel(ModelKind model) {
    return prices.stream()
        .filter(item -> item.model() == model)
        .findFirst()
        .orElseThrow(() -> new IllegalArgumentException("预算未绑定模型价格：" + model.code()));
  }

  /**
   * 单条价格绑定。
   *
   * <p>{@code connectionId} 只对 {@link ModelKind#USER_CONNECTION} 有意义：带上连接标识时使用复合键
   * {@code "user_connection:" + connectionId} 冻结与取价，多个 BYOK 连接因此可以各自绑定不同单价；
   * 为 {@code null} 时退回 {@link ModelKind#USER_CONNECTION#code()} 的真实历史键 {@code "user-connection"}，
   * 保证历史账本可继续校验与结算。
   */
  public record ModelPrice(
      ModelKind model, String priceVersionId, String currency, String connectionId) {
    /** 兼容既有三参调用：非 BYOK 模型与历史 BYOK 账本都不携带连接标识。 */
    public ModelPrice(ModelKind model, String priceVersionId, String currency) {
      this(model, priceVersionId, currency, null);
    }

    public ModelPrice {
      if (model == null || priceVersionId == null || priceVersionId.isBlank() || currency == null)
        throw new IllegalArgumentException("模型价格绑定不完整。");
      if (model != ModelKind.USER_CONNECTION) connectionId = null;
      else if (connectionId != null && connectionId.isBlank()) connectionId = null;
    }

    /** 冻结/取价统一绑定键：BYOK 带连接时为新复合键，其余情况为 {@link ModelKind#code()}。 */
    public String bindingKey() {
      return model == ModelKind.USER_CONNECTION && connectionId != null
          ? "user_connection:" + connectionId
          : model.code();
    }
  }
}
