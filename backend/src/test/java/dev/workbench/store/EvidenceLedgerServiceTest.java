package dev.workbench.store;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedBlock;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedOrigin;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.Scope;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceChunkRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.ReaderHeadRepository;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import dev.workbench.store.EvidenceLedgerService.BlockDraft;
import dev.workbench.store.EvidenceLedgerService.LinkDraft;
import dev.workbench.store.EvidenceLedgerService.PublishRequest;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * A1 存储边界与并发交付断言（01 §3–4）：
 * 覆盖两写者争最后额度、分片中断仅发布连续前缀、同值幂等/异值冲突、重复发布不重复结转、
 * UTF-8 多字节码点边界与不可前进异常、结构配额保护、滞留回收、清理及旧 JSON 读者兼容性。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a1_ledger_test;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-a1-ledger",
      "workbench.model.allow-mock-runs=true"
    })
class EvidenceLedgerServiceTest {
  @Autowired EvidenceLedgerService ledger;
  @Autowired EvidenceCaptureSettings settings;
  @Autowired EvidenceRecordRepository recordRepo;
  @Autowired EvidenceBlockRepository blockRepo;
  @Autowired EvidenceChunkRepository chunkRepo;
  @Autowired EvidenceLinkRepository linkRepo;
  @Autowired ReaderHeadRepository headRepo;
  @Autowired ReaderInputOriginRepository inputOrigins;
  @Autowired JdbcTemplate jdbc;
  @Autowired ObjectMapper json;

  @AfterEach
  void restoreSettings() {
    settings.setCaptureEnabled(true);
    settings.setReaderEnabled(true);
    settings.setMaxRecordBytes(8L * 1024 * 1024);
    settings.setMaxRunContentBytes(64L * 1024 * 1024);
    settings.setMaxRunStructureBytes(16L * 1024 * 1024);
    settings.setChunkMaxBytes(64 * 1024);
  }

