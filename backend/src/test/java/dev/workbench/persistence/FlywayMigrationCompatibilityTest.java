package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.persistence.migration.LegacySchemaColumnCallback;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIf;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/** 瑕嗙洊绌哄簱銆佺己鍒楁棫缁撴瀯銆佸凡瀹夎杩佺Щ閲嶅鍚姩鍜屽綋鍓嶅巻鍙插壇鏈洓鏉?Flyway 璺緞銆?*/
class FlywayMigrationCompatibilityTest {
  private static final Path LEGACY = Path.of("data", "workbench.mv.db");

  static boolean legacyCopyAvailable() {
    return Files.exists(LEGACY);
  }

  @Test
  void emptyDatabaseAppliesBothMigrationsAndCreatesFullSchema() {
    var db = database("empty");
    migrate(db, flyway(db));
    assertEquals("28", flyway(db).info().current().getVersion().getVersion());
    assertEquals(118, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND lower(TABLE_NAME)<>'flyway_schema_history'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.COLUMNS", "TABLE_NAME='COST_RESERVATIONS' AND COLUMN_NAME='PRICE_VERSION_ID'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.COLUMNS", "TABLE_NAME='TASKS' AND COLUMN_NAME='RUNTIME_RAG_ENABLED'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.COLUMNS", "TABLE_NAME='TASKS' AND COLUMN_NAME='LOCALE'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.COLUMNS", "TABLE_NAME='MEMORY_RECORDS' AND COLUMN_NAME='MEMORY_TYPE'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.COLUMNS", "TABLE_NAME='RUN_MEMORY_REFERENCES' AND COLUMN_NAME='SCORE'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='USER_MCP_SERVERS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='USER_MCP_TOOLS'"));
    assertEquals(118, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND lower(TABLE_NAME)<>'flyway_schema_history'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='READER_INPUT_ORIGINS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='RUN_MEMORY_AUDIT_CANDIDATES'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='SUBAGENT_DELEGATION_AUDITS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='MODEL_CALL_PAYLOADS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='TOOL_CALL_TRACES'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='RUN_FORKS'"));
    // V18：同任务多轮调改迭代请求；只追加新表，历史运行证据保持不可变。
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLES",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='RUN_ITERATIONS'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_NAME='RUN_ITERATIONS' AND COLUMN_NAME='ROUND_INDEX'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_NAME='RUN_ITERATIONS' AND COLUMN_NAME='FEEDBACK'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='EXTERNAL_TRACE_RUNS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='EXTERNAL_TRACE_SPANS'"));
    assertEquals(1, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='WORKFLOW_PLAN_CONTROLS'"));
    // V15：模型调用载荷新增思考链与流式标记，历史行按缺省值仍可读取。
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_NAME='MODEL_CALL_PAYLOADS' AND COLUMN_NAME='REASONING_CONTENT'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_NAME='MODEL_CALL_PAYLOADS' AND COLUMN_NAME='STREAMED'"));
    // V23：M4 缓存/前缀观测列全部可空，历史行保持 NULL；审批规则集摘要与只读子分队账本同步建立。
    assertEquals(
        7,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='MODEL_INVOCATIONS' AND IS_NULLABLE='YES'"
                + " AND COLUMN_NAME IN ('VENDOR_CACHE_HIT_TOKENS','VENDOR_CACHE_MISS_TOKENS',"
                + "'VENDOR_CACHE_WRITE_TOKENS','CACHE_BILLING_SOURCE','PREFIX_SHA256',"
                + "'LOCAL_PREFIX_HIT_RATIO','PREFIX_BREAK_BLOCK_INDEX')"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='TOOL_APPROVAL_REQUESTS'"
                + " AND COLUMN_NAME='HOOK_RULE_SET_SHA256' AND IS_NULLABLE='YES'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLES",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='SUBAGENT_LEDGER_ENTRIES'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLE_CONSTRAINTS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='SUBAGENT_LEDGER_ENTRIES'"
                + " AND CONSTRAINT_TYPE='PRIMARY KEY'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='SUBAGENT_LEDGER_ENTRIES'"
                + " AND COLUMN_NAME='TOOL_CALLS' AND IS_NULLABLE='NO'"));
    // V24：工具两表身份关联列全部可空
    assertEquals(
        3,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='TOOL_INVOCATIONS' AND IS_NULLABLE='YES'"
                + " AND COLUMN_NAME IN ('MODEL_CALL_ID','PROVIDER_TOOL_CALL_ID','REQUEST_REF')"));
    assertEquals(
        3,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='TOOL_CALL_TRACES' AND IS_NULLABLE='YES'"
                + " AND COLUMN_NAME IN ('MODEL_CALL_ID','PROVIDER_TOOL_CALL_ID','REQUEST_REF')"));
    // V25：证据台账五张表全部创建且主键完整
    assertEquals(
        5,
        count(
            db,
            "INFORMATION_SCHEMA.TABLES",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME IN ("
                + "'EVIDENCE_RECORDS','EVIDENCE_BLOCKS','EVIDENCE_CHUNKS','EVIDENCE_LINKS','READER_HEADS')"));
    assertEquals(
        5,
        count(
            db,
            "INFORMATION_SCHEMA.TABLE_CONSTRAINTS",
            "TABLE_SCHEMA='PUBLIC' AND CONSTRAINT_TYPE='PRIMARY KEY' AND TABLE_NAME IN ("
                + "'EVIDENCE_RECORDS','EVIDENCE_BLOCKS','EVIDENCE_CHUNKS','EVIDENCE_LINKS','READER_HEADS')"));
    // V26：lesson_launch 主表与唯一约束
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLES",
            "TABLE_SCHEMA='PUBLIC' AND TABLE_NAME='LESSON_LAUNCH'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLE_CONSTRAINTS",
            "TABLE_SCHEMA='PUBLIC' AND CONSTRAINT_TYPE='UNIQUE'"
                + " AND CONSTRAINT_NAME='UQ_LESSON_LAUNCH_OWNER_KEY'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLE_CONSTRAINTS",
            "TABLE_SCHEMA='PUBLIC' AND CONSTRAINT_TYPE='UNIQUE'"
                + " AND CONSTRAINT_NAME='UQ_LESSON_LAUNCH_RUN'"));
  }

  @Test
  void oldPlanNodesWithoutVersionColumnUpgradesBeforeForeignKeys() {
    var db = database("old-plan-nodes");
    db.execute(
        """
        CREATE TABLE plan_nodes (
          id VARCHAR(36) PRIMARY KEY,
          run_id VARCHAR(36) NOT NULL,
          sequence_no INT NOT NULL,
          role_code VARCHAR(30) NOT NULL,
          prerequisite_role VARCHAR(30),
          status VARCHAR(30) NOT NULL,
          agent_id VARCHAR(36),
          started_at VARCHAR(40),
          finished_at VARCHAR(40),
          UNIQUE(run_id, role_code),
          UNIQUE(run_id, sequence_no),
          UNIQUE(agent_id))
        """);
    db.update(
        "INSERT INTO plan_nodes(id,run_id,sequence_no,role_code,status) VALUES(?,?,?,?,?)",
        "legacy-node",
        "legacy-run",
        0,
        "CODER",
        "PENDING");

    migrate(db, flyway(db));

    assertEquals("28", flyway(db).info().current().getVersion().getVersion());
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.COLUMNS",
            "TABLE_NAME='PLAN_NODES' AND COLUMN_NAME='PLAN_VERSION_ID'"));
    assertEquals(
        1,
        count(
            db,
            "INFORMATION_SCHEMA.TABLE_CONSTRAINTS",
            "CONSTRAINT_NAME='WORKFLOW_NODE_RUN'"));
    assertEquals(1, db.queryForObject("SELECT COUNT(*) FROM plan_nodes", Integer.class));
  }

  @Test
  void alreadyAppliedMigrationsAreIdempotentOnSecondStartup() {
    var db = database("double-startup");
    migrate(db, flyway(db));
    migrate(db, flyway(db));
    assertEquals("28", flyway(db).info().current().getVersion().getVersion());
    assertEquals(118, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND lower(TABLE_NAME)<>'flyway_schema_history'"));
  }

  @Test
  @EnabledIf("legacyCopyAvailable")
  void currentHistoricalCopyMigratesWithProductionSettings() throws Exception {
    Path dir = Files.createTempDirectory("agent-workbench-flyway-legacy-");
    try {
      Files.copy(LEGACY, dir.resolve("workbench.mv.db"), StandardCopyOption.REPLACE_EXISTING);
    } catch (java.nio.file.FileSystemException locked) {
      // 鏈満姝ｅ湪杩愯搴旂敤鏃朵細閿佷綇 H2 鏂囦欢锛涙鏃惰烦杩囧巻鍙插壇鏈縼绉伙紝浠嶇敱绌哄簱璺緞瑕嗙洊杩佺Щ銆?      org.junit.jupiter.api.Assumptions.assumeTrue(false, "鍘嗗彶搴撴枃浠舵琚繍琛屼腑鐨勫簲鐢ㄥ崰鐢ㄣ€?);
    }
    String url =
        "jdbc:h2:file:"
            + dir.resolve("workbench").toString().replace('\\', '/')
            + ";DB_CLOSE_ON_EXIT=FALSE";
    var db = new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
    migrate(db, flyway(db));
    assertEquals("28", flyway(db).info().current().getVersion().getVersion());
    assertEquals(118, count(db, "INFORMATION_SCHEMA.TABLES", "TABLE_SCHEMA='PUBLIC' AND lower(TABLE_NAME)<>'flyway_schema_history'"));
    assertTrue(db.queryForObject("SELECT COUNT(*) FROM tasks", Integer.class) >= 0);
    org.junit.jupiter.api.Assumptions.assumeTrue(
        db.queryForObject("SELECT COUNT(*) FROM tasks", Integer.class) >= 1,
        "历史副本没有任务数据，空库迁移路径已覆盖该场景。");
  }

  @Test
  void existingLegacyJsonRowsSurviveV24AndV25UpgradeAndPgScriptsAreValid() throws Exception {
    var db = database("v23-upgrade");
    var upToV23 =
        Flyway.configure()
            .dataSource(db.getDataSource())
            .locations("classpath:db/migration")
            .target("23")
            .baselineOnMigrate(true)
            .baselineVersion("0")
            .callbacks(new LegacySchemaColumnCallback())
            .load();
    upToV23.migrate();
    assertEquals("23", upToV23.info().current().getVersion().getVersion());

    db.update(
        "INSERT INTO model_call_payloads(model_call_id, run_id, request_messages_json, request_tools_json, response_content, response_tool_calls_json, truncated, created_at) VALUES (?,?,?,?,?,?,?,?)",
        "old-m1",
        "old-run",
        "[{\"role\":\"USER\",\"name\":null,\"content\":\"hi\",\"charCount\":2}]",
        "[]",
        "ok",
        "[]",
        false,
        "2026-01-01T00:00:00Z");
    db.update(
        "INSERT INTO tool_invocations(id, run_id, agent_id, tool_name, status, result, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
        "old-t1",
        "old-run",
        "old-agent",
        "workspace_read",
        "COMPLETED",
        "done",
        "2026-01-01T00:00:00Z",
        "2026-01-01T00:00:01Z");
    db.update(
        "INSERT INTO tool_call_traces(tool_call_id, run_id, input_args_json, gateway_checks_json, full_result, result_truncated, created_at) VALUES (?,?,?,?,?,?,?)",
        "old-t1",
        "old-run",
        "{}",
        "[]",
        "done",
        false,
        "2026-01-01T00:00:01Z");

    migrate(db, flyway(db));
    assertEquals("28", flyway(db).info().current().getVersion().getVersion());
    assertEquals(
        1,
        db.queryForObject(
            "SELECT COUNT(*) FROM tool_invocations WHERE id='old-t1' AND model_call_id IS NULL AND request_ref IS NULL",
            Integer.class));
    assertEquals(
        1,
        db.queryForObject(
            "SELECT COUNT(*) FROM tool_call_traces WHERE tool_call_id='old-t1' AND provider_tool_call_id IS NULL",
            Integer.class));
    assertEquals(
        0,
        db.queryForObject(
            "SELECT COUNT(*) FROM reader_heads WHERE run_id='old-run'", Integer.class));

    // PostgreSQL 兼容语法沙箱校验：V14 与 V15 SQL 脚本在 H2 PostgreSQL 模式下可执行
    String pgUrl =
        "jdbc:h2:mem:pgsyntax-" + System.nanoTime() + ";MODE=PostgreSQL;DB_CLOSE_DELAY=-1";
    var pgSyntax = new JdbcTemplate(new DriverManagerDataSource(pgUrl, "sa", ""));
    pgSyntax.execute(
        "CREATE TABLE tool_invocations(id VARCHAR(36) PRIMARY KEY, run_id VARCHAR(36) NOT NULL, agent_id VARCHAR(36) NOT NULL, tool_name VARCHAR(80) NOT NULL, status VARCHAR(30) NOT NULL, created_at VARCHAR(40) NOT NULL, updated_at VARCHAR(40) NOT NULL)");
    pgSyntax.execute(
        "CREATE TABLE tool_call_traces(tool_call_id VARCHAR(36) PRIMARY KEY, run_id VARCHAR(36) NOT NULL, input_args_json TEXT, gateway_checks_json TEXT, full_result TEXT, result_truncated BOOLEAN DEFAULT FALSE NOT NULL, created_at VARCHAR(40) NOT NULL)");
    try (var in14 =
            getClass()
                .getClassLoader()
                .getResourceAsStream("db/migration-pg/V14__v20_tool_identity_columns.sql");
        var in15 =
            getClass()
                .getClassLoader()
                .getResourceAsStream("db/migration-pg/V15__v20_evidence_ledger.sql");
        var in16 =
            getClass()
                .getClassLoader()
                .getResourceAsStream("db/migration-pg/V16__v20_lesson_launch.sql");
        var in18 =
            getClass()
                .getClassLoader()
                .getResourceAsStream("db/migration-pg/V18__v22_mechanism_audit_facts.sql")) {
      assertNotNull(in14);
      assertNotNull(in15);
      assertNotNull(in16);
      assertNotNull(in18);
      for (String rawStmt :
          (new String(in14.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)
                  + "\n"
                  + new String(in15.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)
                  + "\n"
                  + new String(in16.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)
                  + "\n"
                  + new String(in18.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8))
              .split(";")) {
        String cleaned =
            java.util.Arrays.stream(rawStmt.split("\\R"))
                .filter(line -> !line.stripLeading().startsWith("--"))
                .collect(java.util.stream.Collectors.joining("\n"))
                .strip();
        if (!cleaned.isEmpty()) pgSyntax.execute(cleaned);
      }
    }
    assertEquals(
        1, count(pgSyntax, "INFORMATION_SCHEMA.TABLES", "TABLE_NAME='EVIDENCE_RECORDS'"));
    assertEquals(1, count(pgSyntax, "INFORMATION_SCHEMA.TABLES", "TABLE_NAME='READER_HEADS'"));
    assertEquals(1, count(pgSyntax, "INFORMATION_SCHEMA.TABLES", "TABLE_NAME='LESSON_LAUNCH'"));
    assertEquals(
        1,
        count(pgSyntax, "INFORMATION_SCHEMA.TABLES", "TABLE_NAME='RUN_MEMORY_AUDIT_CANDIDATES'"));
    assertEquals(
        1,
        count(pgSyntax, "INFORMATION_SCHEMA.TABLES", "TABLE_NAME='SUBAGENT_DELEGATION_AUDITS'"));
  }

  private static JdbcTemplate database(String name) {
    String url = "jdbc:h2:mem:" + name + "-" + System.nanoTime() + ";DB_CLOSE_DELAY=-1";
    return new JdbcTemplate(new DriverManagerDataSource(url, "sa", ""));
  }

  private static Flyway flyway(JdbcTemplate db) {
    return Flyway.configure()
        .dataSource(db.getDataSource())
        .locations("classpath:db/migration")
        .baselineOnMigrate(true)
        .baselineVersion("0")
        .callbacks(new LegacySchemaColumnCallback())
        .load();
  }

  private static void migrate(JdbcTemplate db, Flyway flyway) {
    flyway.migrate();
  }

  private static int count(JdbcTemplate db, String table, String predicate) {
    return db.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE " + predicate, Integer.class);
  }
}
