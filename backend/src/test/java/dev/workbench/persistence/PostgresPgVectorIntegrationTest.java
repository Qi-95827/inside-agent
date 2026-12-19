package dev.workbench.persistence;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.persistence.entity.AgentScopeSessionEntity;
import dev.workbench.persistence.entity.EvalLabCaseResultEntity;
import dev.workbench.persistence.entity.EvalLabRunEntity;
import dev.workbench.persistence.entity.KnowledgeChunkEntity;
import dev.workbench.persistence.entity.MemoryRecordEntity;
import dev.workbench.persistence.entity.ModelCallPayloadEntity;
import dev.workbench.persistence.repository.SystemCatalogRepository;
import jakarta.persistence.EntityManager;
import java.sql.Connection;
import java.sql.DriverManager;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * PostgreSQL + pgvector 集成验证（仅设置 {@code WORKBENCH_PG_TEST=true} 时执行）。
 *
 * <p>前置：{@code docker compose up -d}。本类同时验证三层事实：
 *
 * <ol>
 *   <li>迁移：pgvector 扩展、HNSW 索引、V13 通用表结构与本轮补齐的历史迁移标记；
 *   <li>运行时 SQL：工作区级向量召回隔离；
 *   <li>JPA/Hibernate 真实读写：{@code @JdbcTypeCode(SqlTypes.LONGVARCHAR)} 映射在 PostgreSQL 的 {@code
 *       TEXT} 列上能写入并回读超过 10KB 的中文长文本（这正是 Hibernate 6 {@code @Lob} 在 pgjdbc 下被当成 OID 大对象而崩溃的场景）。
 * </ol>
 */
@EnabledIfEnvironmentVariable(named = "WORKBENCH_PG_TEST", matches = "true")
@ActiveProfiles("postgres")
@SpringBootTest(classes = WorkbenchApplication.class)
class PostgresPgVectorIntegrationTest {
  private static final String URL =
      System.getenv()
          .getOrDefault("WORKBENCH_PG_URL", "jdbc:postgresql://127.0.0.1:5432/workbench");
  private static final String USER = System.getenv().getOrDefault("WORKBENCH_PG_USER", "workbench");
  private static final String PASSWORD =
      System.getenv().getOrDefault("WORKBENCH_PG_PASSWORD", "workbench");

  /** 超过 10KB 的中文长文本：包含换行、引号、反斜杠与 CLOB/TEXT 边界字符。 */
  private static final String LONG_TEXT = buildLongText();

  @Autowired EntityManager em;
  @Autowired SystemCatalogRepository catalog;
  @Autowired PlatformTransactionManager transactionManager;

  @Test
  void migrationsCreateVectorExtensionHnswAndWorkspaceIsolation() throws Exception {
    try (Connection connection = DriverManager.getConnection(URL, USER, PASSWORD)) {
      assertEquals(
          1,
          scalar(connection, "SELECT count(*) FROM pg_extension WHERE extname = 'vector'"),
          "pgvector 扩展必须已启用");
      assertTrue(
          text(
                  connection,
                  "SELECT indexdef FROM pg_indexes WHERE indexname ="
                      + " 'idx_memory_records_embedding_vec'")
              .toLowerCase(java.util.Locale.ROOT)
              .contains("hnsw"),
          "记忆向量必须使用 HNSW 索引");
      assertTrue(
          text(
                  connection,
                  "SELECT indexdef FROM pg_indexes WHERE indexname ="
                      + " 'idx_knowledge_chunks_embedding_vec'")
              .toLowerCase(java.util.Locale.ROOT)
              .contains("hnsw"),
          "知识库分块必须使用 HNSW 索引");
      assertEquals(
          3,
          scalar(
              connection,
              "SELECT count(*) FROM information_schema.tables WHERE table_name IN"
                  + " ('knowledge_documents','knowledge_chunks','context_artifacts')"),
          "V13 通用表结构必须已创建");
      assertEquals(
          3,
          scalar(
              connection,
              "SELECT count(*) FROM workbench_schema_migrations WHERE migration_id IN"
                  + " ('tool_budgets_v2','workflow_check_v1','workflow_plan_v1')"),
          "PostgreSQL 必须补齐与 H2 等价的迁移标记");

      String workspaceA = java.util.UUID.randomUUID().toString();
      String workspaceB = java.util.UUID.randomUUID().toString();
      String idA = java.util.UUID.randomUUID().toString();
      String idB = java.util.UUID.randomUUID().toString();
      insert(connection, idA, workspaceA, vectorLiteral());
      insert(connection, idB, workspaceB, vectorLiteral());
      try {
        var ids = new ArrayList<String>();
        try (var ps =
            connection.prepareStatement(
                "SELECT id FROM memory_records WHERE workspace_id = ? AND status = 'ACTIVE' AND"
                    + " embedding_vec IS NOT NULL ORDER BY embedding_vec <=> ?::vector LIMIT 5")) {
          ps.setString(1, workspaceA);
          ps.setString(2, vectorLiteral());
          try (var rs = ps.executeQuery()) {
            while (rs.next()) ids.add(rs.getString(1));
          }
        }
        assertEquals(List.of(idA), ids, "向量召回必须严格限定在当前工作区");
      } finally {
        try (var ps =
            connection.prepareStatement("DELETE FROM memory_records WHERE id IN (?, ?)")) {
          ps.setString(1, idA);
          ps.setString(2, idB);
          ps.executeUpdate();
        }
      }
    }
  }

