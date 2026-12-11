package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.TestJpa;
import dev.workbench.persistence.entity.SubagentLedgerEntity;
import dev.workbench.persistence.migration.LegacySchemaColumnCallback;
import dev.workbench.persistence.repository.SubagentLedgerRepository;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * M4 只读子分队账本：V23 真实 DDL 必须与 JPA 实体/仓储映射一致。
 *
 * <p>不启动完整应用上下文：Flyway 先按真实迁移建表，再由 {@link TestJpa} 只装载实体与仓储。
 * 断言未上报的估算与子分队用量保持 NULL（不得由实体或数据库默认值补 0），归属查询按运行隔离。
 */
class SubagentLedgerPersistenceTest {
  @Test
  void ledgerRowsRoundTripThroughJpaWithNullUnreportedUsage() {
    var dataSource =
        new DriverManagerDataSource(
            "jdbc:h2:mem:" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1", "sa", "");
    Flyway.configure()
        .dataSource(dataSource)
        .locations("classpath:db/migration")
        .baselineOnMigrate(true)
        .baselineVersion("0")
        .callbacks(new LegacySchemaColumnCallback())
        .load()
        .migrate();
    try (var jpa = new TestJpa(dataSource)) {
      var repository = jpa.repository(SubagentLedgerRepository.class);
      repository.save(
          new SubagentLedgerEntity(
              "ledger-jpa",
              "run-1",
              "node-1",
              "sub-1",
              "只读探索：定位排序实现",
              1,
              2,
              null,
              null,
              null,
              null,
              "COMPLETED",
              "2026-01-01T00:00:00Z"));
      repository.save(
          new SubagentLedgerEntity(
              "ledger-jpa-2",
              "run-2",
              "node-9",
              "sub-9",
              "只读探索：其它运行",
              1,
              0,
              null,
              null,
              null,
              null,
              "COMPLETED",
              "2026-01-01T00:00:01Z"));

      var rows = repository.findByRunIdOrderByCreatedAtAsc("run-1");
      assertEquals(1, rows.size());
      assertEquals(2, rows.getFirst().getToolCalls());
      // 只读子分队不产生写工具次数以外的账；未上报的用量必须是 NULL 而不是 0。
      assertNull(rows.getFirst().getParentSavedTokensEst());
      assertNull(rows.getFirst().getSubagentInputTokens());
      assertNull(rows.getFirst().getSubagentOutputTokens());
      assertNull(rows.getFirst().getSubagentCostMicros());
      assertEquals(
          1,
          repository.findByRunIdAndParentNodeIdOrderByCreatedAtAsc("run-1", "node-1").size());
      assertTrue(
          repository.findByRunIdAndParentNodeIdOrderByCreatedAtAsc("run-1", "node-9").isEmpty());
      assertTrue(repository.findByRunIdOrderByCreatedAtAsc("unknown-run").isEmpty());
    }
  }
}
