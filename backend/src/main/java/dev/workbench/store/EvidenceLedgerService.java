package dev.workbench.store;

import dev.workbench.framework.trace.EvidenceCaptureModels;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedOrigin;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.Scope;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceChunkEntity;
import dev.workbench.persistence.entity.EvidenceChunkId;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.EvidenceRecordId;
import dev.workbench.persistence.entity.ReaderHeadEntity;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceChunkRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.ReaderHeadRepository;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A1 证据台账核心存储服务（01 §2–3）：
 *
 * <ul>
 *   <li>短事务锁定 {@code reader_heads} 核定单条与运行配额，先写结构引用再预留正文并登记 {@code WRITING}；
 *   <li>按 UTF-8 码点边界切分约 64 KiB 分片，支持同校验值幂等重传与异值校验中止；
 *   <li>第二短事务核对分片连续性、字节数与校验和后条件更新 {@code WRITING -> COMPLETE/PARTIAL}，
 *       原子结转预留额度并递增 {@code evidence_version}，确保重复发布不重复结转；
 *   <li>支持运行内精确因果/派生边落库、滞留残片回收与按运行清理。
 * </ul>
 */
@Service
public class EvidenceLedgerService {
  public static final String STATE_WRITING = "WRITING";
  public static final String STATE_COMPLETE = "COMPLETE";
  public static final String STATE_PARTIAL = "PARTIAL";
  public static final String STATE_TOMBSTONED = "TOMBSTONED";
  public static final String STATE_ABANDONED = "RECOVERED_ABANDONED";

  private static final int HEAD_LOCK_STRIPES = 64;

  final EvidenceRecordRepository records;
  final EvidenceBlockRepository blocks;
  private final EvidenceChunkRepository chunks;
  private final EvidenceLinkRepository links;
  private final ReaderHeadRepository heads;
  final EvidenceCaptureSettings settings;
  private final TransactionTemplate tx;
  private final TransactionTemplate requiresNewTx;
  private final ApplicationEventPublisher publisher;
  /** 2.2 B 批来源元数据仓库；直接构造的旧测试可为空（按未接线降级）。 */
  @Autowired(required = false)
  private ReaderInputOriginRepository inputOrigins;
  /** 按 runId 分段的进程内互斥锁，与数据库 FOR UPDATE 共同防御 H2 MVCC 并发写配额竞态。 */
  private final ReentrantLock[] headLocks;

  public EvidenceLedgerService(
      EvidenceRecordRepository records,
      EvidenceBlockRepository blocks,
      EvidenceChunkRepository chunks,
      EvidenceLinkRepository links,
      ReaderHeadRepository heads,
      EvidenceCaptureSettings settings,
      TransactionTemplate tx,
      ApplicationEventPublisher publisher) {
    this.records = records;
    this.blocks = blocks;
    this.chunks = chunks;
    this.links = links;
    this.heads = heads;
    this.settings = settings;
    this.tx = tx;
    this.requiresNewTx = new TransactionTemplate(tx.getTransactionManager());
    this.requiresNewTx.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
    this.publisher = publisher;
    this.headLocks = new ReentrantLock[HEAD_LOCK_STRIPES];
    for (int i = 0; i < HEAD_LOCK_STRIPES; i++) {
      this.headLocks[i] = new ReentrantLock();
    }
  }

  private <T> T withHeadLock(String runId, Supplier<T> action) {
    int stripe = Math.floorMod(Objects.hashCode(runId), HEAD_LOCK_STRIPES);
    ReentrantLock lock = headLocks[stripe];
    lock.lock();
    try {
      return action.get();
    } finally {
      lock.unlock();
    }
  }

  /** 采集模型单次派发的完整输入快照，并依据显式 {@link InboundToolResultOrigin} 建立消费或派生边。 */
  public void recordModelInputEvidence(
      Scope scope,
      EvidenceCaptureModels.ModelDeliveryEvidence delivery,
      List<InboundToolResultOrigin> inboundOrigins) {
    EvidenceLedgerCaptureHelper.recordModelInputEvidence(this, scope, delivery, inboundOrigins);
  }

  /** B 批写入保守切片：同批 A/B/A 与跨批异载荷永久撤回绑定并保留 CONFLICT 标记。 */
  void persistInputOrigins(
      Scope scope,
      PublishedRecord published,
      Map<String, EvidenceBlockEntity> blockByPos,
      List<CapturedOrigin> captured) {
    EvidenceInputOriginHelper.persistInputOrigins(inputOrigins, scope, published, blockByPos, captured);
  }

