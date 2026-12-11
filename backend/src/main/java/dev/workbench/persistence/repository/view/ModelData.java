package dev.workbench.persistence.repository.view;

import java.util.Map;
import org.springframework.util.LinkedCaseInsensitiveMap;

public record ModelData(
    String id,
    String runId,
    String status,
    String createdAt,
    String updatedAt,
    String agentId,
    String modelName,
    Integer inputTokens,
    Integer outputTokens,
    Long durationMs,
    String errorMessage,
    Integer vendorCacheHitTokens,
    Integer vendorCacheMissTokens,
    Integer vendorCacheWriteTokens,
    String cacheBillingSource,
    String prefixSha256,
    Double localPrefixHitRatio,
    Integer prefixBreakBlockIndex) {

  /** 旧调用方兼容：历史行没有 M4 缓存/前缀观测，全部保持 null。 */
  public ModelData(
      String id,
      String runId,
      String status,
      String createdAt,
      String updatedAt,
      String agentId,
      String modelName,
      Integer inputTokens,
      Integer outputTokens,
      Long durationMs,
      String errorMessage) {
    this(
        id,
        runId,
        status,
        createdAt,
        updatedAt,
        agentId,
        modelName,
        inputTokens,
        outputTokens,
        durationMs,
        errorMessage,
        null,
        null,
        null,
        null,
        null,
        null,
        null);
  }

  public Map<String, Object> apiFields() {
    var fields = new LinkedCaseInsensitiveMap<Object>();
    fields.put("ID", id);
    fields.put("RUN_ID", runId);
    fields.put("STATUS", status);
    fields.put("CREATED_AT", createdAt);
    fields.put("UPDATED_AT", updatedAt);
    fields.put("AGENT_ID", agentId);
    fields.put("MODEL_NAME", modelName);
    fields.put("INPUT_TOKENS", inputTokens);
    fields.put("OUTPUT_TOKENS", outputTokens);
    fields.put("DURATION_MS", durationMs);
    fields.put("ERROR_MESSAGE", errorMessage);
    fields.put("VENDOR_CACHE_HIT_TOKENS", vendorCacheHitTokens);
    fields.put("VENDOR_CACHE_MISS_TOKENS", vendorCacheMissTokens);
    fields.put("VENDOR_CACHE_WRITE_TOKENS", vendorCacheWriteTokens);
    fields.put("CACHE_BILLING_SOURCE", cacheBillingSource);
    fields.put("PREFIX_SHA256", prefixSha256);
    fields.put("LOCAL_PREFIX_HIT_RATIO", localPrefixHitRatio);
    fields.put("PREFIX_BREAK_BLOCK_INDEX", prefixBreakBlockIndex);
    return fields;
  }
}
