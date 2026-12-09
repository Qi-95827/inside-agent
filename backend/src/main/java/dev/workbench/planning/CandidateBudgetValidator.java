package dev.workbench.planning;

import dev.workbench.domain.ModelKind;
import java.util.Collection;
import java.util.List;

/** 确认前核对实际模型集合的价格与币种，并返回冻结的价格版本。 */
public interface CandidateBudgetValidator {
  /**
   * 单个待计价模型。
   *
   * <p>{@code connectionId} 只对 {@link ModelKind#USER_CONNECTION} 生效：不同 BYOK 连接按各自的参考单价冻结，
   * 互不覆盖；为空时沿用历史键 {@code "user-connection"}。
   */
  record PriceRequest(ModelKind model, String connectionId) {
    public static PriceRequest of(ModelKind model) {
      return new PriceRequest(model, null);
    }
  }

  BudgetPricing requireBudgetPricing(Collection<ModelKind> models, long maxCostMicros);

  /**
   * 按「模型 + 可选用 BYOK 连接」冻结价格。
   *
   * <p>BYOK 连接必须配置参考单价（否则返回 {@code 400 MODEL_REFERENCE_PRICE_REQUIRED}），所有条目币种必须一致
   * （否则 {@code 400 INCONSISTENT_BUDGET_CURRENCY}）。
   */
  BudgetPricing requireBudgetPricingFor(List<PriceRequest> requests, long maxCostMicros);
}