  static String inputOriginKey(
      String runId,
      String recordId,
      int revision,
      String blockId,
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      int inputOrdinal,
      String fieldKind,
      int schemaVersion) {
    return EvidenceInputOriginHelper.inputOriginKey(
        runId, recordId, revision, blockId, receiverAttemptId, dependencyNodeId,
        sourceKind, sourceNodeId, sourceExecutionId, inputOrdinal, fieldKind, schemaVersion);
  }

  /** 采集模型响应与工具请求块；若同运行工具输入已落库则幂等补建 {@code REQUESTED} 边。 */
  public void recordModelOutputEvidence(
      Scope scope, EvidenceCaptureModels.ModelOutputEvidence output) {
    EvidenceLedgerCaptureHelper.recordModelOutputEvidence(this, scope, output);
  }

  /** 采集工具调用输入、网关检查结果与执行回执，并补建 {@code REQUESTED} 与 {@code OBSERVED} 边。 */
  public void recordToolCallEvidence(
      Scope scope,
      UUID callId,
      RequestRef requestRef,
      String fullMaskedArgs,
      String fullMaskedResult,
      String gatewayChecksJson) {
    EvidenceLedgerCaptureHelper.recordToolCallEvidence(
        this, scope, callId, requestRef, fullMaskedArgs, fullMaskedResult, gatewayChecksJson);
  }

  public static String deterministicRecordId(
      String runId, String sourceKind, String sourceId, int dispatchOrdinal, String direction) {
    return EvidenceLedgerSupport.deterministicRecordId(runId, sourceKind, sourceId, dispatchOrdinal, direction);
  }

  public static String deterministicBlockId(
      String recordId, int messageIndex, int blockIndex, String blockKind) {
    return EvidenceLedgerSupport.deterministicBlockId(
        recordId, messageIndex, blockIndex, blockKind);
  }

  public static String edgeKey(
      String fromRecordId,
      int fromRevision,
      String fromBlockId,
      String toRecordId,
      int toRevision,
      String toBlockId,
      String kind,
      String basisRef) {
    return EvidenceLedgerSupport.edgeKey(
        fromRecordId,
        fromRevision,
        fromBlockId,
        toRecordId,
        toRevision,
        toBlockId,
        kind,
        basisRef);
  }