  @Test
  void twoConcurrentWritersContendingFinalQuotaRespectRunLimitWithoutLeak() throws Exception {
    String runId = UUID.randomUUID().toString();
    settings.setMaxRunContentBytes(100L);
    settings.setChunkMaxBytes(32);

    String payloadA = "A".repeat(70);
    String payloadB = "B".repeat(70);

    var gate = new CountDownLatch(1);
    var pool = Executors.newFixedThreadPool(2);
    try {
      Future<EvidenceLedgerService.PublishedRecord> f1 =
          pool.submit(
              () -> {
                assertTrue(gate.await(5, TimeUnit.SECONDS));
                return ledger
                    .captureAndPublish(simpleRequest(runId, "MODEL_CALL", "m1", "OUTPUT", payloadA))
                    .orElseThrow();
              });
      Future<EvidenceLedgerService.PublishedRecord> f2 =
          pool.submit(
              () -> {
                assertTrue(gate.await(5, TimeUnit.SECONDS));
                return ledger
                    .captureAndPublish(simpleRequest(runId, "MODEL_CALL", "m2", "OUTPUT", payloadB))
                    .orElseThrow();
              });
      gate.countDown();
      var r1 = f1.get(10, TimeUnit.SECONDS);
      var r2 = f2.get(10, TimeUnit.SECONDS);

      long totalStored = r1.storedBytes() + r2.storedBytes();
      assertEquals(100L, totalStored, "两写者合计发布字节不得超过运行剩余总配额 100");
      assertTrue(
          ("COMPLETE".equals(r1.captureState()) && "PARTIAL".equals(r2.captureState()))
              || ("PARTIAL".equals(r1.captureState()) && "COMPLETE".equals(r2.captureState())),
          "必有一个写者完整写完 70 字节，另一个按剩余 30 字节裁成 PARTIAL");
      var partial = "PARTIAL".equals(r1.captureState()) ? r1 : r2;
      assertEquals("CONTENT_QUOTA_EXCEEDED", partial.gapCode());

      var head = headRepo.findById(runId).orElseThrow();
      assertEquals(0L, head.getReservedBytes(), "发布结束后在途预留必须归零");
      assertEquals(100L, head.getPublishedBytes());
      assertEquals(2L, head.getEvidenceVersion());
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void chunkGapPublishesVerifiedPrefixAndIdempotentOrConflictingChunkAndRepeatFinalizeAreHandled() {
    String runId = UUID.randomUUID().toString();
    settings.setChunkMaxBytes(16);
    String text = "0123456789abcdef" + "ghijklmnopqrstuv" + "wxyz0123456789AB";
    var req = simpleRequest(runId, "TOOL_CALL", "tc-gap", "RESULT", text);
    var reservation = ledger.reserveForWriting(req);
    var slices = Utf8CodepointChunker.chunkAll(reservation.contentToWrite(), 16);
    assertEquals(3, slices.size());

    // 写入 part 0，跳过 part 1，写入 part 2
    var s0 = slices.get(0);
    var s2 = slices.get(2);
    ledger.writeChunk(
        reservation.recordId(),
        reservation.revision(),
        s0.partNo(),
        s0.startByte(),
        s0.byteCount(),
        s0.content(),
        s0.checksum());
    // 同校验和重复写 part 0 必须幂等
    ledger.writeChunk(
        reservation.recordId(),
        reservation.revision(),
        s0.partNo(),
        s0.startByte(),
        s0.byteCount(),
        s0.content(),
        s0.checksum());
    // 异校验和重复写 part 0 必须中止抛错
    assertThrows(
        EvidenceLedgerService.ChunkConflictException.class,
        () ->
            ledger.writeChunk(
                reservation.recordId(),
                reservation.revision(),
                s0.partNo(),
                s0.startByte(),
                s0.byteCount(),
                "TAMPERED01234567",
                Utf8CodepointChunker.sha256Utf8("TAMPERED01234567")));

    ledger.writeChunk(
        reservation.recordId(),
        reservation.revision(),
        s2.partNo(),
        s2.startByte(),
        s2.byteCount(),
        s2.content(),
        s2.checksum());

    var published = ledger.finalizeRecord(runId, reservation, List.of(), false);
    assertEquals("PARTIAL", published.captureState());
    assertEquals("CHUNK_GAP", published.gapCode());
    assertEquals(16L, published.storedBytes(), "缺片后只应发布连续前缀 16 字节");

    var sliceRead =
        ledger.readContentSlice(runId, reservation.recordId(), reservation.revision(), 0L, 1024);
    assertEquals(s0.content(), sliceRead.text(), "读取端不得跨缺片空洞拼接 part 2");
    assertEquals(16L, sliceRead.endByte());

    // 重复调用 finalizeRecord 绝不重复扣减或递增 evidence_version
    var headBeforeRepeat = headRepo.findById(runId).orElseThrow();
    var repeated = ledger.finalizeRecord(runId, reservation, List.of(), false);
    var headAfterRepeat = headRepo.findById(runId).orElseThrow();
    assertEquals(published.storedBytes(), repeated.storedBytes());
    assertEquals(headBeforeRepeat.getPublishedBytes(), headAfterRepeat.getPublishedBytes());
    assertEquals(headBeforeRepeat.getEvidenceVersion(), headAfterRepeat.getEvidenceVersion());
  }

  @Test
  void multibyteUtf8ChunkingReassemblesLosslesslyAndTinyMaxBytesThrowsCannotAdvance() {
    String runId = UUID.randomUUID().toString();
    settings.setChunkMaxBytes(16);
    // 混排 4 字节 emoji 🚀、3 字节中文与 1 字节 ASCII，确保任何切分点都不撕裂码点
    String text = "核心🚀链路测试ABCDE🎉中文与Emoji混排边界校验XYZ🚀123456";
    var pub =
        ledger
            .captureAndPublish(simpleRequest(runId, "MODEL_CALL", "m-utf8", "INPUT", text))
            .orElseThrow();
    assertEquals("COMPLETE", pub.captureState());

    long totalStored = pub.storedBytes();
    assertEquals(text.getBytes(StandardCharsets.UTF_8).length, totalStored);

    // 逐段 5 字节窗口顺读（足以容纳任意单个 4 字节码点）应无损还原原文
    StringBuilder reassembled = new StringBuilder();
    long cursor = 0L;
    while (true) {
      var s = ledger.readContentSlice(runId, pub.recordId(), pub.revision(), cursor, 5);
      reassembled.append(s.text());
      cursor = s.endByte();
      if (s.atStoredEnd()) break;
    }
    assertEquals(text, reassembled.toString());

    // 在 3 字节中文起始位置传入 maxBytes=2，码点无法推进，必须抛出 422 语义异常
    assertThrows(
        Utf8CodepointChunker.SliceCannotAdvanceException.class,
        () -> ledger.readContentSlice(runId, pub.recordId(), pub.revision(), 0L, 2));
  }

  @Test
  void structureQuotaPreservesRecordMetadataAndRecoveryAndPurgeWorkAsSpecified() {
    String runId = UUID.randomUUID().toString();
    settings.setMaxRunStructureBytes(100L);
    var blocks =
        List.of(
            new BlockDraft(
                0, 0, "USER", "TEXT", null, null, null, "abcd", 0L, 10L, "COMPLETE"));
    var req =
        new PublishRequest(
            runId,
            null,
            null,
            null,
            "agent-1",
            "main",
            "MODEL_CALL",
            "m-struct",
            0,
            "INPUT",
            "JSON",
            "RECONSTRUCTED",
            "hello world",
            null,
            blocks,
            List.of());
    var pub = ledger.captureAndPublish(req).orElseThrow();
    assertEquals("STRUCTURE_QUOTA_EXCEEDED", pub.gapCode());
    assertTrue(pub.blocks().isEmpty(), "结构配额超限时应丢弃超额结构明细并先保记录本身");

    // 模拟滞留 WRITING 残片（createdAt 设在更早时间窗口后回收）
    settings.setMaxRunStructureBytes(16L * 1024 * 1024);
    var writing = ledger.reserveForWriting(simpleRequest(runId, "TOOL_CALL", "t-stale", "RESULT", "abc"));
    assertEquals("WRITING", recordRepo.findByRunIdAndRecordIdAndRevision(runId, writing.recordId(), writing.revision()).orElseThrow().getCaptureState());
    assertThrows(
        IllegalStateException.class,
        () -> ledger.readContentSlice(runId, writing.recordId(), writing.revision(), 0L, 64),
        "WRITING 未发布记录不可读取正文切片");

    int recovered = ledger.recoverStaleWritingRecords(runId, Instant.now().plusSeconds(10));
    assertEquals(1, recovered);
    assertEquals(0L, headRepo.findById(runId).orElseThrow().getReservedBytes());

    // 验证运行清理顺序删除 5 张表
    ledger.purgeRunEvidence(runId);
    assertTrue(recordRepo.findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(runId).isEmpty());
    assertTrue(blockRepo.findByRunId(runId).isEmpty());
    assertTrue(linkRepo.findByRunId(runId).isEmpty());
    assertTrue(headRepo.findById(runId).isEmpty());
  }

  @Test
  void legacyPromptMessageJsonWithoutBlocksRemainsCompatibleWithNewSchema() throws Exception {
    String legacyJson =
        "[{\"role\":\"USER\",\"name\":null,\"content\":\"hello\",\"charCount\":5}]";
    List<GlassboxModels.PromptMessage> parsed =
        json.readValue(
            legacyJson,
            new com.fasterxml.jackson.core.type.TypeReference<
                List<GlassboxModels.PromptMessage>>() {});
    assertEquals(1, parsed.size());
    assertTrue(parsed.getFirst().blocks().isEmpty());

    var withBlocks =
        new GlassboxModels.PromptMessage(
            "TOOL",
            "read_authorized_file",
            "ok",
            2,
            List.of(
                new GlassboxModels.PromptBlockRef(
                    0, "TOOL_RESULT", "req-1", "p7", "tool-1", "VERIFIED", null)));
    String serialized = json.writeValueAsString(List.of(withBlocks));
    assertTrue(serialized.contains("\"sourceToolCallId\":\"tool-1\""));
  }

  @Test
  void captureDisabledSkipsEvidencePersistenceCleanly() {
    String runId = UUID.randomUUID().toString();
    settings.setCaptureEnabled(false);
    var res =
        ledger.captureAndPublish(
            simpleRequest(runId, "MODEL_CALL", "m-disabled", "INPUT", "payload"));
    assertTrue(res.isEmpty(), "captureEnabled=false 时应优雅降级为不写证据账本");
    assertTrue(recordRepo.findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(runId).isEmpty());
    assertTrue(headRepo.findById(runId).isEmpty());
  }

  @Test
  void explainPlanUsesChunkAndRelationIndexesRatherThanFullTableScan() {
    String runId = UUID.randomUUID().toString();
    settings.setChunkMaxBytes(32);
    var pub =
        ledger
            .captureAndPublish(
                simpleRequest(
                    runId,
                    "MODEL_CALL",
                    "m-plan",
                    "INPUT",
                    "{\"text\":\"" + "x".repeat(120) + "\"}"))
            .orElseThrow();

    String metaPlan =
        jdbc.queryForObject(
            "EXPLAIN ANALYZE SELECT part_no, start_byte, byte_count, checksum "
                + "FROM evidence_chunks WHERE record_id = ? AND revision = ? ORDER BY part_no ASC",
            String.class,
            pub.recordId(),
            pub.revision());
    assertNotNull(metaPlan);
    assertFalse(
        metaPlan.contains("evidence_chunks.tableScan"),
        "分片元信息查询不应退化为全表扫描：" + metaPlan);
    assertFalse(
        metaPlan.toUpperCase().contains("CONTENT"),
        "分片元信息查询 SQL 不应访问 content 列：" + metaPlan);

    String offsetPlan =
        jdbc.queryForObject(
            "EXPLAIN ANALYZE SELECT record_id, revision, part_no, start_byte, byte_count, checksum, content "
                + "FROM evidence_chunks WHERE record_id = ? AND revision = ? AND start_byte <= ? "
                + "ORDER BY start_byte DESC FETCH FIRST 1 ROWS ONLY",
            String.class,
            pub.recordId(),
            pub.revision(),
            64L);
    assertNotNull(offsetPlan);
    assertFalse(
        offsetPlan.contains("evidence_chunks.tableScan"),
        "分片按字节偏移定位应命中索引而非全表扫描：" + offsetPlan);

    String linkPlan =
        jdbc.queryForObject(
            "EXPLAIN ANALYZE SELECT link_id FROM evidence_links "
                + "WHERE from_record_id = ? AND from_revision = ?",
            String.class,
            pub.recordId(),
            pub.revision());
    assertNotNull(linkPlan);
    assertFalse(
        linkPlan.contains("evidence_links.tableScan"),
        "关联查询应命中前缀/主索引而非全表扫描：" + linkPlan);

    String blockPlan =
        jdbc.queryForObject(
            "EXPLAIN ANALYZE SELECT block_id FROM evidence_blocks WHERE source_tool_call_id = ?",
            String.class,
            "t-nonexistent");
    assertNotNull(blockPlan);
    assertFalse(
        blockPlan.contains("evidence_blocks.tableScan"),
        "工具来源块反查应命中索引而非全表扫描：" + blockPlan);
  }

  @Test
  void conservativelySavesOnlyLocatedInputOriginForTheSameAttempt() {
    String runId = UUID.randomUUID().toString();
    var scope = new Scope(runId, null, "node-src", "att-recv", "agent-1", "main");
    String payload = "{\"messages\":[{\"role\":\"USER\",\"blocks\":[{\"blockKind\":\"TEXT\",\"text\":\"goal\"}]}]}";
    long bytes = Utf8CodepointChunker.utf8LengthLong(payload);
    var block =
        new CapturedBlock(
            0, 0, "USER", "TEXT", null, null, null,
            Utf8CodepointChunker.sha256Utf8(payload), 0L, bytes, "COMPLETE");
    var origin =
        new CapturedOrigin(
            0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src",
            "RESULT", null, "DERIVED_FROM", 1);
    var evidence =
        new ModelDeliveryEvidence(
            new Dispatch(new ModelHandle(scope, "m-origin-1"), 0),
            "JSON", "RECONSTRUCTED", payload, null, List.of(block), List.of(origin));
    ledger.recordModelInputEvidence(scope, evidence, List.of());
    var rows = inputOrigins.findByRunIdOrderByOriginKeyAsc(runId);
    assertEquals(1, rows.size());
    var row = rows.getFirst();
    assertEquals("att-recv", row.getReceiverAttemptId());
    assertEquals("node-src", row.getDependencyNodeId());
    assertEquals("DERIVED_FROM", row.getRelationKind());
    assertEquals("RESULT", row.getFieldKind());
    assertEquals(
        EvidenceLedgerService.inputOriginKey(
            runId, row.getRecordId(), row.getRevision(), row.getBlockId(), "att-recv",
            "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src", 0, "RESULT", 1),
        row.getOriginKey());

    // 另一个接收尝试不能借用本次 attempt 的候选；未定位/错误角色也不写入。
    var wrongAttempt =
        new CapturedOrigin(
            0, 0, 0, "att-other", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src",
            "RESULT", null, "DERIVED_FROM", 1);
    ledger.recordModelInputEvidence(
        scope,
        new ModelDeliveryEvidence(
            new Dispatch(new ModelHandle(scope, "m-origin-2"), 0),
            "JSON", "RECONSTRUCTED", payload, null, List.of(block), List.of(wrongAttempt)),
        List.of());
    assertEquals(1, inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).size());
  }

  @Test
  void inputOriginQuotaOmitsTheWholeGroupWhenOneBlockExceedsSixtyFourCandidates() {
    String runId = UUID.randomUUID().toString();
    String content = "{\"messages\":[]}";
    long bytes = Utf8CodepointChunker.utf8LengthLong(content);
    var draft =
        new BlockDraft(
            0, 0, "USER", "TEXT", null, null, null,
            Utf8CodepointChunker.sha256Utf8(content), 0L, bytes, "COMPLETE");
    var published =
        ledger
            .captureAndPublish(
                new PublishRequest(
                    runId, null, null, null, "agent-1", "main", "MODEL_CALL", "mc-quota",
                    0, "INPUT", "JSON", "RECONSTRUCTED", content, null, List.of(draft),
                    new ArrayList<LinkDraft>()))
            .orElseThrow();
    var blockByPos = new java.util.LinkedHashMap<String, dev.workbench.persistence.entity.EvidenceBlockEntity>();
    for (var block : published.blocks())
      blockByPos.put(block.getMessageIndex() + ":" + block.getBlockIndex(), block);
    var scope = new Scope(runId, null, "node-src", "att-recv", "agent-1", "main");
    var tooMany = new ArrayList<CapturedOrigin>();
    for (int i = 0; i < 65; i++) {
      tooMany.add(
          new CapturedOrigin(
              0, 0, i, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src-" + i,
              "RESULT", null, "DERIVED_FROM", 1));
    }
    ledger.persistInputOrigins(scope, published, blockByPos, tooMany);
    assertTrue(inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).isEmpty());

    ledger.persistInputOrigins(scope, published, blockByPos, tooMany.subList(0, 64));
    assertEquals(64, inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).size());

