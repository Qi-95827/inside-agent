package dev.workbench.store;

import dev.workbench.store.EvidenceLedgerService.BlockDraft;
import dev.workbench.store.EvidenceLedgerService.ContentSlice;
import dev.workbench.store.EvidenceLedgerService.LinkDraft;
import dev.workbench.framework.trace.EvidenceCaptureModels;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.persistence.entity.EvidenceLinkEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceChunkRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import org.springframework.data.domain.PageRequest;

/** 证据台账分片读取、确定性 ID/边键生成、链接落库与配额估算协作者。 */
final class EvidenceLedgerSupport {
  private EvidenceLedgerSupport() {}

  static List<BlockDraft> toBlockDrafts(List<EvidenceCaptureModels.CapturedBlock> captured) {
    if (captured == null || captured.isEmpty()) return List.of();
    var drafts = new ArrayList<BlockDraft>(captured.size());
    for (var b : captured) {
      drafts.add(
          new BlockDraft(
              b.messageIndex(),
              b.blockIndex(),
              b.role(),
              b.blockKind(),
              b.requestRef(),
              b.providerToolCallId(),
              b.sourceToolCallId(),
              b.digest(),
              b.startByte(),
              b.endByte(),
              b.coverage()));
    }
    return List.copyOf(drafts);
  }

  /** 同源同向同派发固定 recordId（与 revision 无关）。 */
  static String deterministicRecordId(
      String runId, String sourceKind, String sourceId, int dispatchOrdinal, String direction) {
    String key =
        String.join(
            "|",
            safe(runId),
            safe(sourceKind),
            safe(sourceId),
            Integer.toString(dispatchOrdinal),
            safe(direction));
    return "rec_" + sha256Hex(key).substring(0, 48);
  }

  /** 按块归属规范元组生成稳定 blockId。 */
  static String deterministicBlockId(
      String recordId, int messageIndex, int blockIndex, String blockKind) {
    String key =
        String.join(
            "|",
            safe(recordId),
            Integer.toString(messageIndex),
            Integer.toString(blockIndex),
            safe(blockKind));
    return "blk_" + sha256Hex(key).substring(0, 48);
  }

  static String edgeKey(
      String fromRecordId,
      int fromRevision,
      String fromBlockId,
      String toRecordId,
      int toRevision,
      String toBlockId,
      String kind,
      String basisRef) {
    String raw =
        String.join(
            "|",
            safe(fromRecordId),
            Integer.toString(fromRevision),
            safe(fromBlockId),
            safe(toRecordId),
            Integer.toString(toRevision),
            safe(toBlockId),
            safe(kind),
            safe(basisRef));
    return sha256Hex(raw);
  }

  static ContentSlice readContentSlice(
      EvidenceRecordRepository records,
      EvidenceChunkRepository chunks,
      EvidenceCaptureSettings settings,
      String runId, String recordId, int revision, long startByte, int maxBytes) {
    if (startByte < 0) throw new IllegalArgumentException("起始字节偏移不能为负。");
    if (maxBytes <= 0) throw new Utf8CodepointChunker.SliceCannotAdvanceException("maxBytes 必须为正整数。");
    var rec =
        records
            .findByRunIdAndRecordIdAndRevision(runId, recordId, revision)
            .orElseThrow(() -> new org.springframework.dao.EmptyResultDataAccessException(1));
    if (EvidenceLedgerService.STATE_WRITING.equals(rec.getCaptureState())) {
      throw new IllegalStateException("记录仍在采集中，未发布前不可读取正文切片。");
    }
    if (EvidenceLedgerService.STATE_TOMBSTONED.equals(rec.getCaptureState())) {
      throw new EvidenceLedgerService.TombstonedEvidenceException("该证据已被清理回收。");
    }
    long stored = rec.getStoredBytes();
    if (stored == 0L || startByte >= stored) {
      return new ContentSlice(startByte, startByte, "", stored, true, coverageForRecord(rec));
    }

    // 1. 按起点范围索引反查覆盖 startByte 的前一片
    var firstList =
        chunks.findChunkCoveringOrBeforeOffset(recordId, revision, startByte, PageRequest.of(0, 1));
    if (firstList.isEmpty()) {
      return new ContentSlice(startByte, startByte, "", stored, true, "PARTIAL");
    }
    var first = firstList.getFirst();
    if (startByte >= first.getStartByte() + first.getByteCount()) {
      throw new IllegalArgumentException("起始字节落入缺失分片空洞：" + startByte);
    }

    // 2. 从该片起顺读连续分片直至凑足 maxBytes 或遇边界/缺口
    var batch =
        chunks.findChunksFromPart(
            recordId, revision, first.getPartNo(), PageRequest.of(0, 32));
    StringBuilder out = new StringBuilder();
    long cursor = startByte;
    long expectedChunkStart = first.getStartByte();
    int expectedPartNo = first.getPartNo();
    int remainingBudget = maxBytes;

    for (var chunk : batch) {
      if (chunk.getPartNo() != expectedPartNo || chunk.getStartByte() != expectedChunkStart) {
        // 碰到缺失分片立即停在连续前缀末端，绝不跨缺口拼接
        break;
      }
      if (remainingBudget <= 0) break;
      Utf8CodepointChunker.TextSlice piece;
      try {
        piece =
            Utf8CodepointChunker.sliceWithinChunk(
                chunk.getContent(), chunk.getStartByte(), cursor, remainingBudget);
      } catch (Utf8CodepointChunker.SliceCannotAdvanceException cannotFitNext) {
        if (!out.isEmpty()) break;
        throw cannotFitNext;
      }
      out.append(piece.text());
      int consumed = (int) (piece.endByte() - piece.startByte());
      cursor = piece.endByte();
      remainingBudget -= consumed;
      expectedChunkStart = chunk.getStartByte() + chunk.getByteCount();
      expectedPartNo++;
      if (!piece.atEnd()) break;
    }

    boolean atStoredEnd = cursor >= stored;
    return new ContentSlice(
        startByte, cursor, out.toString(), stored, atStoredEnd, coverageForRecord(rec));
  }

