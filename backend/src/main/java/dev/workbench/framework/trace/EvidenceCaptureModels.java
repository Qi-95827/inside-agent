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
      List<CapturedBlock> blocks) {
    public ModelDeliveryEvidence {
      blocks = blocks == null ? List.of() : List.copyOf(blocks);
    }
  }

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
