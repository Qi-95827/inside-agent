package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;

@Entity
@Table(name = "model_invocations")
public class ModelInvocationEntity extends InvocationEntity {
  @Column(name = "agent_id", length = 36, nullable = false)
  private String agentId;

  @Column(name = "model_name", length = 80, nullable = false)
  private String modelName;

  @Column(name = "input_tokens")
  private Integer inputTokens;

  @Column(name = "output_tokens")
  private Integer outputTokens;

  @Column(name = "duration_ms")
  private Long durationMs;

  @Column(name = "error_message", length = 1000)
  private String errorMessage;

  @Column(name = "vendor_cache_hit_tokens")
  private Integer vendorCacheHitTokens;

  @Column(name = "vendor_cache_miss_tokens")
  private Integer vendorCacheMissTokens;

  @Column(name = "vendor_cache_write_tokens")
  private Integer vendorCacheWriteTokens;

  @Column(name = "cache_billing_source", length = 32)
  private String cacheBillingSource;

  @Column(name = "prefix_sha256", length = 64)
  private String prefixSha256;

  @Column(name = "local_prefix_hit_ratio")
  private Double localPrefixHitRatio;

  @Column(name = "prefix_break_block_index")
  private Integer prefixBreakBlockIndex;

  protected ModelInvocationEntity() {}

  public ModelInvocationEntity(
      String id, String runId, String time, String agentId, String modelName) {
    super(id, runId, time);
    this.agentId = agentId;
    this.modelName = modelName;
  }

  public Integer getVendorCacheHitTokens() {
    return vendorCacheHitTokens;
  }

  public Integer getVendorCacheMissTokens() {
    return vendorCacheMissTokens;
  }

  public Integer getVendorCacheWriteTokens() {
    return vendorCacheWriteTokens;
  }

  public String getCacheBillingSource() {
    return cacheBillingSource;
  }

  public String getPrefixSha256() {
    return prefixSha256;
  }

  public Double getLocalPrefixHitRatio() {
    return localPrefixHitRatio;
  }

  public Integer getPrefixBreakBlockIndex() {
    return prefixBreakBlockIndex;
  }
}
