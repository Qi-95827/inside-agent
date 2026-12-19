package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.CheckpointStage;
import dev.workbench.persistence.entity.CostReservationEntity;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.LessonLaunchEntity;
import dev.workbench.persistence.entity.ReaderInputOriginEntity;
import dev.workbench.persistence.entity.RunCostLimitEntity;
import dev.workbench.persistence.repository.CostReservationRepository;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.LessonLaunchRepository;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import dev.workbench.persistence.repository.RunCostLimitRepository;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.RunCheckpointStore;
import dev.workbench.store.RunStateStore;
import dev.workbench.store.TeachingSettings;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/** 真实 Spring Security / MockMvc 下的 2.2 教学 API 集成：开关、鉴权、无存储、令牌、反馈与输入边界。 */
@SpringBootTest(
    classes = dev.workbench.app.WorkbenchApplication.class,
    properties = "spring.datasource.url=jdbc:h2:mem:teaching22api;DB_CLOSE_DELAY=-1")
@AutoConfigureMockMvc
class TeachingApiIntegrationTest {
  private static final String DIGEST = "0123456789abcdef".repeat(4);

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired EvidenceRecordRepository records;
  @Autowired EvidenceBlockRepository blocks;
  @Autowired LessonLaunchRepository lessonLaunches;
  @Autowired ReaderInputOriginRepository inputOrigins;
  @Autowired ReaderProjectionStore readerStore;
  @Autowired JdbcTemplate jdbc;
  @Autowired RunStateStore runStateStore;
  @Autowired TeachingSettings settings;
  @Autowired CostReservationRepository costReservations;
  @Autowired RunCostLimitRepository costLimits;
  @Autowired RunCheckpointStore runCheckpoints;

  @Test
  void teachingApiIsOptionalAuthenticatedReadOnlyAndTokenBound() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    settings.setEnabled(false);
    String suffix = UUID.randomUUID().toString().substring(0, 8);
    String runId = createMockRun(owner, "教学 2.2 API 集成");
    waitUntilTerminal(runId);

    // 开关默认关闭时：没有可选能力、直接访问 503，仍保留旧 2.1 阅读路径。
    var overviewOff = getJson(owner, "/api/runs/" + runId + "/reader");
    assertTrue(overviewOff.path("capabilities").path("teachingContrastV1").isMissingNode());
    var disabled =
        mvc.perform(get("/api/runs/" + runId + "/reader/teaching").session(owner))
            .andExpect(status().isServiceUnavailable())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
            .andReturn();
    assertEquals(
        "READER_UNAVAILABLE",
        json.readTree(disabled.getResponse().getContentAsString()).path("code").asText());

    settings.setEnabled(true);
    var overviewOn = getJson(owner, "/api/runs/" + runId + "/reader");
    assertTrue(overviewOn.path("capabilities").path("teachingContrastV1").asBoolean());

    MockHttpSession other = createSecondaryUserAndLogin(owner, "teaching-other");
    mvc.perform(get("/api/runs/" + runId + "/reader/teaching").session(other))
        .andExpect(status().isNotFound());

    // 插入一次纯文字输入/输出的留存记录；不经过新来源表，验证旧运行只读路径与 B01 降级。
    String modelId = "mt-" + suffix;
    String recIn = "rec-t-in-" + suffix;
    String recOut = "rec-t-out-" + suffix;
    String time = Instant.now().toString();
    records.save(
        new EvidenceRecordEntity(
            recIn,
            1,
            runId,
            null,
            null,
            null,
            null,
            "main",
            "MODEL_CALL",
            modelId,
            0,
            "INPUT",
            EvidenceLedgerService.STATE_COMPLETE,
            "JSON",
            "RECONSTRUCTED",
            "v1",
            120L,
            120L,
            null,
            time));
    records.save(
        new EvidenceRecordEntity(
            recOut,
            1,
            runId,
            null,
            null,
            null,
            null,
            "main",
            "MODEL_CALL",
            modelId,
            0,
            "OUTPUT",
            EvidenceLedgerService.STATE_COMPLETE,
            "JSON",
            "RECONSTRUCTED",
            "v1",
            120L,
            120L,
            null,
            time));
    blocks.save(
        new EvidenceBlockEntity(
            recIn,
            1,
            "blk-user",
            0,
            0,
            "USER",
            "TEXT",
            null,
            null,
            null,
            DIGEST,
            0L,
            60L,
            "COMPLETE"));
    blocks.save(
        new EvidenceBlockEntity(
            recOut,
            1,
            "blk-assistant",
            0,
            0,
            "ASSISTANT",
            "TEXT",
            null,
            null,
            null,
            DIGEST,
            0L,
            60L,
            "COMPLETE"));
    String modelActionId = "act_mc_" + modelId + "_d0";
    String teachingPath =
        "/api/runs/" + runId + "/reader/teaching?focus=ACTION&actionId=" + modelActionId;

