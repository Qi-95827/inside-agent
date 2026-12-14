package dev.workbench.framework.trace;

/**
 * 身份传递与关联状态枚举及只读观察记录。
 *
 * <p>显式区分已验证来源、摘要派生、歧义冲突与未知来源，严禁按时间接近或供应方 ID 猜边。
 */
public final class TraceCorrelation {
  private TraceCorrelation() {}

  /** 工具调用或结果块的来源可信等级。 */
  public enum OriginStatus {
    /** 携带完整、校验通过的平台身份引用。 */
    VERIFIED,
    /** 经摘要或压缩改写产生，仅存在派生关系（DERIVED_FROM），非原始块直接消费。 */
    DERIVED_FROM,
    /** 同派发出现重复供应方 ID 或无稳定块边界，存在歧义，禁止建立确定边。 */
    AMBIGUOUS,
    /** 缺失身份元数据或恢复后映射丢失，按未知处理。 */
    UNKNOWN
  }

  /** 身份链缺口或歧义原因编码。 */
  public enum TraceGapCode {
    DUPLICATE_PROVIDER_TOOL_CALL_ID,
    MISSING_STABLE_BLOCK_BOUNDARY,
    MISSING_REQUEST_REF,
    MISSING_TOOL_ORIGIN,
    SCOPE_MISMATCH,
    COMPACTION_DROPPED_IDENTITY,
    SUMMARIZED_DERIVATION
  }

  /** 单次模型派发的生命周期状态。 */
  public enum DispatchOutcome {
    PREPARED,
    ATTEMPTED,
    RESPONDED,
    FAILED,
    CANCELLED
  }

  /**
   * 工具入口从 SDK {@code ToolUseBlock} 解析出的请求引用结论。
   *
   * @param requestRef 仅在 {@code status == VERIFIED} 时非空；歧义或缺失时恒为空
   */
  public record RequestRefResolution(
      RequestRef requestRef,
      OriginStatus status,
      TraceGapCode gapCode,
      String providerToolCallId) {
    public RequestRefResolution {
      if (status == null) throw new IllegalArgumentException("status 不能为空。");
      if (status == OriginStatus.VERIFIED && requestRef == null)
        throw new IllegalArgumentException("VERIFIED 状态必须携带 requestRef。");
      if (status != OriginStatus.VERIFIED) requestRef = null;
    }

    public static RequestRefResolution verified(RequestRef ref) {
      return new RequestRefResolution(
          ref, OriginStatus.VERIFIED, null, ref.providerToolCallId());
    }

    public static RequestRefResolution missing(String providerToolCallId) {
      return new RequestRefResolution(
          null, OriginStatus.UNKNOWN, TraceGapCode.MISSING_REQUEST_REF, providerToolCallId);
    }

    public static RequestRefResolution ambiguous(TraceGapCode gapCode, String providerToolCallId) {
      return new RequestRefResolution(
          null,
          OriginStatus.AMBIGUOUS,
          gapCode == null ? TraceGapCode.MISSING_STABLE_BLOCK_BOUNDARY : gapCode,
          providerToolCallId);
    }
  }

  /** 下一轮模型输入中逐个 {@code ToolResultBlock} 读取到的来源记录。 */
  public record InboundToolResultOrigin(
      int messageIndex,
      int blockIndex,
      String providerToolCallId,
      String sourceToolCallId,
      RequestRef requestRef,
      OriginStatus status,
      TraceGapCode gapCode) {
    public InboundToolResultOrigin {
      if (status == null) throw new IllegalArgumentException("status 不能为空。");
      if (status != OriginStatus.VERIFIED) {
        requestRef = null;
        if (status != OriginStatus.DERIVED_FROM) sourceToolCallId = null;
      }
    }
  }
}