  public record BlockDraft(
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

  public record LinkDraft(
      String fromRecordId,
      int fromRevision,
      String fromBlockId,
      String toRecordId,
      int toRevision,
      String toBlockId,
      String kind,
      String basisRef) {}

  public record PublishRequest(
      String runId,
      String planVersionId,
      String nodeId,
      String attemptId,
      String agentId,
      String branchId,
      String sourceKind,
      String sourceId,
      int dispatchOrdinal,
      String direction,
      String format,
      String representation,
      String rawContent,
      String gapCode,
      List<BlockDraft> blocks,
      List<LinkDraft> links,
      List<CapturedOrigin> origins) {
    public PublishRequest {
      blocks = blocks == null ? List.of() : List.copyOf(blocks);
      links = links == null ? List.of() : List.copyOf(links);
      origins = origins == null ? List.of() : List.copyOf(origins);
    }

    /** 兼容不带 B 批来源旁路提示的既有发布调用。 */
    public PublishRequest(
        String runId,
        String planVersionId,
        String nodeId,
        String attemptId,
        String agentId,
        String branchId,
        String sourceKind,
        String sourceId,
        int dispatchOrdinal,
        String direction,
        String format,
        String representation,
        String rawContent,
        String gapCode,
        List<BlockDraft> blocks,
        List<LinkDraft> links) {
      this(
          runId, planVersionId, nodeId, attemptId, agentId, branchId, sourceKind, sourceId,
          dispatchOrdinal, direction, format, representation, rawContent, gapCode, blocks, links,
          List.of());
    }
  }

  public record PublishedRecord(
      String recordId,
      int revision,
      String captureState,
      long storedBytes,
      Long originalBytes,
      String gapCode,
      List<EvidenceBlockEntity> blocks) {}

  public record ReservationHandle(
      String recordId,
      int revision,
      long reservedContentBytes,
      long originalBytes,
      long desiredStoredBytes,
      String contentToWrite,
      String gapCode,
      List<EvidenceBlockEntity> blocks) {}

  /** 当读者 head 变更时发布（事务提交后）。 */
  public record ReaderHeadUpdatedEvent(String runId, long evidenceVersion) {}

  public static final class ChunkConflictException extends IllegalStateException {
    public ChunkConflictException(String message) {
      super(message);
    }
  }

  /**
   * 完整发布一条脱敏证据记录：预留 → 码点分片写入 → 连续性核验与发布。
   *
   * <p>如果采集开关关闭，直接返回 {@code Optional.empty()}，不写任何新表。
   */
  public Optional<PublishedRecord> captureAndPublish(PublishRequest request) {
    Objects.requireNonNull(request, "发布请求不能为空");
    if (!settings.isCaptureEnabled()) return Optional.empty();
    ReservationHandle reservation = reserveForWriting(request);
    try {
      var slices =
          Utf8CodepointChunker.chunkAll(
              reservation.contentToWrite(), settings.getChunkMaxBytes());
      for (var slice : slices) {
        writeChunk(
            reservation.recordId(),
            reservation.revision(),
            slice.partNo(),
            slice.startByte(),
            slice.byteCount(),
            slice.content(),
            slice.checksum());
      }
    } catch (RuntimeException failure) {
      // 写入分片异常时，先按已落盘连续前缀结算或回收预留，绝不让 reserved_bytes 悬空；不再重抛阻断业务。
      return Optional.of(finalizeRecord(request.runId(), reservation, request.links(), true));
    }
    return Optional.of(finalizeRecord(request.runId(), reservation, request.links(), false));
  }

  /** 第一短事务：锁定 {@code reader_heads} 预留额度并插入 {@code WRITING} 记录与结构块。 */
  public ReservationHandle reserveForWriting(PublishRequest request) {
    String sanitized =
        Utf8CodepointChunker.sanitizeLoneSurrogates(
            request.rawContent() == null ? "" : request.rawContent());
    // 仅在必要时做正文整段脱敏；调用方传入已脱敏文本仍再走一遍以保证口径一致且幂等。
    String masked = SensitiveDataMasker.mask(sanitized);
    long originalBytes = Utf8CodepointChunker.utf8LengthLong(masked);

    return withHeadLock(
        request.runId(),
        () ->
            tx.execute(
                status -> {
                  ReaderHeadEntity head = lockOrInitHead(request.runId());
          String recordId =
              EvidenceLedgerSupport.deterministicRecordId(
                  request.runId(),
                  request.sourceKind(),
                  request.sourceId(),
                  request.dispatchOrdinal(),
                  request.direction());
          int revision = records.findMaxRevision(recordId) + 1;

          long recordLimit = settings.getMaxRecordBytes();
          long desiredBytes = Math.min(originalBytes, recordLimit);
          long remainingContent =
              Math.max(
                  0L,
                  settings.getMaxRunContentBytes()
                      - head.getPublishedBytes()
                      - head.getReservedBytes());
          long reservedContent = Math.min(desiredBytes, remainingContent);

          String effectiveGap = request.gapCode();
          if (originalBytes > recordLimit && effectiveGap == null) {
            effectiveGap = "RECORD_SIZE_LIMIT";
          }
          if (reservedContent < desiredBytes && effectiveGap == null) {
            effectiveGap = "CONTENT_QUOTA_EXCEEDED";
          }

          String prefix =
              reservedContent == originalBytes
                  ? masked
                  : Utf8CodepointChunker.truncateToUtf8Prefix(masked, reservedContent);
          long actualTargetBytes = Utf8CodepointChunker.utf8LengthLong(prefix);

          long structureEstimate = EvidenceLedgerSupport.estimateStructureBytes(request.blocks());
          long remainingStructure =
              Math.max(0L, settings.getMaxRunStructureBytes() - head.getStructureBytes());
          List<BlockDraft> acceptedBlocks = request.blocks();
          if (structureEstimate > remainingStructure) {
            // 结构超限时先保最小块引用元数据并标明未覆盖，禁止无界写入。
            if (effectiveGap == null) effectiveGap = "STRUCTURE_QUOTA_EXCEEDED";
            acceptedBlocks = List.of();
            structureEstimate = 0L;
          }

          head.reserve(actualTargetBytes, structureEstimate, Instant.now().toString());
          heads.saveAndFlush(head);

          records.save(
              new EvidenceRecordEntity(
                  recordId,
                  revision,
                  request.runId(),
                  request.planVersionId(),
                  request.nodeId(),
                  request.attemptId(),
                  request.agentId(),
                  request.branchId(),
                  request.sourceKind(),
                  request.sourceId(),
                  request.dispatchOrdinal(),
                  request.direction(),
                  STATE_WRITING,
                  request.format(),
                  request.representation(),
                  settings.getMaskVersion(),
                  0L,
                  originalBytes,
                  effectiveGap,
                  Instant.now().toString()));

          var savedBlocks = new ArrayList<EvidenceBlockEntity>(acceptedBlocks.size());
          for (BlockDraft draft : acceptedBlocks) {
            Long startByte = draft.startByte();
            Long endByte = draft.endByte();
            String coverage = draft.coverage();
            if (startByte != null && endByte != null) {
              if (startByte >= actualTargetBytes) {
                startByte = null;
                endByte = null;
                coverage = actualTargetBytes == 0 ? "UNKNOWN" : "PARTIAL";
              } else if (endByte > actualTargetBytes) {
                endByte = actualTargetBytes;
                coverage = "PARTIAL";
              }
            }
            String blockId =
                EvidenceLedgerSupport.deterministicBlockId(
                    recordId, draft.messageIndex(), draft.blockIndex(), draft.blockKind());
            savedBlocks.add(
                new EvidenceBlockEntity(
                    recordId,
                    revision,
                    blockId,
                    draft.messageIndex(),
                    draft.blockIndex(),
                    draft.role(),
                    draft.blockKind(),
                    draft.requestRef(),
                    SensitiveDataMasker.mask(draft.providerToolCallId()),
                    draft.sourceToolCallId(),
                    draft.digest(),
                    startByte,
                    endByte,
                    coverage == null ? "UNKNOWN" : coverage));
          }
          if (!savedBlocks.isEmpty()) {
            blocks.saveAll(savedBlocks);
            blocks.flush();
          }
          if (!request.origins().isEmpty()) {
            var published =
                new PublishedRecord(
                    recordId,
                    revision,
                    STATE_WRITING,
                    actualTargetBytes,
                    originalBytes,
                    effectiveGap,
                    List.copyOf(savedBlocks));
            var blocksByPos =
                new LinkedHashMap<String, EvidenceBlockEntity>();
            for (var saved : savedBlocks)
              blocksByPos.put(saved.getMessageIndex() + ":" + saved.getBlockIndex(), saved);
            persistInputOrigins(
                new Scope(
                    request.runId(),
                    request.planVersionId(),
                    request.nodeId(),
                    request.attemptId(),
                    request.agentId(),
                    request.branchId()),
                published,
                blocksByPos,
                request.origins());
          }

          return new ReservationHandle(
              recordId,
              revision,
              actualTargetBytes,
              originalBytes,
              desiredBytes,
              prefix,
              effectiveGap,
              List.copyOf(savedBlocks));
        }));
  }

  /** 幂等写入单个分片；同校验和无操作，不同校验和立刻中止并抛出 {@link ChunkConflictException}。 */
  public void writeChunk(
      String recordId,
      int revision,
      int partNo,
      long startByte,
      int byteCount,
      String content,
      String checksum) {
    String safeContent = content == null ? "" : content;
    int actualBytes = Utf8CodepointChunker.utf8Length(safeContent);
    String actualChecksum = Utf8CodepointChunker.sha256Utf8(safeContent);
    if (actualBytes != byteCount || !actualChecksum.equals(checksum)) {
      throw new IllegalArgumentException(
          "分片元信息与实际 UTF-8 内容或校验和不匹配：partNo=" + partNo);
    }
    tx.executeWithoutResult(
        status -> {
          var existing = chunks.findById(new EvidenceChunkId(recordId, revision, partNo));
          if (existing.isPresent()) {
            if (checksum.equals(existing.get().getChecksum())
                && existing.get().getStartByte() == startByte
                && existing.get().getByteCount() == byteCount) {
              return;
            }
            throw new ChunkConflictException(
                "分片重复写入检测到校验冲突：recordId=" + recordId + " rev=" + revision + " part=" + partNo);
          }
          chunks.save(
              new EvidenceChunkEntity(
                  recordId, revision, partNo, startByte, byteCount, safeContent, checksum));
        });
  }

  /**
   * 第二短事务：核对连续前缀与分片边界，条件更新 {@code WRITING -> COMPLETE/PARTIAL} 并结转额度。
   *
   * <p>重复调用幂等安全，绝不重复结转或递增 {@code evidence_version}。
   */
  public PublishedRecord finalizeRecord(
      String runId,
      ReservationHandle reservation,
      List<LinkDraft> extraLinks,
      boolean writeInterrupted) {
    return withHeadLock(
        runId,
        () ->
            tx.execute(
                status -> {
                  var head = heads.findForUpdate(runId).orElseGet(() -> lockOrInitHead(runId));
          var recordOpt = records.findById(new EvidenceRecordId(reservation.recordId(), reservation.revision()));
          if (recordOpt.isEmpty()) {
            throw new IllegalStateException("待发布证据记录不存在: " + reservation.recordId());
          }
          var current = recordOpt.get();
          if (!STATE_WRITING.equals(current.getCaptureState())) {
            // 重复发布保护：已终态记录直接返回，不重复扣减 reserved 或累加 published。
            var existingBlocks =
                blocks.findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(
                    current.getRecordId(), current.getRevision());
            return new PublishedRecord(
                current.getRecordId(),
                current.getRevision(),
                current.getCaptureState(),
                current.getStoredBytes(),
                current.getOriginalBytes(),
                current.getGapCode(),
                existingBlocks);
          }

          var metas =
              chunks.findMetaByRecordIdAndRevision(
                  reservation.recordId(), reservation.revision());
          long expectedStart = 0L;
          int expectedPart = 0;
          boolean contiguousGap = false;
          long verifiedBytes = 0L;
          for (var meta : metas) {
            if (meta.partNo() != expectedPart
                || meta.startByte() != expectedStart
                || meta.byteCount() <= 0
                || expectedStart + meta.byteCount() > reservation.reservedContentBytes()) {
              contiguousGap = true;
              break;
            }
            verifiedBytes += meta.byteCount();
            expectedStart += meta.byteCount();
            expectedPart++;
          }
          if (verifiedBytes < reservation.reservedContentBytes()) contiguousGap = true;

          String gapCode = reservation.gapCode();
          if ((writeInterrupted || contiguousGap) && gapCode == null) gapCode = "CHUNK_GAP";

          String finalState;
          if (verifiedBytes == reservation.originalBytes() && gapCode == null) {
            finalState = STATE_COMPLETE;
          } else {
            finalState = STATE_PARTIAL;
            if (gapCode == null && reservation.originalBytes() > verifiedBytes) {
              gapCode = "PARTIAL_CAPTURE";
            }
          }

          int updated =
              records.transitionState(
                  reservation.recordId(),
                  reservation.revision(),
                  STATE_WRITING,
                  finalState,
                  verifiedBytes,
                  gapCode);
          if (updated == 1) {
            head.publish(
                reservation.reservedContentBytes(), verifiedBytes, Instant.now().toString());
            heads.saveAndFlush(head);
            persistLinksInCurrentTx(runId, extraLinks);
            notifyHeadUpdatedAfterCommit(runId, head.getEvidenceVersion());
          }

          var currentBlocks =
              blocks.findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(
                  reservation.recordId(), reservation.revision());
          return new PublishedRecord(
              reservation.recordId(),
              reservation.revision(),
              finalState,
              verifiedBytes,
              reservation.originalBytes(),
              gapCode,
              currentBlocks);
        }));
  }

  /** 在当前已发布记录之间补充确定性因果或派生边（幂等、防跨运行、不靠时间猜边）。 */
  public void linkEvidence(String runId, List<LinkDraft> drafts) {
    if (runId == null || drafts == null || drafts.isEmpty()) return;
    tx.executeWithoutResult(
        status -> {
          persistLinksInCurrentTx(runId, drafts);
          heads
              .findForUpdate(runId)
              .ifPresent(
                  head -> {
                    head.bumpVersion(Instant.now().toString());
                    heads.save(head);
                    notifyHeadUpdatedAfterCommit(runId, head.getEvidenceVersion());
                  });
        });
  }

  /**

  /** 按起始字节偏移读取保存正文切片（默认最多 64 KiB，严禁跨越字节间隙；maxBytes 无法容纳单码点时抛 422 异常）。 */
  public ContentSlice readContentSlice(
      String runId, String recordId, int revision, long startByte, int maxBytes) {
    return EvidenceLedgerSupport.readContentSlice(records, chunks, settings, runId, recordId, revision, startByte, maxBytes);
  }


  public record ContentSlice(
      long startByte,
      long endByte,
      String text,
      long storedBytes,
      boolean atStoredEnd,
      String coverage) {}

  public static final class TombstonedEvidenceException extends IllegalStateException {
    public TombstonedEvidenceException(String message) {
      super(message);
    }
  }

  /**
   * 维护任务：排除活跃写者后，回收滞留 {@code WRITING} 残片并释放对应预留额度（只读路径绝不触发）。
   */
  public int recoverStaleWritingRecords(String runId, Instant olderThan) {
    String cutoff = olderThan.toString();
    return withHeadLock(
        runId,
        () ->
            tx.execute(
                status -> {
                  var stale = records.findByRunIdAndCaptureState(runId, STATE_WRITING);
          int recovered = 0;
          var headOpt = heads.findForUpdate(runId);
          for (var rec : stale) {
            if (rec.getCreatedAt().compareTo(cutoff) >= 0) continue;
            var metas = chunks.findMetaByRecordIdAndRevision(rec.getRecordId(), rec.getRevision());
            long verified = 0L;
            long expectedStart = 0L;
            int expectedPart = 0;
            for (var meta : metas) {
              if (meta.partNo() != expectedPart || meta.startByte() != expectedStart) break;
              verified += meta.byteCount();
              expectedStart += meta.byteCount();
              expectedPart++;
            }
            if (verified > 0) {
              final long verifiedBytes = verified;
              records.transitionState(
                  rec.getRecordId(),
                  rec.getRevision(),
                  STATE_WRITING,
                  STATE_PARTIAL,
                  verifiedBytes,
                  "RECOVERED_PARTIAL");
              headOpt.ifPresent(
                  head ->
                      head.publish(
                          Math.min(head.getReservedBytes(), verifiedBytes),
                          verifiedBytes,
                          Instant.now().toString()));
            } else {
              chunks.deleteByRecordIdAndRevision(rec.getRecordId(), rec.getRevision());
              records.transitionState(
                  rec.getRecordId(),
                  rec.getRevision(),
                  STATE_WRITING,
                  STATE_ABANDONED,
                  0L,
                  "RECOVERED_ABANDONED");
            }
            recovered++;
          }
          if (recovered > 0 && headOpt.isPresent()) {
            var head = headOpt.get();
            // 若该运行再无在途 WRITING 记录，彻底清零滞留 reserved_bytes
            if (records.findByRunIdAndCaptureState(runId, STATE_WRITING).isEmpty()) {
              head.releaseAbandonedReservation(head.getReservedBytes(), Instant.now().toString());
            }
            heads.save(head);
          }
          return recovered;
        }));
  }

  /**
   * 按运行清理新证据（先使读者水位失效，再按 links → chunks → blocks → records → head 顺序删除）。
   */
  public void purgeRunEvidence(String runId) {
    if (runId == null || runId.isBlank()) return;
    tx.executeWithoutResult(
        status -> {
          heads
              .findForUpdate(runId)
              .ifPresent(
                  h -> {
                    h.bumpVersion(Instant.now().toString());
                    heads.save(h);
                  });
          records.markTombstonedByRunId(runId);
          links.deleteByRunId(runId);
          chunks.deleteByRunId(runId);
          blocks.deleteByRunId(runId);
          records.deleteByRunId(runId);
          heads.deleteByRunId(runId);
        });
  }

  private ReaderHeadEntity lockOrInitHead(String runId) {
    var existing = heads.findForUpdate(runId);
    if (existing.isPresent()) return existing.get();
    try {
      requiresNewTx.executeWithoutResult(
          ignored -> {
            if (!heads.existsById(runId)) {
              heads.save(new ReaderHeadEntity(runId, 0L, 0L, 0L, 0L, Instant.now().toString()));
            }
          });
    } catch (DataIntegrityViolationException concurrentInit) {
      // 并发初始化同一 runId 的 reader_heads 时忽略冲突，直接转入 FOR UPDATE 读取
    }
    return heads
        .findForUpdate(runId)
        .orElseThrow(() -> new IllegalStateException("无法锁定 reader_heads: " + runId));
  }


  private void persistLinksInCurrentTx(String runId, List<LinkDraft> drafts) {
    EvidenceLedgerSupport.persistLinksInCurrentTx(links, records, blocks, settings, runId, drafts);
  }

  private void notifyHeadUpdatedAfterCommit(String runId, long version) {
    if (publisher == null) return;
    if (TransactionSynchronizationManager.isSynchronizationActive()) {
      TransactionSynchronizationManager.registerSynchronization(
          new TransactionSynchronization() {
            @Override
            public void afterCommit() {
              publisher.publishEvent(new ReaderHeadUpdatedEvent(runId, version));
            }
          });
    } else {
      publisher.publishEvent(new ReaderHeadUpdatedEvent(runId, version));
    }
  }

}
