package dev.workbench.framework.control;

/**
 * 单次模型调用的 M4 观测值：厂商缓存账单（A）与本地前缀诊断（B）严格分开。
 *
 * <p>账单 A 的未知值必须保持 null，由 {@code cacheBillingSource=UNREPORTED} 表达；
 * 绝不允许把本地前缀命中率写进厂商字段。
 */
public record ModelCallObservation(
    Integer vendorCacheHitTokens,
    Integer vendorCacheMissTokens,
    Integer vendorCacheWriteTokens,
    String cacheBillingSource,
    String prefixSha256,
    Double localPrefixHitRatio,
    Integer prefixBreakBlockIndex) {

  public static final ModelCallObservation EMPTY =
      new ModelCallObservation(null, null, null, "UNREPORTED", null, null, null);
}