  @Test
  void schemaSelfCheckCountsPublicTables() {
    Integer tables = catalog.countPublicTables();

    assertNotNull(tables);
    assertTrue(tables > 10, "系统自检必须能数到 public 下的业务表，实际：" + tables);
  }

  /** Hibernate 6 + pgjdbc：长文本必须写入 TEXT 列并可原样回读。 */
  @Test
  void jpaRoundTripsLongTextOnPostgres() {
    var template = new TransactionTemplate(transactionManager);
    String suffix = java.util.UUID.randomUUID().toString().substring(0, 8);
    String sessionId = "pg-session-" + suffix;
    String chunkId = java.util.UUID.randomUUID().toString();
    String memoryId = java.util.UUID.randomUUID().toString();
    String modelCallId = java.util.UUID.randomUUID().toString();
    String evalRunId = java.util.UUID.randomUUID().toString();
    String caseId = java.util.UUID.randomUUID().toString();
    String now = java.time.Instant.now().toString();

    try {
      template.executeWithoutResult(
          status -> {
            em.persist(new AgentScopeSessionEntity(sessionId, "agent_state", 0, LONG_TEXT, 7L));
            em.persist(
                new KnowledgeChunkEntity(
                    chunkId,
                    java.util.UUID.randomUUID().toString(),
                    java.util.UUID.randomUUID().toString(),
                    0,
                    "长文本章节",
                    LONG_TEXT,
                    LONG_TEXT.length() / 2,
                    "[" + "0.1,".repeat(10) + "0.1]",
                    "pg-it-model",
                    now));
            var memoryRecord =
                new MemoryRecordEntity(
                    memoryId,
                    java.util.UUID.randomUUID().toString(),
                    dev.workbench.domain.MemoryCategory.PROJECT_CONVENTION,
                    "长文本记忆",
                    dev.workbench.domain.MemorySource.USER_CONFIRMED,
                    dev.workbench.domain.MemoryStatus.ACTIVE,
                    1,
                    now,
                    now);
            // content 列上限 VARCHAR(300)，将 >12KB 长文本写入 embeddingJson（TEXT 列）验证回读。
            memoryRecord.embed(LONG_TEXT, "pg-it-model");
            em.persist(memoryRecord);
            em.persist(
                new ModelCallPayloadEntity(
                    modelCallId,
                    java.util.UUID.randomUUID().toString(),
                    LONG_TEXT,
                    "[]",
                    LONG_TEXT,
                    "[]",
                    true,
                    now));
            // eval_lab_case_results.eval_run_id 存在外键 fk_eval_lab_case_run，必须先落库父批次。
            em.persist(
                new EvalLabRunEntity(
                    evalRunId,
                    "LOCAL",
                    "COMPLETED",
                    "MINI",
                    "pg-it",
                    "[]",
                    "{}",
                    "0".repeat(64),
                    false,
                    null,
                    "zh-CN",
                    now));
            em.persist(
                new EvalLabCaseResultEntity(
                    caseId,
                    evalRunId,
                    "CODING_REFLECTION",
                    "sample-" + suffix,
                    "长文本用例",
                    "long text case",
                    "mini-coding-reflection",
                    1,
                    null,
                    true,
                    1.0,
                    4.5,
                    "{}",
                    "[]",
                    "{}",
                    LONG_TEXT,
                    LONG_TEXT,
                    1_000L,
                    10,
                    20,
                    0.01,
                    now));
            em.flush();
            em.clear();
          });

      template.executeWithoutResult(
          status -> {
            var session =
                em.find(
                    AgentScopeSessionEntity.class,
                    new AgentScopeSessionEntity.Id(sessionId, "agent_state", 0));
            assertNotNull(session, "AgentScope 会话必须可回读");
            assertEquals(LONG_TEXT, session.getStateData());

            var chunk = em.find(KnowledgeChunkEntity.class, chunkId);
            assertNotNull(chunk, "知识库分块必须可回读");
            assertEquals(LONG_TEXT, chunk.getContent());

            var memory = em.find(MemoryRecordEntity.class, memoryId);
            assertNotNull(memory, "记忆正文必须可回读");
            assertEquals(LONG_TEXT, memory.getEmbeddingJson());

            var payload = em.find(ModelCallPayloadEntity.class, modelCallId);
            assertNotNull(payload, "模型调用透视必须可回读");
            assertEquals(LONG_TEXT, payload.getRequestMessagesJson());

            var caseResult = em.find(EvalLabCaseResultEntity.class, caseId);
            assertNotNull(caseResult, "评测用例结果必须可回读");
            assertEquals(LONG_TEXT, caseResult.getRawOutput());
          });
    } finally {
      template.executeWithoutResult(
          status -> {
            var caseResult = em.find(EvalLabCaseResultEntity.class, caseId);
            if (caseResult != null) em.remove(caseResult);
            var evalRun = em.find(EvalLabRunEntity.class, evalRunId);
            if (evalRun != null) em.remove(evalRun);
            var payload = em.find(ModelCallPayloadEntity.class, modelCallId);
            if (payload != null) em.remove(payload);
            var memory = em.find(MemoryRecordEntity.class, memoryId);
            if (memory != null) em.remove(memory);
            var chunk = em.find(KnowledgeChunkEntity.class, chunkId);
            if (chunk != null) em.remove(chunk);
            var session =
                em.find(
                    AgentScopeSessionEntity.class,
                    new AgentScopeSessionEntity.Id(sessionId, "agent_state", 0));
            if (session != null) em.remove(session);
            em.flush();
          });
    }
  }

