package dev.workbench.framework.trace;

import java.util.List;

/** A1 真实证据采集载荷契约（纯领域/框架值对象，不依赖 SDK 或持久化）。 */
public final class EvidenceCaptureModels {
  private EvidenceCaptureModels() {}

  public record CapturedBlock(
      int messageIndex,
      int blockIndex,
      String role,
      String blockKind,
      String requestRef,
      String providerToolCallId,
      String sourceToolCallId,
      String digest,
      Long startByte,
      Long endByte,
      String coverage) {}

  public record ModelDeliveryEvidence(
      Dispatch dispatch,
      String format,
      String representation,
      String serializedContent,
      String gapCode,
      List<CapturedBlock> blocks,
      List<CapturedOrigin> origins) {
    public ModelDeliveryEvidence {
      blocks = blocks == null ? List.of() : List.copyOf(blocks);
      origins = origins == null ? List.of() : List.copyOf(origins);
    }

    /** 兼容未携带 B 批来源旁路提示的旧调用与测试。 */
    public ModelDeliveryEvidence(
        Dispatch dispatch,
        String format,
        String representation,
        String serializedContent,
        String gapCode,
        List<CapturedBlock> blocks) {
      this(dispatch, format, representation, serializedContent, gapCode, blocks, List.of());
    }
  }

  /** 已定位到消息块的候选来源提示；最终行键/外键与开关校验由台账发布阶段完成。 */
  public record CapturedOrigin(
      int messageIndex,
      int blockIndex,
      int inputOrdinal,
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      String fieldKind,
      String receiptKey,
      String relationKind,
      int schemaVersion) {}

  public record ModelOutputEvidence(
      ModelHandle handle,
      Dispatch dispatch,
      String format,
      String representation,
      String serializedContent,
      String gapCode,
      List<CapturedBlock> blocks) {
    public ModelOutputEvidence {
      blocks = blocks == null ? List.of() : List.copyOf(blocks);
    }
  }
}