  static void persistLinksInCurrentTx(
      EvidenceLinkRepository links,
      EvidenceRecordRepository records,
      EvidenceBlockRepository blocks,
      EvidenceCaptureSettings settings,
      String runId,
      List<LinkDraft> drafts) {
    if (drafts == null || drafts.isEmpty()) return;
    var recordOwners = new LinkedHashMap<String, Boolean>();
    for (LinkDraft draft : drafts) {
      if (draft == null
          || draft.fromRecordId() == null
          || draft.toRecordId() == null
          || draft.kind() == null
          || draft.basisRef() == null) continue;
      String key =
          edgeKey(
              draft.fromRecordId(),
              draft.fromRevision(),
              draft.fromBlockId(),
              draft.toRecordId(),
              draft.toRevision(),
              draft.toBlockId(),
              draft.kind(),
              draft.basisRef());
      if (links.existsByEdgeKey(key)) continue;
      boolean fromOwned =
          recordOwners.computeIfAbsent(
              draft.fromRecordId() + "#" + draft.fromRevision(),
              ignored ->
                  records
                      .findByRunIdAndRecordIdAndRevision(
                          runId, draft.fromRecordId(), draft.fromRevision())
                      .isPresent());
      boolean toOwned =
          recordOwners.computeIfAbsent(
              draft.toRecordId() + "#" + draft.toRevision(),
              ignored ->
                  records
                      .findByRunIdAndRecordIdAndRevision(
                          runId, draft.toRecordId(), draft.toRevision())
                      .isPresent());
      if (!fromOwned || !toOwned) continue;
      links.save(
          new EvidenceLinkEntity(
              "lnk_" + key.substring(0, 48),
              runId,
              draft.fromRecordId(),
              draft.fromRevision(),
              draft.fromBlockId(),
              draft.toRecordId(),
              draft.toRevision(),
              draft.toBlockId(),
              draft.kind(),
              draft.basisRef(),
              settings.getRuleVersion(),
              key));
    }
  }

  static String coverageForRecord(EvidenceRecordEntity rec) {
    if (EvidenceLedgerService.STATE_COMPLETE.equals(rec.getCaptureState())) return "COMPLETE";
    if (EvidenceLedgerService.STATE_PARTIAL.equals(rec.getCaptureState())) return "PARTIAL";
    return "UNKNOWN";
  }

  static long estimateStructureBytes(List<BlockDraft> drafts) {
    if (drafts == null || drafts.isEmpty()) return 0L;
    // 每条块元信息按保守定额 256 字节 + 可变标识符长度估算
    long sum = 0L;
    for (var b : drafts) {
      sum += 256L;
      if (b.providerToolCallId() != null) sum += b.providerToolCallId().length();
      if (b.requestRef() != null) sum += b.requestRef().length();
    }
    return sum;
  }

  static String safe(String value) {
    return value == null ? "" : value;
  }

  static String sha256Hex(String value) {
    try {
      byte[] digest =
          MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (Exception e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }
}