  /** 验证 V14–V16 真实 PG 表结构、索引及 A1/A2 新实体的 >10KB 中文长文本 JPA 往返读写。 */
  @Test
  void v14ThroughV16TablesIndexesAndA1A2JpaRoundTripWorkOnPostgres() throws Exception {
    try (Connection connection = DriverManager.getConnection(URL, USER, PASSWORD)) {
      assertEquals(
          6,
          scalar(
              connection,
              "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'public'"
                  + " AND ((table_name = 'tool_invocations' AND column_name IN"
                  + " ('model_call_id','provider_tool_call_id','request_ref'))"
                  + " OR (table_name = 'tool_call_traces' AND column_name IN"
                  + " ('model_call_id','provider_tool_call_id','request_ref')))"),
          "V14 身份关联列必须存在于 tool_invocations 与 tool_call_traces");
      assertEquals(
          6,
          scalar(
              connection,
              "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
                  + " AND table_name IN"
                  + " ('evidence_records','evidence_blocks','evidence_chunks',"
                  + "'evidence_links','reader_heads','lesson_launch')"),
          "V15/V16 新建结构化账本与教学启动表必须全部存在");
      assertEquals(
          4,
          scalar(
              connection,
              "SELECT count(*) FROM pg_indexes WHERE schemaname = 'public'"
                  + " AND indexname IN"
                  + " ('idx_evidence_links_from','idx_evidence_links_to',"
                  + "'idx_evidence_blocks_src_tool','idx_lesson_launch_status_lease')"),
          "V15/V16 检索索引必须在 PostgreSQL 中创建");
    }

    var template = new TransactionTemplate(transactionManager);
    String suffix = java.util.UUID.randomUUID().toString().substring(0, 8);
    String runId = "pg-run-" + suffix;
    String rec1 = "pg-rec1-" + suffix;
    String rec2 = "pg-rec2-" + suffix;
    String linkId = "pg-link-" + suffix;
    String launchId = "pg-launch-" + suffix;
    String now = java.time.Instant.now().toString();
    long longBytes = LONG_TEXT.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;

    try {
      template.executeWithoutResult(
          status -> {
            em.persist(
                new dev.workbench.persistence.entity.EvidenceRecordEntity(
                    rec1,
                    1,
                    runId,
                    "plan-1",
                    "node-1",
                    "att-1",
                    null,
                    "main",
                    "MODEL_CALL",
                    "M1",
                    1,
                    "OUTPUT",
                    "FULL",
                    "json",
                    "RAW",
                    "v1",
                    longBytes,
                    longBytes,
                    null,
                    now));
            em.persist(
                new dev.workbench.persistence.entity.EvidenceRecordEntity(
                    rec2,
                    1,
                    runId,
                    "plan-1",
                    "node-1",
                    "att-1",
                    null,
                    "main",
                    "TOOL_CALL",
                    "T1",
                    1,
                    "RESULT",
                    "FULL",
                    "json",
                    "RAW",
                    "v1",
                    64L,
                    64L,
                    null,
                    now));
            em.persist(
                new dev.workbench.persistence.entity.EvidenceBlockEntity(
                    rec1,
                    1,
                    "B1",
                    0,
                    0,
                    "ASSISTANT",
                    "TOOL_USE",
                    "Q1",
                    "call_provider_" + "x".repeat(40),
                    "T1",
                    "sha-b1",
                    0L,
                    longBytes,
                    "FULL"));
            em.persist(
                new dev.workbench.persistence.entity.EvidenceChunkEntity(
                    rec1, 1, 0, 0L, (int) longBytes, LONG_TEXT, "checksum-pg-1"));
            em.persist(
                new dev.workbench.persistence.entity.EvidenceLinkEntity(
                    linkId,
                    runId,
                    rec1,
                    1,
                    "B1",
                    rec2,
                    1,
                    "B2",
                    "TOOL_USE_TO_RESULT",
                    "EXACT_CALL_ID",
                    "v1",
                    "pg-edge-" + suffix));
            em.persist(
                new dev.workbench.persistence.entity.ReaderHeadEntity(
                    runId, 2L, longBytes, longBytes, 512L, now));
            em.persist(
                new dev.workbench.persistence.entity.LessonLaunchEntity(
                    launchId,
                    "owner-pg-" + suffix,
                    "idem-pg-" + suffix,
                    "req-digest",
                    "shipping-v1",
                    "2026.02.v1",
                    "conn-1",
                    "policy-digest",
                    6,
                    16,
                    180,
                    500_000L,
                    "zh-CN",
                    "ws-pg-" + suffix,
                    runId,
                    "RUN_BOUND",
                    1,
                    null,
                    null,
                    now,
                    now));
            em.flush();
            em.clear();
          });

      template.executeWithoutResult(
          status -> {
            var chunk =
                em.find(
                    dev.workbench.persistence.entity.EvidenceChunkEntity.class,
                    new dev.workbench.persistence.entity.EvidenceChunkId(rec1, 1, 0));
            assertNotNull(chunk, "evidence_chunks 长文本分片必须可回读");
            assertEquals(LONG_TEXT, chunk.getContent());

            var link = em.find(dev.workbench.persistence.entity.EvidenceLinkEntity.class, linkId);
            assertNotNull(link);
            assertEquals("TOOL_USE_TO_RESULT", link.getKind());

            var head = em.find(dev.workbench.persistence.entity.ReaderHeadEntity.class, runId);
            assertNotNull(head);
            assertEquals(2L, head.getEvidenceVersion());

            var launch =
                em.find(dev.workbench.persistence.entity.LessonLaunchEntity.class, launchId);
            assertNotNull(launch);
            assertEquals("shipping-v1", launch.getTemplateId());
            assertEquals("RUN_BOUND", launch.getStatus());
          });
    } finally {
      template.executeWithoutResult(
          status -> {
            var launch =
                em.find(dev.workbench.persistence.entity.LessonLaunchEntity.class, launchId);
            if (launch != null) em.remove(launch);
            var head = em.find(dev.workbench.persistence.entity.ReaderHeadEntity.class, runId);
            if (head != null) em.remove(head);
            var link = em.find(dev.workbench.persistence.entity.EvidenceLinkEntity.class, linkId);
            if (link != null) em.remove(link);
            var chunk =
                em.find(
                    dev.workbench.persistence.entity.EvidenceChunkEntity.class,
                    new dev.workbench.persistence.entity.EvidenceChunkId(rec1, 1, 0));
            if (chunk != null) em.remove(chunk);
            var block =
                em.find(
                    dev.workbench.persistence.entity.EvidenceBlockEntity.class,
                    new dev.workbench.persistence.entity.EvidenceBlockId(rec1, 1, "B1"));
            if (block != null) em.remove(block);
            var r2 =
                em.find(
                    dev.workbench.persistence.entity.EvidenceRecordEntity.class,
                    new dev.workbench.persistence.entity.EvidenceRecordId(rec2, 1));
            if (r2 != null) em.remove(r2);
            var r1 =
                em.find(
                    dev.workbench.persistence.entity.EvidenceRecordEntity.class,
                    new dev.workbench.persistence.entity.EvidenceRecordId(rec1, 1));
            if (r1 != null) em.remove(r1);
            em.flush();
          });
    }
  }