    var pageResult =
        mvc.perform(get(teachingPath).session(owner))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
            .andReturn();
    String rawPage = pageResult.getResponse().getContentAsString();
    assertFalse(rawPage.contains("correctChoiceId"));
    assertFalse(rawPage.contains("correctExplanation"));
    JsonNode page = json.readTree(rawPage);
    assertEquals("2.2", page.path("schema").asText());
    assertEquals("GUIDED", page.path("mode").asText());
    assertEquals("B01", page.path("primary").path("ruleKey").asText());
    assertEquals("READY", page.path("state").asText());
    assertEquals(TeachingRules.RULE_SET_VERSION, page.path("ruleSetVersion").asText());
    assertTrue(page.path("watermark").path("totalActions").asInt() > 0);
    String token = page.path("snapshotToken").asText();
    assertFalse(token.isBlank());
    JsonNode primary = page.path("primary");
    String cardId = primary.path("cardId").asText();
    JsonNode prompt = primary.path("prompt");
    String promptId = prompt.path("id").asText();
    String insufficientChoice = null;
    String enoughChoice = null;
    for (var choice : prompt.path("choices")) {
      if ("teaching.choice.insufficient".equals(choice.path("label").path("key").asText()))
        insufficientChoice = choice.path("id").asText();
      if ("teaching.choice.enough".equals(choice.path("label").path("key").asText()))
        enoughChoice = choice.path("id").asText();
    }
    assertNotNull(insufficientChoice);
    assertNotNull(enoughChoice);
    long recordCount = records.count();
    long blockCount = blocks.count();
    long runSeq = page.path("watermark").path("lastRunSeq").asLong();

