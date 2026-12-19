package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.ReaderInputOriginEntity;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import dev.workbench.store.EvidenceLedgerService;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

/** B 批 D11：真实 PostgreSQL 上验证 reader_input_origins 外键与级联清理，不使用用户数据库。 */
@EnabledIfEnvironmentVariable(named = "WORKBENCH_PG_TEST", matches = "true")
@ActiveProfiles("postgres")
@SpringBootTest(classes = WorkbenchApplication.class)
class PostgresReaderInputOriginIntegrationTest {
  @Autowired EvidenceRecordRepository records;
  @Autowired EvidenceBlockRepository blocks;
  @Autowired ReaderInputOriginRepository origins;
  @Autowired JdbcTemplate jdbc;

  @Test
  void originRowsReadAndCascadeDeleteWithTheirTargetBlockOnRealPostgres() {
    String suffix = UUID.randomUUID().toString().substring(0, 8);
    String runId = "pgr-" + suffix;
    String recId = "pg-rec-" + suffix;
    String blockId = "pg-blk-" + suffix;
    String originKey = "pgo-" + suffix;
    String now = Instant.now().toString();
    try {
      records.save(
          new EvidenceRecordEntity(
              recId, 1, runId, null, null, "att-recv", "agent-1", "main", "MODEL_CALL",
              "mc-origin", 0, "INPUT", EvidenceLedgerService.STATE_COMPLETE, "JSON",
              "RECONSTRUCTED", "v1", 80L, 80L, null, now));
      blocks.save(
          new EvidenceBlockEntity(
              recId, 1, blockId, 0, 0, "USER", "TEXT", null, null, null,
              "a".repeat(64), 0L, 40L, "COMPLETE"));
      origins.save(
          new ReaderInputOriginEntity(
              originKey, runId, recId, 1, blockId, "att-recv", "node-src", "WORKFLOW_ATTEMPT",
              "node-src", "att-src", 0, "RESULT", null, "DERIVED_FROM", 1));
      var saved = origins.findById(originKey).orElseThrow();
      assertEquals(blockId, saved.getBlockId());
      assertNull(saved.getReceiptKey());

      jdbc.update(
          "DELETE FROM evidence_blocks WHERE record_id=? AND revision=1 AND block_id=?",
          recId, blockId);
      assertTrue(origins.findById(originKey).isEmpty(), "PG 外键级联应随目标块删除来源行");
    } finally {
      jdbc.update("DELETE FROM evidence_blocks WHERE record_id=? AND revision=1", recId);
      jdbc.update("DELETE FROM evidence_records WHERE record_id=? AND revision=1", recId);
    }
  }
}