  /** 在真实 PostgreSQL 空 Schema 中从 V1 执行到 V17，验证全新建库迁移路径。 */
  @Test
  void freshEmptyPostgresSchemaAppliesAllV1ToV16MigrationsCleanly() throws Exception {
    String freshSchema =
        "ia_fresh_v20_" + java.util.UUID.randomUUID().toString().substring(0, 8);
    try (Connection connection = DriverManager.getConnection(URL, USER, PASSWORD)) {
      try (var stmt = connection.createStatement()) {
        stmt.execute("CREATE SCHEMA " + freshSchema);
      }
      try {
        var flyway =
            org.flywaydb.core.Flyway.configure()
                .dataSource(URL, USER, PASSWORD)
                .locations("classpath:db/migration-pg")
                .schemas(freshSchema, "public")
                .defaultSchema(freshSchema)
                .baselineOnMigrate(true)
                .baselineVersion("0")
                .load();
        flyway.migrate();
        assertEquals("18", flyway.info().current().getVersion().getVersion());
        assertEquals(
            9,
            scalar(
                connection,
                "SELECT count(*) FROM information_schema.tables WHERE table_schema = '"
                    + freshSchema
                    + "' AND table_name IN"
                    + " ('evidence_records','evidence_blocks','evidence_chunks',"
                    + "'evidence_links','reader_heads','lesson_launch','reader_input_origins',"
                    + "'run_memory_audit_candidates','subagent_delegation_audits')"),
            "全新 PostgreSQL Schema 从 V1 迁移至 V18 必须建齐所有 A1/A2/B/2.2 机制审计表");
      } finally {
        try (var stmt = connection.createStatement()) {
          stmt.execute("DROP SCHEMA IF EXISTS " + freshSchema + " CASCADE");
        }
      }
    }
  }