    // CSRF、答案正确/错误/主动揭示，以及只计算不落库。
    var request = new LinkedHashMap<String, Object>();
    request.put("snapshotToken", token);
    request.put("focus", Map.of("kind", "ACTION", "actionId", modelActionId));
    request.put("cardId", cardId);
    request.put("promptId", promptId);
    request.put("mode", "GUIDED");
    request.put("op", "ANSWER");
    request.put("choiceId", insufficientChoice);
    String bodyJson = json.writeValueAsString(request);
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .contentType(MediaType.APPLICATION_JSON)
                .content(bodyJson))
        .andExpect(status().isForbidden());
    var right =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/teaching/evaluate")
                    .session(owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(bodyJson))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "private, no-store"))
            .andReturn();
    JsonNode rightBody = json.readTree(right.getResponse().getContentAsString());
    assertEquals("CORRECT", rightBody.path("verdict").asText());
    assertEquals("TRANSFER", rightBody.path("next").asText());
    assertTrue(rightBody.path("revealedCard").isMissingNode());
    assertFalse(rightBody.path("explanation").get(0).path("key").asText().isBlank());

    request.put("choiceId", enoughChoice);
    var wrong = postEvaluate(owner, runId, json.writeValueAsString(request));
    assertEquals("INCORRECT", wrong.path("verdict").asText());
    assertEquals("RETRY", wrong.path("next").asText());

    request.put("op", "REVEAL");
    request.remove("choiceId");
    var reveal = postEvaluate(owner, runId, json.writeValueAsString(request));
    assertEquals("REVEALED", reveal.path("verdict").asText());
    assertEquals("RETURN", reveal.path("next").asText());
    assertEquals(cardId, reveal.path("revealedCard").path("cardId").asText());
    assertEquals(
        "teaching.b01.title", reveal.path("revealedCard").path("title").path("key").asText());
    assertEquals(recordCount, records.count());
    assertEquals(blockCount, blocks.count());
    assertEquals(runSeq, page.path("watermark").path("lastRunSeq").asLong());

    // 独立模式：标题中性、事实/限制/原理不下发，选项标签不含角色/答案暗示。
    var independentPage = getJson(owner, teachingPath + "&mode=INDEPENDENT");
    assertEquals("INDEPENDENT", independentPage.path("mode").asText());
    var independent = independentPage.path("primary");
    assertEquals("teaching.independent.title", independent.path("title").path("key").asText());
    assertTrue(independent.path("facts").isEmpty());
    assertTrue(independent.path("limits").isEmpty());
    assertTrue(independent.path("principleKey").isMissingNode());
    for (var choice : independent.path("prompt").path("choices")) {
      assertTrue(choice.path("label").path("key").asText().startsWith("teaching.choice.option."));
    }
    request.put("mode", "INDEPENDENT");
    request.put("op", "ANSWER");
    request.put("choiceId", insufficientChoice);
    request.put("snapshotToken", independentPage.path("snapshotToken").asText());
    assertEquals(
        "CORRECT",
        postEvaluate(owner, runId, json.writeValueAsString(request)).path("verdict").asText());
    request.put("choiceId", enoughChoice);
    request.put("op", "REVEAL");
    request.remove("choiceId");
    request.put("mode", "INDEPENDENT");
    var revealIndependent = postEvaluate(owner, runId, json.writeValueAsString(request));
    assertEquals(
        "teaching.b01.title",
        revealIndependent.path("revealedCard").path("title").path("key").asText(),
        "REVEAL 返回同卡引导版");

    // 卡片切换 GET：同水位成功、篡改令牌 409、未知卡 422、缺参数 422。
    var card =
        getJson(
            owner,
            "/api/runs/"
                + runId
                + "/reader/teaching/"
                + cardId
                + "?snapshotToken="
                + token
                + "&focus=ACTION&actionId="
                + modelActionId
                + "&mode=GUIDED");
    assertEquals(cardId, card.path("cardId").asText());
    assertEquals("B01", card.path("ruleKey").asText());
    mvc.perform(
            get("/api/runs/" + runId + "/reader/teaching/" + cardId)
                .session(owner)
                .param("snapshotToken", "bad-token")
                .param("focus", "ACTION")
                .param("actionId", modelActionId)
                .param("mode", "GUIDED"))
        .andExpect(status().isConflict());
    mvc.perform(
            get("/api/runs/" + runId + "/reader/teaching/" + cardId)
                .session(owner)
                .param("snapshotToken", token)
                .param("focus", "ACTION")
                .param("actionId", modelActionId)
                .param("mode", "INDEPENDENT"))
        .andExpect(status().isConflict());
    mvc.perform(
            get("/api/runs/" + runId + "/reader/teaching/" + cardId)
                .session(owner)
                .param("focus", "ACTION")
                .param("actionId", modelActionId)
                .param("mode", "GUIDED"))
        .andExpect(status().isUnprocessableEntity());

    // 输入边界：混传、缺必填、非法枚举、无效计数/选项全部 422；超长计数字符串 413。
    for (String bad :
        List.of(
            "?focus=ACTION",
            "?focus=OUTCOME&actionId=act_outcome_" + runId,
            "?focus=BRANCH",
            "?focus=BRANCH&branchId=missing-branch",
            "?mode=OTHER",
            "?focus=ACTION&actionId=not-an-action")) {
      mvc.perform(get("/api/runs/" + runId + "/reader/teaching" + bad).session(owner))
          .andExpect(status().isUnprocessableEntity());
    }
    mvc.perform(
            get("/api/runs/" + runId + "/reader/teaching?focus=OUTCOME&branchId=main")
                .session(owner))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(
            get("/api/runs/"
                    + runId
                    + "/reader/teaching/unknown-card?snapshotToken="
                    + token
                    + "&focus=ACTION&actionId="
                    + modelActionId
                    + "&mode=GUIDED")
                .session(owner))
        .andExpect(status().isUnprocessableEntity());

    var malformed = new LinkedHashMap<>(request);
    malformed.put("snapshotToken", token);
    malformed.put("mode", "GUIDED");
    malformed.put("op", "ANSWER");
    malformed.put("choiceId", enoughChoice);
    malformed.put("count", "1");
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(malformed)))
        .andExpect(status().isUnprocessableEntity());
    malformed.remove("count");
    malformed.put("choiceId", "not-a-server-choice");
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(malformed)))
        .andExpect(status().isUnprocessableEntity());
    malformed.put("choiceId", enoughChoice);
    malformed.put("promptId", "wrong-prompt");
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(malformed)))
        .andExpect(status().isUnprocessableEntity());
    malformed.put("promptId", promptId);
    malformed.put("op", "REVEAL");
    malformed.put("count", "1234567890");
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(malformed)))
        .andExpect(status().isPayloadTooLarge());
    malformed.remove("count");
    malformed.put("choiceId", enoughChoice);
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(malformed)))
        .andExpect(status().isUnprocessableEntity());

    // 新证据到达（同水位下插入未发布/新的事实）使旧 token 409，重新读取后旧答案不得自动沿用。
    String recOut2 = "rec-t-out2-" + suffix;
    records.save(
        new EvidenceRecordEntity(
            recOut2,
            1,
            runId,
            null,
            null,
            null,
            null,
            "main",
            "MODEL_CALL",
            "mt2-" + suffix,
            0,
            "INPUT",
            EvidenceLedgerService.STATE_COMPLETE,
            "JSON",
            "RECONSTRUCTED",
            "v1",
            80L,
            80L,
            null,
            time));
    blocks.save(
        new EvidenceBlockEntity(
            recOut2,
            1,
            "blk-user2",
            0,
            0,
            "USER",
            "TEXT",
            null,
            null,
            null,
            DIGEST,
            0L,
            40L,
            "COMPLETE"));
    var staleRequest = new LinkedHashMap<String, Object>();
    staleRequest.put("snapshotToken", token);
    staleRequest.put("focus", Map.of("kind", "ACTION", "actionId", modelActionId));
    staleRequest.put("cardId", cardId);
    staleRequest.put("promptId", promptId);
    staleRequest.put("mode", "GUIDED");
    staleRequest.put("op", "ANSWER");
    staleRequest.put("choiceId", insufficientChoice);
    var stale =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/teaching/evaluate")
                    .session(owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(staleRequest)))
            .andExpect(status().isConflict())
            .andReturn();
    assertEquals(
        "TEACHING_STALE",
        json.readTree(stale.getResponse().getContentAsString()).path("code").asText());
    mvc.perform(
            get("/api/runs/"
                    + runId
                    + "/reader/teaching/"
                    + cardId
                    + "?snapshotToken="
                    + token
                    + "&focus=ACTION&actionId="
                    + modelActionId
                    + "&mode=GUIDED")
                .session(owner))
        .andExpect(status().isConflict());
    var refreshed = getJson(owner, teachingPath);
    String refreshedToken = refreshed.path("snapshotToken").asText();
    assertNotEquals(token, refreshedToken);
    // D14：这次附表变化没有经过证据 ledger，水位完全没变；只靠 evidenceVersion/seq 不能发现。事实指纹必须发现它。
    assertEquals(
        page.path("watermark").path("evidenceVersion").asText(),
        refreshed.path("watermark").path("evidenceVersion").asText());
    assertEquals(
        page.path("watermark").path("lastRunSeq").asText(),
        refreshed.path("watermark").path("lastRunSeq").asText());
    staleRequest.put("snapshotToken", refreshedToken);
    assertEquals(
        "CORRECT",
        postEvaluate(owner, runId, json.writeValueAsString(staleRequest)).path("verdict").asText());

    // 再次关闭开关，持有旧 token 也不能继续读取/判分。
    settings.setEnabled(false);
    mvc.perform(
            post("/api/runs/" + runId + "/reader/teaching/evaluate")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(staleRequest)))
        .andExpect(status().isServiceUnavailable());
    settings.setEnabled(true);
  }

  private JsonNode postEvaluate(MockHttpSession session, String runId, String body)
      throws Exception {
    var result =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/teaching/evaluate")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body))
            .andExpect(status().isOk())
            .andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  @Test
  void serverTightensGuidedRequestToIndependentForAnExplicitMigrationLaunch() throws Exception {
    settings.setEnabled(true);
    MockHttpSession owner = initializeAdminAndLogin();
    String suffix = UUID.randomUUID().toString().substring(0, 8);
    String runId = createMockRun(owner, "盲测独立模式 " + suffix);
    waitUntilTerminal(runId);
    String now = Instant.now().toString();
    lessonLaunches.save(
        new LessonLaunchEntity(
            "launch-" + suffix,
            "owner-" + suffix,
            "idem-" + suffix,
            DIGEST,
            "activities-v1",
            "1",
            "mock",
            DIGEST,
            null,
            null,
            null,
            null,
            "zh-CN",
            null,
            runId,
            "COMPLETED",
            1,
            null,
            null,
            now,
            now));
    try {
      var page = getJson(owner, "/api/runs/" + runId + "/reader/teaching?mode=GUIDED");
      assertEquals("INDEPENDENT", page.path("mode").asText());
      assertTrue(page.path("snapshotToken").asText().length() > 0);
      var primary = page.path("primary");
      assertEquals("teaching.independent.title", primary.path("title").path("key").asText());
      assertTrue(primary.path("facts").isEmpty());
      assertTrue(primary.path("limits").isEmpty());
      assertTrue(primary.path("principleKey").isMissingNode());
      assertTrue(primary.path("prompt").isMissingNode());
      String cardId = primary.path("cardId").asText();
      var card =
          getJson(
              owner,
              "/api/runs/"
                  + runId
                  + "/reader/teaching/"
                  + cardId
                  + "?snapshotToken="
                  + page.path("snapshotToken").asText()
                  + "&focus=OUTCOME&mode=GUIDED");
      assertEquals("teaching.independent.title", card.path("title").path("key").asText());
      assertTrue(card.path("facts").isEmpty());
      assertTrue(card.path("limits").isEmpty());
    } finally {
      settings.setEnabled(false);
    }
  }

  @Test
  void readerInputOriginRowsAreLoadedIntoSnapshotWithCascadeReadyMetadataOnly() throws Exception {
    settings.setEnabled(true);
    MockHttpSession owner = initializeAdminAndLogin();
    String suffix = UUID.randomUUID().toString().substring(0, 8);
    String runId = createMockRun(owner, "B 元数据读取 " + suffix);
    waitUntilTerminal(runId);
    String recId = "rec-origin-" + suffix;
    String blockId = "blk-origin-" + suffix;
    String now = Instant.now().toString();
    records.save(
        new EvidenceRecordEntity(
            recId,
            1,
            runId,
            null,
            null,
            null,
            null,
            "main",
            "MODEL_CALL",
            "m-" + suffix,
            0,
            "INPUT",
            EvidenceLedgerService.STATE_COMPLETE,
            "JSON",
            "RECONSTRUCTED",
            "v1",
            80L,
            80L,
            null,
            now));
    blocks.save(
        new EvidenceBlockEntity(
            recId,
            1,
            blockId,
            0,
            0,
            "USER",
            "TEXT",
            null,
            null,
            null,
            DIGEST,
            0L,
            40L,
            "COMPLETE"));
    inputOrigins.save(
        new ReaderInputOriginEntity(
            "orig-" + suffix,
            runId,
            recId,
            1,
            blockId,
            "att-receiver-" + suffix,
            "node-dep-" + suffix,
            "WORKFLOW_ATTEMPT",
            "node-source-" + suffix,
            "att-source-" + suffix,
            0,
            "RESULT",
            null,
            "DERIVED_FROM",
            1));
    var snapshot = readerStore.loadTeachingSnapshot(runId).orElseThrow();
    assertEquals(1, snapshot.inputOrigins().size());
    var origin = snapshot.inputOrigins().getFirst();
    assertEquals(recId, origin.recordId());
    assertEquals(blockId, origin.blockId());
    assertEquals("DERIVED_FROM", origin.relationKind());
    assertEquals(1, origin.schemaVersion());
    // 外键目标块删除后，来源元数据随块级联清理（不依赖应用层补删）。
    jdbc.update(
        "delete from evidence_blocks where record_id=? and revision=1 and block_id=?",
        recId,
        blockId);
    assertTrue(inputOrigins.findById("orig-" + suffix).isEmpty());
    settings.setEnabled(false);
  }

  @Test
  void costLedgerPersistedByRepositoriesReplaysThroughAuthenticatedTeachingCard() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    settings.setEnabled(true);
    try {
      String suffix = UUID.randomUUID().toString().substring(0, 8);
      String runId = createMockRun(owner, "实际持久化费用账本的 S08 只读重放");
      waitUntilTerminal(runId);
      String time = Instant.now().toString();
      var limit = new RunCostLimitEntity(runId, 10000L, "price-ledger-test-" + suffix, time, time);
      limit.reserve(4000L, time);
      limit.settle(4000L, 3000L, false, time);
      limit.reserve(1500L, time);
      limit.settle(1500L, 0L, true, time);
      costLimits.save(limit);

      var settled =
          new CostReservationEntity(
              "cost-settled-" + suffix,
              runId,
              4000L,
              "price-ledger-test-" + suffix,
              "RESERVED",
              time,
              Instant.parse(time).plusMillis(1).toString());
      settled.settle(3000L, false, 0L, time);
      costReservations.save(settled);
      var cancelled =
          new CostReservationEntity(
              "cost-cancel-" + suffix,
              runId,
              2000L,
              "price-ledger-test-" + suffix,
              "RESERVED",
              Instant.parse(time).plusMillis(2).toString(),
              Instant.parse(time).plusMillis(2).toString());
      cancelled.cancel(time);
      costReservations.save(cancelled);
      var unknown =
          new CostReservationEntity(
              "cost-unknown-" + suffix,
              runId,
              1500L,
              "price-ledger-test-" + suffix,
              "RESERVED",
              Instant.parse(time).plusMillis(3).toString(),
              Instant.parse(time).plusMillis(3).toString());
      unknown.settle(null, true, 0L, time);
      costReservations.save(unknown);
      runCheckpoints.checkpoint(runId, CheckpointStage.BEFORE_TOOL, 1, 0, 500L, null);

      var page =
          getJson(owner, "/api/runs/" + runId + "/reader/teaching?mode=GUIDED&focus=OUTCOME");
      String token = page.path("snapshotToken").asText();
      assertFalse(token.isBlank());
      JsonNode summary = null;
      for (var related : page.path("related")) {
        if ("S08".equals(related.path("ruleKey").asText())) {
          summary = related;
          break;
        }
      }
      assertNotNull(summary, "已持久化费用账本的运行应从运行终点相关项到达 S08");
      String cardId = summary.path("cardId").asText();
      var card =
          getJson(
              owner,
              "/api/runs/"
                  + runId
                  + "/reader/teaching/"
                  + cardId
                  + "?snapshotToken="
                  + token
                  + "&mode=GUIDED&focus=OUTCOME");
      assertEquals("S08", card.path("ruleKey").asText());
      Map<String, JsonNode> facts = new LinkedHashMap<>();
      for (var fact : card.path("facts")) {
        if ("teaching.s08.fact.costReservationRow".equals(fact.path("key").asText())
            || "teaching.s08.fact.checkpointSavedRow".equals(fact.path("key").asText())
            || "teaching.s08.fact.recoveryEventRow".equals(fact.path("key").asText())) {
          // 同类逐笔行单独按顺序检查，不能覆盖成一条。
          facts.put(
              fact.path("key").asText() + "#" + fact.path("slots").get(0).path("value").asText(),
              fact);
        } else {
          facts.put(fact.path("key").asText(), fact);
        }
      }
      var cumulative = facts.get("teaching.s08.fact.costLimitCumulative");
      assertNotNull(cumulative, "loader 必须实际读到 run_cost_limits 的当前累计行");
      Map<String, String> values = new LinkedHashMap<>();
      for (var slot : cumulative.path("slots"))
        values.put(slot.path("name").asText(), slot.path("value").asText());
      assertEquals("10000", values.get("max"));
      assertEquals("1500", values.get("reserved"));
      assertEquals("3000", values.get("settled"));
      assertEquals("1", values.get("unknownCalls"));
      assertEquals("0", values.get("overage"));
      assertEquals(
          "3",
          facts
              .get("teaching.s08.fact.costReservationRowsCount")
              .path("slots")
              .get(0)
              .path("value")
              .asText());
      var first = facts.get("teaching.s08.fact.costReservationRow#1");
      var second = facts.get("teaching.s08.fact.costReservationRow#2");
      var third = facts.get("teaching.s08.fact.costReservationRow#3");
      assertNotNull(first);
      assertNotNull(second);
      assertNotNull(third);
      assertEquals("SETTLED", first.path("slots").get(1).path("value").asText());
      assertEquals("3000", first.path("slots").get(3).path("value").asText());
      assertEquals("CANCELLED", second.path("slots").get(1).path("value").asText());
      assertEquals("UNKNOWN", second.path("slots").get(3).path("value").asText());
      assertEquals("UNKNOWN", third.path("slots").get(1).path("value").asText());
      assertEquals("UNKNOWN", third.path("slots").get(3).path("value").asText());
      assertEquals(
          "1",
          facts
              .get("teaching.s08.fact.checkpointsSavedCount")
              .path("slots")
              .get(0)
              .path("value")
              .asText());
      var savedCheckpoint = facts.get("teaching.s08.fact.checkpointSavedRow#1");
      assertNotNull(savedCheckpoint);
      assertEquals("BEFORE_TOOL", savedCheckpoint.path("slots").get(1).path("value").asText());
      assertEquals("AGENTSCOPE", savedCheckpoint.path("slots").get(2).path("value").asText());
      assertEquals("3", savedCheckpoint.path("slots").get(3).path("value").asText());
      assertEquals("1", savedCheckpoint.path("slots").get(4).path("value").asText());
      assertEquals("0", savedCheckpoint.path("slots").get(5).path("value").asText());
      assertEquals("500", savedCheckpoint.path("slots").get(6).path("value").asText());
      Map<String, String> eventCounts = new LinkedHashMap<>();
      for (var slot : facts.get("teaching.s08.fact.recoveryEventCounts").path("slots")) {
        eventCounts.put(slot.path("name").asText(), slot.path("value").asText());
      }
      assertEquals("1", eventCounts.get("savedCheckpointRows"));
      assertTrue(Integer.parseInt(eventCounts.get("savedEvents")) >= 1);
      boolean sawSavedEvent =
          facts.entrySet().stream()
              .filter(entry -> entry.getKey().startsWith("teaching.s08.fact.recoveryEventRow#"))
              .anyMatch(
                  entry ->
                      "CHECKPOINT_SAVED"
                              .equals(entry.getValue().path("slots").get(1).path("value").asText())
                          && "NOT_RECORDED"
                              .equals(
                                  entry.getValue().path("slots").get(3).path("value").asText()));
      assertTrue(sawSavedEvent, "真实的 CHECKPOINT_SAVED 事件应随行元数据一并可读");
      assertTrue(card.path("prompt").isMissingNode() || card.path("prompt").isNull());
      for (var limitNode : card.path("limits")) {
        assertNotEquals(
            "teaching.s08.limit.noReservationOrCheckpoint", limitNode.path("key").asText());
      }
      assertTrue(card.toString().contains("teaching.s08.fact.costLedgerBoundary"));
      assertFalse(card.toString().contains("teaching.s08.fact.noCostOrCheckpointEvidence"));
      assertTrue(card.toString().contains("teaching.s08.fact.checkpointSavedBoundary"));
      assertTrue(card.toString().contains("teaching.s08.limit.checkpointRecoveryNotProven"));
      assertTrue(card.toString().contains("teaching.s08.fact.recoveryEventsBoundary"));
      assertTrue(card.toString().contains("teaching.s08.limit.recoveryEventNotProof"));
    } finally {
      settings.setEnabled(false);
    }
  }

  @Test
  void d13TeachingReadSwitchAndEvaluateCauseZeroDatabaseSideEffects() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    settings.setEnabled(true);
    try {
      String suffix = UUID.randomUUID().toString().substring(0, 8);
      String runId = createMockRun(owner, "D13 零副作用校验 " + suffix);
      waitUntilTerminal(runId);

      // 准备一条纯文字留存记录以获得带题目的 B01 主卡。
      String modelId = "mt-d13-" + suffix;
      String recIn = "rec-d13-in-" + suffix;
      String recOut = "rec-d13-out-" + suffix;
      String time = Instant.now().toString();
      records.save(
          new EvidenceRecordEntity(
              recIn, 1, runId, null, null, null, null, "main", "MODEL_CALL", modelId, 0,
              "INPUT", EvidenceLedgerService.STATE_COMPLETE, "JSON", "RECONSTRUCTED", "v1",
              80L, 80L, null, time));
      records.save(
          new EvidenceRecordEntity(
              recOut, 1, runId, null, null, null, null, "main", "MODEL_CALL", modelId, 0,
              "OUTPUT", EvidenceLedgerService.STATE_COMPLETE, "JSON", "RECONSTRUCTED", "v1",
              80L, 80L, null, time));
      blocks.save(
          new EvidenceBlockEntity(
              recIn, 1, "blk-d13-u", 0, 0, "USER", "TEXT", null, null, null, DIGEST, 0L, 40L,
              "COMPLETE"));
      blocks.save(
          new EvidenceBlockEntity(
              recOut, 1, "blk-d13-a", 0, 0, "ASSISTANT", "TEXT", null, null, null, DIGEST, 0L, 40L,
              "COMPLETE"));

      // 记录调用前全部关键表计数与运行状态/水位。
      long beforeRecords = jdbc.queryForObject("select count(*) from evidence_records", Long.class);
      long beforeBlocks = jdbc.queryForObject("select count(*) from evidence_blocks", Long.class);
      long beforeLinks = jdbc.queryForObject("select count(*) from evidence_links", Long.class);
      long beforeOrigins =
          jdbc.queryForObject("select count(*) from reader_input_origins", Long.class);
      long beforeEvents = jdbc.queryForObject("select count(*) from events", Long.class);
      long beforeApprovals =
          jdbc.queryForObject("select count(*) from tool_approval_requests", Long.class);
      long beforeCheckpoints = jdbc.queryForObject("select count(*) from checkpoints", Long.class);
      String beforeStatus =
          jdbc.queryForObject("select status from runs where id = ?", String.class, runId);
      Long beforeRunSeq =
          jdbc.queryForObject(
              "select coalesce(max(run_seq), 0) from events where run_id = ?", Long.class, runId);

      String actionId = "act_mc_" + modelId + "_d0";
      var page =
          getJson(owner, "/api/runs/" + runId + "/reader/teaching?focus=ACTION&actionId=" + actionId);
      String token = page.path("snapshotToken").asText();
      String cardId = page.path("primary").path("cardId").asText();
      String promptId = page.path("primary").path("prompt").path("id").asText();
      String rightChoice = null;
      String wrongChoice = null;
      for (var choice : page.path("primary").path("prompt").path("choices")) {
        if ("teaching.choice.insufficient".equals(choice.path("label").path("key").asText()))
          rightChoice = choice.path("id").asText();
        if ("teaching.choice.enough".equals(choice.path("label").path("key").asText()))
          wrongChoice = choice.path("id").asText();
      }
      assertNotNull(rightChoice);
      assertNotNull(wrongChoice);

      // 连续调用切卡 GET + POST evaluate（错/对 + REVEAL）。
      getJson(
          owner,
          "/api/runs/"
              + runId
              + "/reader/teaching/"
              + cardId
              + "?snapshotToken="
              + token
              + "&focus=ACTION&actionId="
              + actionId
              + "&mode=GUIDED");
      var req = new LinkedHashMap<String, Object>();
      req.put("snapshotToken", token);
      req.put("focus", Map.of("kind", "ACTION", "actionId", actionId));
      req.put("cardId", cardId);
      req.put("promptId", promptId);
      req.put("mode", "GUIDED");
      req.put("op", "ANSWER");
      req.put("choiceId", wrongChoice);
      assertEquals("INCORRECT", postEvaluate(owner, runId, json.writeValueAsString(req)).path("verdict").asText());
      req.put("choiceId", rightChoice);
      assertEquals("CORRECT", postEvaluate(owner, runId, json.writeValueAsString(req)).path("verdict").asText());
      req.put("op", "REVEAL");
      req.remove("choiceId");
      assertEquals("REVEALED", postEvaluate(owner, runId, json.writeValueAsString(req)).path("verdict").asText());

      // 断言全部表行数、运行状态与水位严格相等（0 写入、0 命令、0 副作用）。
      assertEquals(beforeRecords, jdbc.queryForObject("select count(*) from evidence_records", Long.class));
      assertEquals(beforeBlocks, jdbc.queryForObject("select count(*) from evidence_blocks", Long.class));
      assertEquals(beforeLinks, jdbc.queryForObject("select count(*) from evidence_links", Long.class));
      assertEquals(beforeOrigins, jdbc.queryForObject("select count(*) from reader_input_origins", Long.class));
      assertEquals(beforeEvents, jdbc.queryForObject("select count(*) from events", Long.class));
      assertEquals(beforeApprovals, jdbc.queryForObject("select count(*) from tool_approval_requests", Long.class));
      assertEquals(beforeCheckpoints, jdbc.queryForObject("select count(*) from checkpoints", Long.class));
      assertEquals(beforeStatus, jdbc.queryForObject("select status from runs where id = ?", String.class, runId));
      assertEquals(
          beforeRunSeq,
          jdbc.queryForObject(
              "select coalesce(max(run_seq), 0) from events where run_id = ?", Long.class, runId));
    } finally {
      settings.setEnabled(false);
    }
  }

  private JsonNode getJson(MockHttpSession session, String path) throws Exception {
    var result = mvc.perform(get(path).session(session)).andExpect(status().isOk()).andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  private void waitUntilTerminal(String runId) throws Exception {
    long deadline = System.currentTimeMillis() + 30_000;
    while (System.currentTimeMillis() < deadline) {
      if (!runStateStore.runSnapshot(runId).status().canCancel()) return;
      Thread.sleep(50);
    }
    fail("mock run did not reach a terminal status in 30s: " + runId);
  }

  private String createMockRun(MockHttpSession session, String goal) throws Exception {
    MvcResult res =
        mvc.perform(
                post("/api/tasks")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "goal",
                                goal,
                                "scenario",
                                "normal",
                                "modelMode",
                                "mock",
                                "maxRounds",
                                1,
                                "maxTools",
                                1))))
            .andExpect(status().isOk())
            .andReturn();
    return json.readTree(res.getResponse().getContentAsString()).path("runId").asText();
  }

  private MockHttpSession initializeAdminAndLogin() throws Exception {
    String username = "teaching22-admin";
    String password = "TeachingPass!123456";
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
                              "username",
                              username,
                              "password",
                              password,
                              "displayName",
                              "Teaching Owner",
                              "claimLegacyHistory",
                              false))))
          .andExpect(status().isOk());
    }
    var res =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) res.getRequest().getSession(false);
  }

  private MockHttpSession createSecondaryUserAndLogin(MockHttpSession admin, String username)
      throws Exception {
    String uniqueUser = username + "-" + UUID.randomUUID().toString().substring(0, 6);
    String password = "OtherUser!123456";
    mvc.perform(
            post("/api/auth/users")
                .session(admin)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "username",
                            uniqueUser,
                            "password",
                            password,
                            "displayName",
                            "Other",
                            "role",
                            "USER"))))
        .andExpect(status().isOk());
    var res =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("username", uniqueUser, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) res.getRequest().getSession(false);
  }
}
