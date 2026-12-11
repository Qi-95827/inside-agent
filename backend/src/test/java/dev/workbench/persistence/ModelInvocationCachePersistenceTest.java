package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.InvocationStatus;
import dev.workbench.domain.ModelKind;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.view.ModelData;
import java.time.Instant;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/** M4: the seven cache/prefix columns must round-trip through real JPQL, and old rows stay null. */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:model-cache-observation;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-model-cache"
    })
class ModelInvocationCachePersistenceTest {
  @Autowired InvocationRepository invocations;
  @Autowired JdbcTemplate db;

  @BeforeEach
  void clean() {
    db.update("DELETE FROM model_invocations");
    db.update("DELETE FROM runs");
    db.update("DELETE FROM tasks");
  }

  @Test
  void observationColumnsRoundTripAndUnreportedStaysNull() {
    String now = Instant.now().toString();
    db.update(
        "INSERT INTO tasks(id,goal,scenario,created_at) VALUES(?,?,?,?)",
        "task-cache",
        "cache",
        "normal",
        now);
    db.update(
        """
        INSERT INTO runs(id,task_id,status,reason,rounds,tools,elapsed_ms,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)
        """,
        "run-cache",
        "task-cache",
        "RUNNING",
        "test",
        0,
        0,
        0,
        now,
        now);

    invocations.insertModel(
        "model-cache", "run-cache", "agent-cache", ModelKind.MOCK, now);
    invocations.finishModel(
        "model-cache",
        InvocationStatus.COMPLETED,
        100,
        20,
        null,
        12,
        now,
        11,
        3,
        2,
        "VENDOR_API_DEEPSEEK",
        "c".repeat(64),
        0.75,
        2);

    ModelData row = invocations.findModelCalls("run-cache").getFirst();
    assertEquals(11, row.vendorCacheHitTokens());
    assertEquals(3, row.vendorCacheMissTokens());
    assertEquals(2, row.vendorCacheWriteTokens());
    assertEquals("VENDOR_API_DEEPSEEK", row.cacheBillingSource());
    assertEquals("c".repeat(64), row.prefixSha256());
    assertEquals(0.75, row.localPrefixHitRatio());
    assertEquals(2, row.prefixBreakBlockIndex());
    assertEquals(11, row.apiFields().get("VENDOR_CACHE_HIT_TOKENS"));
    assertEquals(0.75, row.apiFields().get("LOCAL_PREFIX_HIT_RATIO"));
  }

  @Test
  void oldFinishModelLeavesHistoricalColumnsNull() {
    String now = Instant.now().toString();
    db.update(
        "INSERT INTO tasks(id,goal,scenario,created_at) VALUES(?,?,?,?)",
        "task-old",
        "old",
        "normal",
        now);
    db.update(
        """
        INSERT INTO runs(id,task_id,status,reason,rounds,tools,elapsed_ms,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)
        """,
        "run-old",
        "task-old",
        "RUNNING",
        "test",
        0,
        0,
        0,
        now,
        now);
    invocations.insertModel("model-old", "run-old", "agent-old", ModelKind.MOCK, now);
    invocations.finishModel("model-old", InvocationStatus.COMPLETED, 1, 1, null, 1, now);

    ModelData row = invocations.findModelCalls("run-old").getFirst();
    assertNull(row.vendorCacheHitTokens());
    assertNull(row.vendorCacheMissTokens());
    assertNull(row.vendorCacheWriteTokens());
    assertNull(row.cacheBillingSource());
    assertNull(row.prefixSha256());
    assertNull(row.localPrefixHitRatio());
    assertNull(row.prefixBreakBlockIndex());
  }
}