  private static String buildLongText() {
    var builder = new StringBuilder("PostgreSQL TEXT 长文本边界验证：中文、引号\"'、反斜杠\\、换行\n");
    while (builder.length() < 12_000) {
      builder.append("第").append(builder.length()).append("段：向量化、上下文压缩与审计证据不得丢失。\n");
    }
    return builder.toString();
  }

  private static String vectorLiteral() {
    var text = new StringBuilder("[1");
    for (int index = 1; index < 1536; index++) text.append(",0");
    return text.append(']').toString();
  }

  private static void insert(Connection connection, String id, String workspace, String vector)
      throws Exception {
    try (var ps =
        connection.prepareStatement(
            "INSERT INTO memory_records (id, workspace_id, category, content, source, status,"
                + " version, memory_type, source_run_id, path_patterns_json, confidence, hit_count,"
                + " last_hit_at, created_at, updated_at, embedding_json, embedding_model,"
                + " embedding_vec) VALUES (?, ?, 'PROJECT_CONVENTION', ?, 'USER_CONFIRMED',"
                + " 'ACTIVE', 1, 'SEMANTIC', NULL, '[]', 1.0, 0, NULL, ?, ?, ?, 'it-embed',"
                + " ?::vector)")) {
      String now = java.time.Instant.now().toString();
      ps.setString(1, id);
      ps.setString(2, workspace);
      ps.setString(3, "pgvector isolation probe " + id);
      ps.setString(4, now);
      ps.setString(5, now);
      ps.setString(6, vector);
      ps.setString(7, vector);
      ps.executeUpdate();
    }
  }

  private static long scalar(Connection connection, String sql) throws Exception {
    try (var ps = connection.prepareStatement(sql);
        var rs = ps.executeQuery()) {
      return rs.next() ? rs.getLong(1) : 0;
    }
  }

  private static String text(Connection connection, String sql) throws Exception {
    try (var ps = connection.prepareStatement(sql);
        var rs = ps.executeQuery()) {
      return rs.next() ? rs.getString(1) : "";
    }
  }
}
