package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.persistence.migration.LegacySchemaColumnCallback;
import java.sql.DriverManager;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.MigrationVersion;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * 逐段升级：只升级新增段（H2 V18→V22 / PG V8→V12），旧行必须保留且新约束立即生效。
 *
 * <p>PG 用例在独立 schema 中执行，绝不触碰 {@code public} 或既有数据。
 */
class SchemaSegmentUpgradeTest {
  private static JdbcTemplate h2(String name) {
    String url = "jdbc:h2:mem:" + name + "-" + UUID.randomUUID() + ";DB_CLOSE_DELAY=-1";
    return new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
  }

  private static Flyway h2Flyway(JdbcTemplate db, String target) {
    return Flyway.configure()
        .dataSource(db.getDataSource())
        .locations("classpath:db/migration")
        .baselineOnMigrate(true)
        .baselineVersion("0")
        .target(MigrationVersion.fromVersion(target))
        .callbacks(new LegacySchemaColumnCallback())
        .load();
  }

  @Test
  void h2UpgradeFromV18StepsThroughEveryStationAndKeepsLegacyRows() {
    var db = h2("segment-h2");
    h2Flyway(db, "18").migrate();
    db.update(
        "INSERT INTO workflow_plan_controls(run_id, execution_mode, breakpoints_json, updated_at)"
            + " VALUES (?,?,?,?)",
        "legacy-run-1",
        "STEP_TEACHING",
        "[]",
        "2026-01-01T00:00:00Z");

    db.update(
        "INSERT INTO tasks(id, goal, scenario, created_at, model_mode, write_enabled,"
            + " memory_enabled, constraints_json, acceptance_json, entry_kind,"
            + " file_scopes_json, locale) VALUES"
            + " ('legacy-task-m3','legacy goal','NORMAL','2026-01-01T00:00:00Z','mock',false,"
            + " false,'[]','[]','GENERAL','[]','zh-CN')");

    for (String target : java.util.List.of("19", "20", "21", "22")) {
      h2Flyway(db, target).migrate();
      assertEquals(
          1,
          db.queryForObject(
              "SELECT COUNT(*) FROM workflow_plan_controls WHERE run_id = 'legacy-run-1'",
              Integer.class),
          "每站升级都不得删除既有运行控制行，停在 V" + target);
      switch (target) {
        case "19" -> {
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS"
                      + " WHERE TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='PRIVATE_AGENTS'"
                      + " AND COLUMN_NAME='SPEC_PROTOCOL' AND IS_NULLABLE='NO'",
                  Integer.class),
              "V19 必须补齐私有 Agent 规格列并保持非空");
        }
        case "20" -> {
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES"
                      + " WHERE TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='WORKFLOW_BLUEPRINTS'",
                  Integer.class),
              "V20 必须建立蓝图主表");
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS"
                      + " WHERE TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='WORKFLOW_BLUEPRINTS'"
                      + " AND CONSTRAINT_TYPE='PRIMARY KEY'",
                  Integer.class),
              "V20 蓝图主键必须生效");
          db.update(
              "INSERT INTO workflow_blueprints(id, owner_scope_key, name, status,"
                  + " current_version, draft_graph_json, draft_sha256, created_at, updated_at)"
                  + " VALUES ('bp-constraint','owner','x','DRAFT',0,'{}','sha','now','now')");
          assertThrows(
              DataAccessException.class,
              () ->
                  db.update(
                      "INSERT INTO workflow_blueprint_versions(blueprint_id, version,"
                          + " required_scope, max_attempts, graph_sha256, snapshot_json, created_at)"
                          + " VALUES ('bp-constraint',1,'TEXT_ONLY',3,'g','{}','now')"),
              "V20 的 max_attempts 1..2 约束必须拒绝 3");
        }
        case "21" -> {
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES"
                      + " WHERE TABLE_SCHEMA='PUBLIC'"
                      + " AND TABLE_NAME='WORKFLOW_HANDOFF_CONTEXT_ATTRIBUTIONS'",
                  Integer.class),
              "V21 必须建立归因表");
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS"
                      + " WHERE TABLE_SCHEMA='PUBLIC'"
                      + " AND TABLE_NAME='WORKFLOW_HANDOFF_CONTEXT_ATTRIBUTIONS'"
                      + " AND COLUMN_NAME='ATTRIBUTION_STATUS'",
                  Integer.class),
              "V21 必须补齐归因状态列");
          assertThrows(
              DataAccessException.class,
              () ->
                  db.update(
                      "INSERT INTO workflow_handoff_context_attributions(receiver_attempt_id,"
                          + " dependency_node_id, run_id, attribution_status, raw_chars,"
                          + " injected_chars, created_at, updated_at)"
                          + " VALUES ('r','d','run','BROKEN',1,0,'now','now')"),
              "V21 的归因状态 CHECK 必须拒绝未知值");
        }
        case "22" -> {
          assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS"
                      + " WHERE TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='TASKS'"
                      + " AND COLUMN_NAME='RUNTIME_RAG_ENABLED' AND IS_NULLABLE='NO'",
                  Integer.class),
              "V22 必须补齐运行期 RAG 授权列并保持非空");
          assertEquals(
              Boolean.FALSE,
              db.queryForObject(
                  "SELECT runtime_rag_enabled FROM tasks WHERE id='legacy-task-m3'",
                  Boolean.class),
              "历史任务升级后必须默认关闭运行期向量检索");
          db.update("UPDATE tasks SET runtime_rag_enabled=TRUE WHERE id='legacy-task-m3'");
          assertEquals(
              Boolean.TRUE,
              db.queryForObject(
                  "SELECT runtime_rag_enabled FROM tasks WHERE id='legacy-task-m3'",
                  Boolean.class),
              "新任务必须可持久化显式 true");
        }
        default -> throw new IllegalStateException(target);
      }
    }
    assertThrows(
        DataAccessException.class,
        () ->
            db.update(
                "INSERT INTO workflow_plan_controls(run_id, execution_mode, breakpoints_json, updated_at)"
                    + " VALUES (?,?,?,?)",
                "legacy-run-1",
                "PARALLEL",
                "[]",
                "2026-01-02T00:00:00Z"),
        "主键约束必须在新旧版本都生效");
  }

  @Test
  @EnabledIfEnvironmentVariable(named = "WORKBENCH_PG_TEST", matches = "true")
  void postgresUpgradeFromV8KeepsLegacyRowsInIsolatedSchema() throws Exception {
    String url =
        System.getenv()
            .getOrDefault("WORKBENCH_PG_URL", "jdbc:postgresql://127.0.0.1:5432/workbench");
    String user = System.getenv().getOrDefault("WORKBENCH_PG_USER", "workbench");
    String password = System.getenv().getOrDefault("WORKBENCH_PG_PASSWORD", "workbench");
    String schema = "segment_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    var dataSource = new DriverManagerDataSource(url, user, password);
    Flyway.configure()
        .dataSource(dataSource)
        .locations("classpath:db/migration-pg")
        .schemas(schema)
        .defaultSchema(schema)
        .cleanDisabled(false)
        .target(MigrationVersion.fromVersion("8"))
        .load()
        .migrate();
    var db = new JdbcTemplate(dataSource);
    db.update(
        "INSERT INTO " + schema + ".workflow_plan_controls(run_id, execution_mode,"
            + " breakpoints_json, updated_at) VALUES (?,?,?,?)",
        "legacy-pg-run",
        "STEP_TEACHING",
        "[]",
        "2026-01-01T00:00:00Z");
    db.update(
        "INSERT INTO " + schema + ".tasks(id, goal, scenario, created_at, model_mode,"
            + " write_enabled, memory_enabled, constraints_json, acceptance_json, entry_kind,"
            + " file_scopes_json, locale) VALUES"
            + " ('legacy-pg-task-m3','legacy goal','NORMAL','2026-01-01T00:00:00Z','mock',"
            + " false,false,'[]','[]','GENERAL','[]','zh-CN')");
    try {
      for (String target : java.util.List.of("9", "10", "11", "12")) {
        Flyway.configure()
            .dataSource(dataSource)
            .locations("classpath:db/migration-pg")
            .schemas(schema)
            .defaultSchema(schema)
            .target(MigrationVersion.fromVersion(target))
            .load()
            .migrate();
        assertEquals(
            1,
            db.queryForObject(
                "SELECT COUNT(*) FROM " + schema + ".workflow_plan_controls"
                    + " WHERE run_id = 'legacy-pg-run'",
                Integer.class),
            "每站升级都必须保留既有行，停在 V" + target);
        switch (target) {
          case "9" -> assertEquals(
              1,
              db.queryForObject(
                  "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = ?"
                      + " AND table_name = 'private_agents' AND column_name = 'spec_protocol'"
                      + " AND is_nullable = 'NO'",
                  Integer.class,
                  schema),
              "PG V9 必须补齐私有 Agent 规格列");
          case "10" -> {
            assertEquals(
                1,
                db.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ?"
                        + " AND table_name = 'workflow_blueprints'",
                    Integer.class,
                    schema),
                "PG V10 必须建立蓝图主表");
            db.update(
                "INSERT INTO " + schema + ".workflow_blueprints(id, owner_scope_key, name,"
                    + " status, current_version, draft_graph_json, draft_sha256, created_at,"
                    + " updated_at) VALUES ('bp-constraint','owner','x','DRAFT',0,'{}','sha',"
                    + "'now','now')");
            assertThrows(
                DataAccessException.class,
                () ->
                    db.update(
                        "INSERT INTO " + schema + ".workflow_blueprint_versions(blueprint_id,"
                            + " version, required_scope, max_attempts, graph_sha256,"
                            + " snapshot_json, created_at) VALUES"
                            + " ('bp-constraint',1,'TEXT_ONLY',3,'g','{}','now')"),
                "PG V10 的 max_attempts 1..2 约束必须拒绝 3");
          }
          case "11" -> {
            assertEquals(
                1,
                db.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = ?"
                        + " AND table_name = 'workflow_handoff_context_attributions'",
                    Integer.class,
                    schema),
                "PG V11 必须建立归因表");
            assertThrows(
                DataAccessException.class,
                () ->
                    db.update(
                        "INSERT INTO " + schema + ".workflow_handoff_context_attributions("
                            + "receiver_attempt_id, dependency_node_id, run_id,"
                            + " attribution_status, raw_chars, injected_chars, created_at,"
                            + " updated_at) VALUES ('r','d','run','BROKEN',1,0,'now','now')"),
                "PG V11 的归因状态 CHECK 必须拒绝未知值");
          }
          case "12" -> {
            assertEquals(
                1,
                db.queryForObject(
                    "SELECT COUNT(*) FROM information_schema.columns WHERE table_schema = ?"
                        + " AND table_name = 'tasks'"
                        + " AND column_name = 'runtime_rag_enabled'"
                        + " AND is_nullable = 'NO'",
                    Integer.class,
                    schema),
                "PG V12 必须补齐运行期 RAG 授权列并保持非空");
            assertEquals(
                Boolean.FALSE,
                db.queryForObject(
                    "SELECT runtime_rag_enabled FROM " + schema + ".tasks"
                        + " WHERE id='legacy-pg-task-m3'",
                    Boolean.class),
                "PG 历史任务升级后必须默认关闭运行期向量检索");
          }
          default -> throw new IllegalStateException(target);
        }
      }
      assertThrows(
          DataAccessException.class,
          () ->
              db.update(
                  "INSERT INTO " + schema + ".workflow_plan_controls(run_id, execution_mode,"
                      + " breakpoints_json, updated_at) VALUES (?,?,?,?)",
                  "legacy-pg-run",
                  "PARALLEL",
                  "[]",
                  "2026-01-02T00:00:00Z"));
      try (var connection = DriverManager.getConnection(url, user, password)) {
        assertTrue(connection.isValid(1));
      }
    } finally {
      Flyway.configure()
          .dataSource(dataSource)
          .schemas(schema)
          .defaultSchema(schema)
          .cleanDisabled(false)
          .load()
          .clean();
    }
  }
}
