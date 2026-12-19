package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.CheckpointStage;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.evaluation.EvaluationRepository;
import dev.workbench.evaluation.EvaluationService;
import dev.workbench.evaluation.EvaluationStatus;
import dev.workbench.evaluation.SeedSuite;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.context.CompactionTier;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.lesson.LessonLaunchService;
import dev.workbench.persistence.entity.CostReservationEntity;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.ModelCallPayloadEntity;
import dev.workbench.persistence.entity.RunCostLimitEntity;
import dev.workbench.persistence.entity.RunMemoryAuditCandidateEntity;
import dev.workbench.persistence.entity.SubagentDelegationAuditEntity;
import dev.workbench.persistence.repository.CostReservationRepository;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.ModelCallPayloadRepository;
import dev.workbench.persistence.repository.RunCostLimitRepository;
import dev.workbench.persistence.repository.RunMemoryAuditCandidateRepository;
import dev.workbench.persistence.repository.SubagentDelegationAuditRepository;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.RunCheckpointStore;
import dev.workbench.store.RunStateStore;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.store.TeachingSnapshotLoader;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;

/**
 * InsideAgent 2.2 全面闭环真实 Spring/H2 集成测试（workbench.model.allow-mock-runs=false 严格模式）：
 * 覆盖 S06 上下文压缩/分段预算、S07 记忆候选/淘汰审计、S08 检查点+恢复事件+费用预留、
 * S09 子任务授权/摘要/父采纳状态、零 Key builtin-demo-harness 端到端首课与迁移课，
 * 以及 EvaluationService LOCAL_AGENT_V2 严格模式运行。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:teaching22closure;DB_CLOSE_DELAY=-1",
      "workbench.model.allow-mock-runs=false",
      "workbench.lesson.allow-builtin-demo=true",
      "teaching.enabled=true",
      "teaching.capture-origins=true"
    })
@AutoConfigureMockMvc
class TeachingMechanismClosureIntegrationTest {
  private static final String DIGEST = "d".repeat(64);

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired TeachingSnapshotLoader loader;
  @Autowired ModelCallPayloadRepository payloads;
  @Autowired InvocationRepository invocations;
  @Autowired RunMemoryAuditCandidateRepository memoryAudits;
  @Autowired SubagentDelegationAuditRepository subagentAudits;
  @Autowired SubagentLedgerStore subagentLedger;
  @Autowired EvidenceRecordRepository evidenceRecords;
  @Autowired EvidenceBlockRepository evidenceBlocks;
  @Autowired CostReservationRepository costReservations;
  @Autowired RunCostLimitRepository costLimits;
  @Autowired RunCheckpointStore checkpointStore;
  @Autowired RunStateStore runStateStore;
  @Autowired EvaluationService evaluationService;
  @Autowired EvaluationRepository evaluations;
  @Autowired AgentAssemblyRecordService assemblies;

  @Test
  void builtinDemoHarnessRunsActivitiesAndShippingEndToEndUnderStrictPolicy() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();

    // 1) 只读模板 activities-v1：preview + 幂等 launch + 真实证据账本。
    var actPreview =
        postJson(
            owner,
            "/api/lessons/preview",
            Map.of(
                "templateId", "activities-v1",
                "connectionId", LessonLaunchService.BUILTIN_DEMO_CONNECTION_ID,
                "locale", "zh-CN"));
    assertEquals("BUILTIN_DEMO_HARNESS", actPreview.path("endpointCategory").asText());
    assertEquals("BUILTIN_DEMO", actPreview.path("providerType").asText());
    assertEquals("insideagent-demo-v2", actPreview.path("modelName").asText());
    assertTrue(actPreview.path("costRangeOrUnknown").path("known").asBoolean());
    assertEquals(0L, actPreview.path("costRangeOrUnknown").path("upperBoundMicros").asLong());

    String actKey = "demo-act-" + UUID.randomUUID();
    var actLaunch =
        postJsonWithKey(
            owner,
            "/api/lessons/launches",
            actKey,
            Map.of("previewToken", actPreview.path("previewToken").asText()));
    var actLaunchReplay =
        postJsonWithKey(
            owner,
            "/api/lessons/launches",
            actKey,
            Map.of("previewToken", actPreview.path("previewToken").asText()));
    assertEquals(
        actLaunch.path("launchId").asText(),
        actLaunchReplay.path("launchId").asText(),
        "相同 Idempotency-Key 必须幂等返回同一启动记录");
    String actRunId = waitForBoundRun(owner, actLaunch.path("launchId").asText());
    waitUntilTerminal(actRunId);
    var actTeaching = getJson(owner, "/api/runs/" + actRunId + "/reader/teaching?mode=GUIDED");
    assertEquals("2.2", actTeaching.path("schema").asText());
    assertEquals("INDEPENDENT", actTeaching.path("mode").asText(), "activities-v1 应强制独立模式");
    assertTrue(actTeaching.path("watermark").path("totalActions").asInt() > 0);

    // 2) 可写模板 shipping-v1：preview + launch + 真实 CAS 写入 shipping.js。
    var shipPreview =
        postJson(
            owner,
            "/api/lessons/preview",
            Map.of(
                "templateId", "shipping-v1",
                "connectionId", LessonLaunchService.BUILTIN_DEMO_CONNECTION_ID,
                "locale", "zh-CN"));
    assertEquals("BUILTIN_DEMO_HARNESS", shipPreview.path("endpointCategory").asText());
    String shipKey = "demo-ship-" + UUID.randomUUID();
    var shipLaunch =
        postJsonWithKey(
            owner,
            "/api/lessons/launches",
            shipKey,
            Map.of("previewToken", shipPreview.path("previewToken").asText()));
    String shipRunId = waitForBoundRun(owner, shipLaunch.path("launchId").asText());
    waitUntilTerminal(shipRunId);
    var shipTeaching = getJson(owner, "/api/runs/" + shipRunId + "/reader/teaching?mode=GUIDED");
    assertEquals("2.2", shipTeaching.path("schema").asText());
    assertEquals("GUIDED", shipTeaching.path("mode").asText());
    assertTrue(shipTeaching.path("watermark").path("totalActions").asInt() > 0);

    // 校验 W01 或 S05 挂载了密码学 SHA-256 精确匹配的写前/写后两条记录材料，并可真实回读原文。
    var shipSnap = loader.loadOnce(shipRunId);
    var shipCandidates = TeachingRuleBook.buildCandidates(new TeachingEvidenceIndex(shipSnap));
    var diffCard =
        shipCandidates.stream()
            .filter(
                c ->
                    ("W01".equals(c.ruleKey()) || "S05".equals(c.ruleKey()))
                        && c.guided().materials().stream()
                            .anyMatch(
                                m -> "teaching.material.writeBeforeFile".equals(m.caption().key()))
                        && c.guided().materials().stream()
                            .anyMatch(
                                m -> "teaching.material.writeAfterSubmit".equals(m.caption().key())))
            .findFirst()
            .orElseThrow(
                () ->
                    new AssertionError(
                        "shipping-v1 真实 CAS 写入必须在 W01 或 S05 挂载写前/写后两条材料"));
    var beforeMat =
        diffCard.guided().materials().stream()
            .filter(m -> "teaching.material.writeBeforeFile".equals(m.caption().key()))
            .findFirst()
            .orElseThrow();
    var afterMat =
        diffCard.guided().materials().stream()
            .filter(m -> "teaching.material.writeAfterSubmit".equals(m.caption().key()))
            .findFirst()
            .orElseThrow();
    var beforeBasis =
        diffCard.guided().bases().stream()
            .filter(b -> beforeMat.basisIds().contains(b.id()))
            .findFirst()
            .orElseThrow();
    var afterBasis =
        diffCard.guided().bases().stream()
            .filter(b -> afterMat.basisIds().contains(b.id()))
            .findFirst()
            .orElseThrow();
    assertNotNull(beforeBasis.anchor());
    assertNotNull(afterBasis.anchor());
    assertNotEquals(beforeBasis.anchor().recordId(), afterBasis.anchor().recordId());

    var beforeContentResp =
        getJson(
            owner,
            "/api/runs/"
                + shipRunId
                + "/reader/records/"
                + beforeBasis.anchor().recordId()
                + "/content?revision="
                + beforeBasis.anchor().revision());
    var afterContentResp =
        getJson(
            owner,
            "/api/runs/"
                + shipRunId
                + "/reader/records/"
                + afterBasis.anchor().recordId()
                + "/content?revision="
                + afterBasis.anchor().revision());
    String beforeText = beforeContentResp.path("text").asText();
    String afterText = afterContentResp.path("text").asText();
    assertTrue(beforeText.contains("return 8;"), "写前记录应包含原始 shipping.js");
    assertFalse(beforeText.contains("items.length === 0"), "写前记录不应包含修复逻辑");
    assertTrue(afterText.contains("items.length === 0"), "写后提交记录应包含修复后的 shipping.js");
  }

  @Test
  void s06S07S08S09ProjectRealPersistedMechanismFactsViaSnapshotLoader() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    // 借用一次 builtin-demo-harness 真实运行生成有效 runId 与 agent/model 行。
    var preview =
        postJson(
            owner,
            "/api/lessons/preview",
            Map.of(
                "templateId", "activities-v1",
                "connectionId", LessonLaunchService.BUILTIN_DEMO_CONNECTION_ID,
                "locale", "zh-CN"));
    var launch =
        postJsonWithKey(
            owner,
            "/api/lessons/launches",
            "closure-facts-" + UUID.randomUUID(),
            Map.of("previewToken", preview.path("previewToken").asText()));
    String runId = waitForBoundRun(owner, launch.path("launchId").asText());
    waitUntilTerminal(runId);

    var baseSnap = loader.loadOnce(runId);
    assertFalse(baseSnap.models().isEmpty(), "真实运行至少包含一条模型调用");
    String modelCallId = baseSnap.models().getFirst().id();
    String now = Instant.now().toString();

    // S06：写入真实 ModelCallPayloadEntity（含完整 ContextBreakdown）。
    var breakdown =
        new ContextBreakdown(
            8192,
            2400,
            1220,
            Map.of("SYSTEM", 120, "TOOL_OUTPUTS", 800, "HISTORY", 300),
            CompactionTier.L2_SLIDING_SUMMARY,
            1180,
            49,
            List.of("tc-offload-1"),
            "checkpoint summary",
            List.of("art-1"),
            "retained excerpt",
            "anchor",
            new ContextBreakdown.CompactionDetail(
                List.of(new ContextBreakdown.OffloadDetail("tc-offload-1", "art-1", 4000, 300)),
                1,
                4,
                3,
                List.of("tc-keep-1"),
                1800,
                1220));
    payloads.save(
        new ModelCallPayloadEntity(
            modelCallId,
            runId,
            "[]",
            "[]",
            "ok",
            "[]",
            false,
            json.writeValueAsString(breakdown),
            CompactionTier.L2_SLIDING_SUMMARY.name(),
            now));

    // S07：写入真实候选与淘汰审计行。
    String memInjected = "mem-inj-" + UUID.randomUUID().toString().substring(0, 8);
    String memDropped = "mem-drop-" + UUID.randomUUID().toString().substring(0, 8);
    memoryAudits.saveAll(
        List.of(
            new RunMemoryAuditCandidateEntity(
                UUID.randomUUID().toString(),
                runId,
                "agent-1",
                memInjected,
                1,
                "SEMANTIC",
                "INJECTED",
                0.88,
                "SELECTED_TOP_K",
                "已注入项目约定：保留 CommonJS 导出",
                now),
            new RunMemoryAuditCandidateEntity(
                UUID.randomUUID().toString(),
                runId,
                "agent-1",
                memDropped,
                1,
                "EPISODIC",
                "BELOW_MIN_RELEVANCE",
                0.05,
                "max(bm25=0.02,vec=0.00)<0.12",
                "低相关旧记录已被门槛剔除",
                now)));

    // S08：写入真实检查点与费用预留/累计行。
    var limit = new RunCostLimitEntity(runId, 10000L, "price-s08-it", now, now);
    limit.reserve(1000L, now);
    limit.settle(1000L, 650L, false, now);
    costLimits.save(limit);
    var reservation =
        new CostReservationEntity(
            "res-" + UUID.randomUUID().toString().substring(0, 8),
            runId,
            1000L,
            "price-s08-it",
            "RESERVED",
            now,
            now);
    reservation.settle(650L, false, 0L, now);
    costReservations.save(reservation);
    checkpointStore.checkpoint(runId, CheckpointStage.BEFORE_TOOL, 1, 1, 250L, null);

    // S09：写入真实子任务账本、授权/摘要审计与一条已验证父模型输入引用块。
    String ledgerId = UUID.randomUUID().toString();
    String subCallId = "subcall-" + UUID.randomUUID().toString().substring(0, 8);
    String parentNodeId =
        baseSnap.planNodes().isEmpty() ? "node-parent-1" : baseSnap.planNodes().getFirst().nodeId();
    subagentLedger.record(
        new SubagentLedgerStore.Entry(
            ledgerId,
            runId,
            parentNodeId,
            subCallId,
            "inspect starter file",
            1,
            1,
            120,
            200,
            80,
            300L,
            SubagentLedgerStore.SUCCEEDED,
            now));
    subagentAudits.save(
        new SubagentDelegationAuditEntity(
            UUID.randomUUID().toString(),
            runId,
            ledgerId,
            subCallId,
            parentNodeId,
            "[\"read_authorized_file\"]",
            "Check activities.json enabled entries",
            "Enabled: 晨读, 观星",
            "RETURNED_UNVERIFIED_ADOPTION",
            null,
            now));
    String recId = "rec-sub-adopt-" + UUID.randomUUID().toString().substring(0, 8);
    evidenceRecords.save(
        new EvidenceRecordEntity(
            recId, 1, runId, null, null, null, null, "main", "MODEL_CALL", modelCallId, 99,
            "INPUT", EvidenceLedgerService.STATE_COMPLETE, "JSON", "RECONSTRUCTED", "v1",
            100L, 100L, null, now));
    evidenceBlocks.save(
        new EvidenceBlockEntity(
            recId, 1, "blk-sub-res", 0, 0, "TOOL", "TOOL_RESULT", null, null, subCallId,
            DIGEST, 0L, 60L, "COMPLETE"));

    // 通过真实 TeachingSnapshotLoader（REPEATABLE_READ）重读并投影。
    var snap = loader.loadOnce(runId);
    assertTrue(snap.contextMetadataByModelCall().containsKey(modelCallId));
    assertEquals(2, snap.memoryAuditCandidates().size());
    assertEquals(1, snap.subagentAudits().size());
    assertEquals(1, snap.checkpoints().size());
    assertEquals(1, snap.costReservations().size());

    // 额外注入含 memoryMatches 的装配快照以校验 S07 卡片输出。
    var snapWithMemoryMatch =
        new dev.workbench.store.TeachingSnapshot(
            snap.run(),
            snap.task(),
            snap.stopCause(),
            snap.lastRunSeq(),
            snap.evidenceVersion(),
            snap.models(),
            snap.tools(),
            snap.gatewayChecksByToolCall(),
            snap.records(),
            snap.blocks(),
            snap.links(),
            snap.planNodes(),
            snap.handoffs(),
            List.of(
                new dev.workbench.store.ReaderProjectionStore.AssemblyFact(
                    "agent-1",
                    now,
                    "def-1",
                    1,
                    List.of(),
                    List.of(),
                    "ROLE",
                    false,
                    0,
                    false,
                    null,
                    null,
                    List.of(),
                    List.of(),
                    List.of(),
                    Map.of(),
                    null,
                    List.of(
                        new dev.workbench.store.ReaderProjectionStore.MemoryMatchFact(
                            memInjected, "SEMANTIC", 0.88, "bm25=0.80", 1)))),
            snap.pendingApprovals(),
            snap.lessonTemplateId(),
            snap.lessonLaunchId(),
            snap.inputOrigins(),
            snap.subagentLedger(),
            snap.costReservations(),
            snap.costLimit(),
            snap.checkpoints(),
            snap.recoveryEvents(),
            snap.contextMetadataByModelCall(),
            snap.memoryAuditCandidates(),
            snap.subagentAudits());

    var candidates = TeachingRuleBook.buildCandidates(new TeachingEvidenceIndex(snapWithMemoryMatch));

    String targetModelActionId = "act_mc_" + modelCallId + "_d0";
    var s06 =
        candidates.stream()
            .filter(
                c -> "S06".equals(c.ruleKey()) && targetModelActionId.equals(c.anchorActionId()))
            .findFirst()
            .orElseThrow();
    String s06Json = json.writeValueAsString(s06.guided());
    assertTrue(s06Json.contains("teaching.s06.fact.compactionTier"));
    assertTrue(s06Json.contains("teaching.s06.fact.contextBudget"));
    assertTrue(s06Json.contains("teaching.s06.fact.compactionStages"));
    assertTrue(s06Json.contains("teaching.s06.fact.compactionActions"));
    assertTrue(s06Json.contains("teaching.s06.fact.segmentBreakdown"));
    assertTrue(s06Json.contains("HISTORY=300, SYSTEM=120, TOOL_OUTPUTS=800"));
    assertTrue(s06Json.contains("teaching.s06.limit.estimatedTokensNotVendor"));
    assertFalse(s06Json.contains("teaching.s06.limit.contextCompositionMissing"));

    var s07 =
        candidates.stream()
            .filter(c -> "S07".equals(c.ruleKey()))
            .findFirst()
            .orElseThrow();
    String s07Json = json.writeValueAsString(s07.guided());
    assertTrue(s07Json.contains("teaching.s07.fact.contentExcerpt"));
    assertTrue(s07Json.contains("teaching.s07.fact.candidateSummary"));
    assertTrue(s07Json.contains("teaching.s07.fact.droppedCandidateRow"));
    assertFalse(s07Json.contains("teaching.s07.limit.noCandidates"));
    assertFalse(s07Json.contains("teaching.s07.limit.noContent"));

    var s08 =
        candidates.stream()
            .filter(c -> "S08".equals(c.ruleKey()))
            .findFirst()
            .orElseThrow();
    String s08Json = json.writeValueAsString(s08.guided());
    assertTrue(s08Json.contains("teaching.s08.fact.costReservationRow"));
    assertTrue(s08Json.contains("teaching.s08.fact.checkpointSavedRow"));
    assertTrue(s08Json.contains("teaching.s08.fact.recoveryEventRow"));

    var s09 =
        candidates.stream()
            .filter(c -> "S09".equals(c.ruleKey()))
            .findFirst()
            .orElseThrow();
    String s09Json = json.writeValueAsString(s09.guided());
    assertTrue(s09Json.contains("teaching.s09.fact.grantedTools"));
    assertTrue(s09Json.contains("teaching.s09.fact.inputExcerpt"));
    assertTrue(s09Json.contains("teaching.s09.fact.outputExcerpt"));
    assertTrue(s09Json.contains("teaching.s09.fact.parentAdoptionObserved"));
    assertTrue(s09Json.contains(recId + "#blk-sub-res"));
    assertFalse(s09Json.contains("teaching.s09.limit.noInputOrReturn"));
    assertFalse(s09Json.contains("teaching.s09.limit.noGrantInheritance"));
    assertFalse(s09Json.contains("teaching.s09.limit.successNotAdoption"));
  }

  @Test
  void evaluationServiceLocalAgentV2RunsCleanlyUnderStrictPolicy() throws Exception {
    initializeAdminAndLogin();
    String batchId = evaluationService.start(SeedSuite.Variant.LOCAL_AGENT_V2);
    long deadline = System.currentTimeMillis() + 30_000;
    EvaluationStatus status = EvaluationStatus.RUNNING;
    while (System.currentTimeMillis() < deadline) {
      var batch = evaluations.get(batchId);
      status = batch.status();
      if (status != EvaluationStatus.RUNNING) break;
      Thread.sleep(100);
    }
    assertEquals(EvaluationStatus.COMPLETED, status, "LOCAL_AGENT_V2 在 allow-mock-runs=false 下也应正常完成");
  }

  private String waitForBoundRun(MockHttpSession owner, String launchId) throws Exception {
    long deadline = System.currentTimeMillis() + 20_000;
    while (System.currentTimeMillis() < deadline) {
      var view = getJson(owner, "/api/lessons/launches/" + launchId);
      String status = view.path("status").asText();
      String runId = view.path("runId").asText("");
      if (!runId.isBlank() && ("RUN_BOUND".equals(status) || "SCHEDULED".equals(status))) {
        return runId;
      }
      if ("INIT_FAILED".equals(status) || "NEEDS_ATTENTION".equals(status)) {
        fail("Lesson launch failed: " + view);
      }
      Thread.sleep(50);
    }
    fail("Lesson launch did not bind run in time: " + launchId);
    return null;
  }

  private void waitUntilTerminal(String runId) throws Exception {
    long deadline = System.currentTimeMillis() + 30_000;
    while (System.currentTimeMillis() < deadline) {
      if (!runStateStore.runSnapshot(runId).status().canCancel()) return;
      Thread.sleep(50);
    }
    fail("Run did not reach terminal status in 30s: " + runId);
  }

  private JsonNode getJson(MockHttpSession session, String path) throws Exception {
    var result = mvc.perform(get(path).session(session)).andExpect(status().isOk()).andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  private JsonNode postJson(MockHttpSession session, String path, Object body) throws Exception {
    var result =
        mvc.perform(
                post(path)
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andExpect(status().isOk())
            .andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  private JsonNode postJsonWithKey(MockHttpSession session, String path, String key, Object body)
      throws Exception {
    var result =
        mvc.perform(
                post(path)
                    .session(session)
                    .with(csrf())
                    .header("Idempotency-Key", key)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andReturn();
    int code = result.getResponse().getStatus();
    assertTrue(code == 200 || code == 202, "Expected 200/202, got " + code + ": " + result.getResponse().getContentAsString());
    return json.readTree(result.getResponse().getContentAsString());
  }

  private MockHttpSession initializeAdminAndLogin() throws Exception {
    String username = "closure-admin";
    String password = "ClosurePass!123456";
    JsonNode statusNode =
        json.readTree(
            mvc.perform(get("/api/auth/status"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    if (!statusNode.path("initialized").asBoolean(false)) {
      mvc.perform(
              post("/api/auth/initialize")
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      json.writeValueAsString(
                          Map.of(
                              "username", username,
                              "password", password,
                              "displayName", "Closure Owner",
                              "claimLegacyHistory", false))))
          .andExpect(status().isOk());
    }
    var res =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) res.getRequest().getSession(false);
  }
}