    // 总候选超过 256（分散在不同消息位置、单块未超 64）同样整组省略。
    var tooManyAcrossBlocks = new ArrayList<CapturedOrigin>();
    for (int i = 0; i < 257; i++) {
      tooManyAcrossBlocks.add(
          new CapturedOrigin(
              i, 0, i, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src-total-" + i,
              "RESULT", null, "DERIVED_FROM", 1));
    }
    ledger.persistInputOrigins(scope, published, blockByPos, tooManyAcrossBlocks);
    assertEquals(64, inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).size());

    // 同键但 receipt_key 不同：按 01 §3 撤掉争议绑定并在同修订保留 CONFLICT 标记（receipt_key 置空）。
    var firstReceipt =
        new CapturedOrigin(
            0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src-receipt",
            "RESULT", "receipt-original", "DERIVED_FROM", 1);
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(firstReceipt));
    var original =
        inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).stream()
            .filter(r -> "receipt-original".equals(r.getReceiptKey()))
            .findFirst()
            .orElseThrow();
    var conflictingReceipt =
        new CapturedOrigin(
            0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src-receipt",
            "RESULT", "receipt-other", "DERIVED_FROM", 1);
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(conflictingReceipt));
    var revoked = inputOrigins.findById(original.getOriginKey()).orElseThrow();
    assertEquals("CONFLICT", revoked.getRelationKind());
    assertNull(revoked.getReceiptKey());
    assertEquals(65, inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).size());
  }

  @Test
  void inputOriginSameBatchABAAndCrossBatchConflictRevokeBindingPermanently() {
    String runId = UUID.randomUUID().toString();
    String content = "{\"messages\":[]}";
    long bytes = Utf8CodepointChunker.utf8LengthLong(content);
    var draft =
        new BlockDraft(
            0, 0, "USER", "TEXT", null, null, null,
            Utf8CodepointChunker.sha256Utf8(content), 0L, bytes, "COMPLETE");
    var published =
        ledger
            .captureAndPublish(
                new PublishRequest(
                    runId, null, null, null, "agent-1", "main", "MODEL_CALL", "mc-aba",
                    0, "INPUT", "JSON", "RECONSTRUCTED", content, null, List.of(draft),
                    new ArrayList<LinkDraft>()))
            .orElseThrow();
    var blockByPos = new java.util.LinkedHashMap<String, dev.workbench.persistence.entity.EvidenceBlockEntity>();
    for (var block : published.blocks())
      blockByPos.put(block.getMessageIndex() + ":" + block.getBlockIndex(), block);
    var scope = new Scope(runId, null, "node-src", "att-recv", "agent-1", "main");

    // 1) 同批 A/B/A：第 2 条发现冲突后锁定键，第 3 条 A 绝不得恢复 DERIVED_FROM。
    var sameBatchA =
        new CapturedOrigin(
            0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-aba",
            "RESULT", "receipt-a", "DERIVED_FROM", 1);
    var sameBatchB =
        new CapturedOrigin(
            0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-aba",
            "RESULT", "receipt-b", "DERIVED_FROM", 1);
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(sameBatchA, sameBatchB, sameBatchA));
    var abaRows = inputOrigins.findByRunIdOrderByOriginKeyAsc(runId);
    assertEquals(1, abaRows.size());
    assertEquals("CONFLICT", abaRows.getFirst().getRelationKind());
    assertNull(abaRows.getFirst().getReceiptKey());

    // 2) 跨批：先落库正常 DERIVED_FROM（r1）→ 重复同载幂等 → 写异载（r2）撤回为 CONFLICT → 再写原 r1 仍保持 CONFLICT。
    var crossA =
        new CapturedOrigin(
            0, 0, 1, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-cross",
            "RESULT", "r1", "DERIVED_FROM", 1);
    var crossB =
        new CapturedOrigin(
            0, 0, 1, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-cross",
            "RESULT", "r2", "DERIVED_FROM", 1);
    String crossKey =
        EvidenceLedgerService.inputOriginKey(
            runId, published.recordId(), published.revision(), published.blocks().getFirst().getBlockId(),
            "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-cross", 1, "RESULT", 1);
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(crossA));
    var first = inputOrigins.findById(crossKey).orElseThrow();
    assertEquals("DERIVED_FROM", first.getRelationKind());
    assertEquals("r1", first.getReceiptKey());

    // 同键同载幂等
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(crossA));
    var idempotent = inputOrigins.findById(crossKey).orElseThrow();
    assertEquals("DERIVED_FROM", idempotent.getRelationKind());
    assertEquals("r1", idempotent.getReceiptKey());

    // 同键异载撤回争议绑定并标记 CONFLICT
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(crossB));
    var conflict = inputOrigins.findById(crossKey).orElseThrow();
    assertEquals("CONFLICT", conflict.getRelationKind());
    assertNull(conflict.getReceiptKey());

    // 再次写回原 A 仍永久保持 CONFLICT
    ledger.persistInputOrigins(scope, published, blockByPos, List.of(crossA));
    var stillConflict = inputOrigins.findById(crossKey).orElseThrow();
    assertEquals("CONFLICT", stillConflict.getRelationKind());
    assertNull(stillConflict.getReceiptKey());
  }

  @Test
  void persistsTypedEvidenceAndToolReferenceOriginsButRejectsMislabeledSources() {
    String runId = UUID.randomUUID().toString();
    var scope = new Scope(runId, null, "node-src", "att-recv", "agent-1", "main");
    String payload = "{\"messages\":[{\"role\":\"USER\",\"blocks\":[{\"blockKind\":\"TEXT\",\"text\":\"goal\"}]}]}";
    long bytes = Utf8CodepointChunker.utf8LengthLong(payload);
    var block =
        new CapturedBlock(
            0, 0, "USER", "TEXT", null, null, null,
            Utf8CodepointChunker.sha256Utf8(payload), 0L, bytes, "COMPLETE");
    String toolCallId = UUID.randomUUID().toString();
    var origins =
        List.of(
            new CapturedOrigin(0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src", "RESULT", null, "DERIVED_FROM", 1),
            new CapturedOrigin(0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src", "EVIDENCE", null, "DERIVED_FROM", 1),
            new CapturedOrigin(0, 0, 0, "att-recv", "node-src", "TOOL_CALL", "node-src", toolCallId, "TOOL_EVIDENCE", null, "DERIVED_FROM", 1),
            // 以下三条必须被拒绝：TOOL_EVIDENCE 却报文本来源、TOOL_CALL 却指向别的节点、别的接收尝试。
            new CapturedOrigin(0, 0, 0, "att-recv", "node-src", "WORKFLOW_ATTEMPT", "node-src", "att-src", "TOOL_EVIDENCE", null, "DERIVED_FROM", 1),
            new CapturedOrigin(0, 0, 0, "att-recv", "node-src", "TOOL_CALL", "node-other", UUID.randomUUID().toString(), "TOOL_EVIDENCE", null, "DERIVED_FROM", 1),
            new CapturedOrigin(0, 0, 0, "att-other", "node-src", "TOOL_CALL", "node-src", toolCallId, "TOOL_EVIDENCE", null, "DERIVED_FROM", 1));
    var evidence =
        new ModelDeliveryEvidence(
            new Dispatch(new ModelHandle(scope, "m-origin-typed"), 0),
            "JSON", "RECONSTRUCTED", payload, null, List.of(block), origins);
    ledger.recordModelInputEvidence(scope, evidence, List.of());
    var rows = inputOrigins.findByRunIdOrderByOriginKeyAsc(runId);
    assertEquals(3, rows.size(), "只保存 RESULT、EVIDENCE 与身份一致的 TOOL_EVIDENCE");
    var byField = new java.util.LinkedHashMap<String, dev.workbench.persistence.entity.ReaderInputOriginEntity>();
    for (var row : rows) byField.put(row.getFieldKind(), row);
    assertEquals("WORKFLOW_ATTEMPT", byField.get("RESULT").getSourceKind());
    assertEquals("att-src", byField.get("RESULT").getSourceExecutionId());
    assertEquals("att-src", byField.get("EVIDENCE").getSourceExecutionId());
    var toolRef = byField.get("TOOL_EVIDENCE");
    assertEquals("TOOL_CALL", toolRef.getSourceKind());
    assertEquals("node-src", toolRef.getSourceNodeId());
    assertEquals(toolCallId, toolRef.getSourceExecutionId());
    assertEquals(0, toolRef.getInputOrdinal());
    assertEquals("DERIVED_FROM", toolRef.getRelationKind());
    assertEquals(
        EvidenceLedgerService.inputOriginKey(
            runId, toolRef.getRecordId(), toolRef.getRevision(), toolRef.getBlockId(),
            "att-recv", "node-src", "TOOL_CALL", "node-src", toolCallId, 0, "TOOL_EVIDENCE", 1),
        toolRef.getOriginKey());
  }

  private static PublishRequest simpleRequest(
      String runId, String sourceKind, String sourceId, String direction, String content) {
    long bytes = Utf8CodepointChunker.utf8LengthLong(content);
    var blocks =
        List.of(
            new BlockDraft(
                0,
                0,
                "ASSISTANT",
                "TEXT",
                null,
                null,
                null,
                Utf8CodepointChunker.sha256Utf8(content),
                0L,
                bytes,
                "COMPLETE"));
    return new PublishRequest(
        runId,
        null,
        null,
        null,
        "agent-1",
        "main",
        sourceKind,
        sourceId,
        0,
        direction,
        "TEXT",
        "CAPTURED",
        content,
        null,
        blocks,
        new ArrayList<LinkDraft>());
  }
}
