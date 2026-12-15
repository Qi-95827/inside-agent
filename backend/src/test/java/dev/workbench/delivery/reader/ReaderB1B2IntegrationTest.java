package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.delivery.reader.ReaderDtos.ExperimentRequestDto;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblyPlanner;
import dev.workbench.framework.tool.VersionGuard;
import dev.workbench.framework.tool.VersionGuard.VersionCompareMode;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceChunkEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceChunkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.ReaderProjectionStore;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/** B1（SSE 续传、条件审批竞态、有界检索、相邻比较）与 B2（九大机制、E01/E02/E03 纯内存推演）完整集成测试。 */
@SpringBootTest(
    classes = dev.workbench.app.WorkbenchApplication.class,
    properties = "spring.datasource.url=jdbc:h2:mem:b1b2test;DB_CLOSE_DELAY=-1")
@AutoConfigureMockMvc
class ReaderB1B2IntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired EvidenceRecordRepository records;
  @Autowired EvidenceBlockRepository blocks;
  @Autowired EvidenceChunkRepository chunks;
  @Autowired ReaderProjectionStore readerStore;
  @Autowired ToolApprovalRequestRepository approvalRepo;

  @Test
  void b1SearchHandlesCrossChunkMatchesGapHolesValidationAndCrossUserIsolation()
      throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    MockHttpSession other = createSecondaryUserAndLogin(owner, "b1searchother");

    String runId = createMockRun(owner, "B1 搜索测试");
    String recId = "rec_b1_search_" + UUID.randomUUID().toString().substring(0, 8);
    // 构造 3 个分片并在第 2 片后制造缺口，测试跨片命中与空洞隔离
    String part0 = "alpha-prefix-ship";
    String part1 = "ping-target-token";
    String part2 = "ping-after-gap-shipping-end";
    byte[] p0b = part0.getBytes(StandardCharsets.UTF_8);
    byte[] p1b = part1.getBytes(StandardCharsets.UTF_8);
    byte[] p2b = part2.getBytes(StandardCharsets.UTF_8);
    long gapOffset = (long) p0b.length + p1b.length + 10L;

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
            UUID.randomUUID().toString(),
            0,
            "INPUT",
            EvidenceLedgerService.STATE_PARTIAL,
            "JSON",
            "RECONSTRUCTED",
            "v1",
            gapOffset + p2b.length,
            gapOffset + p2b.length + 50L,
            "GAP_HOLE_TEST",
            Instant.now().toString()));
    blocks.save(
        new EvidenceBlockEntity(
            recId,
            1,
            "blk_0",
            0,
            0,
            "user",
            "TEXT",
            null,
            null,
            null,
            "sha_0",
            0L,
            (long) (p0b.length + p1b.length),
            "PARTIAL"));

    chunks.save(new EvidenceChunkEntity(recId, 1, 0, 0L, p0b.length, part0, "c0"));
    chunks.save(new EvidenceChunkEntity(recId, 1, 1, (long) p0b.length, p1b.length, part1, "c1"));
    chunks.save(new EvidenceChunkEntity(recId, 1, 2, gapOffset, p2b.length, part2, "c2"));

    // 1. 跨分片匹配 "shipping" 应命中 2 次（part0+part1 跨界 & part2 内），绝不跨空洞匹配
    MvcResult res =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/search")
                    .session(owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "recordId", recId, "revision", 1, "literal", "shipping", "limit", 10))))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andReturn();
    JsonNode body = json.readTree(res.getResponse().getContentAsString());
    assertEquals(2, body.get("hits").size());
    assertTrue(body.get("scanComplete").asBoolean());
    assertEquals("PARTIAL", body.get("coverage").asText());

    // 2. 越权 404
    mvc.perform(
            post("/api/runs/" + runId + "/reader/search")
                .session(other)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of("recordId", recId, "revision", 1, "literal", "shipping"))))
        .andExpect(status().isNotFound());

    // 3. 超过 256 码点 422 / limit > 100 413
    mvc.perform(
            post("/api/runs/" + runId + "/reader/search")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "recordId", recId, "revision", 1, "literal", "a".repeat(257)))))
        .andExpect(status().isUnprocessableEntity());
    mvc.perform(
            post("/api/runs/" + runId + "/reader/search")
                .session(owner)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "recordId", recId, "revision", 1, "literal", "shipping", "limit", 101))))
        .andExpect(status().isPayloadTooLarge());
  }

  @Test
  void b1StreamResyncAndConcurrentConditionalApprovalConflictReturn409() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    MockHttpSession other = createSecondaryUserAndLogin(owner, "b1cmdother");
    String runId = createMockRun(owner, "B1 并发审批与流续传测试");

    // 1. SSE afterRunSeq 超前触发 resync_required，不伪造步数
    MvcResult sseRes =
        mvc.perform(
                get("/api/runs/" + runId + "/stream")
                    .param("afterRunSeq", "999999")
                    .session(owner))
            .andExpect(status().isOk())
            .andReturn();
    assertTrue(sseRes.getResponse().getContentAsString().contains("resync_required"));

    // 2. 插入真实待审批单并通过 reader overview 获取签发的 decisionToken
    String approvalId = UUID.randomUUID().toString();
    approvalRepo.save(
        new ToolApprovalRequestEntity(
            approvalId,
            runId,
            UUID.randomUUID().toString(),
            UUID.randomUUID().toString(),
            "write_authorized_file",
            1,
            "{\"expectedSha256\":\"abc\",\"content\":\"hi\"}",
            "MEDIUM",
            "写入文件审批",
            Instant.now().toString(),
            Instant.now().plusSeconds(300).toString(),
            null));

    MvcResult ovRes =
        mvc.perform(get("/api/runs/" + runId + "/reader").session(owner))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode ov = json.readTree(ovRes.getResponse().getContentAsString());
    JsonNode pendingItem = ov.get("pending").get(0);
    assertEquals("TOOL_APPROVAL", pendingItem.get("kind").asText());
    String decisionToken = pendingItem.get("decisionToken").asText();
    int expectedRev = pendingItem.get("expectedRevision").asInt();

    // 跨归属提交命令返回 404
    mvc.perform(
            post("/api/runs/" + runId + "/reader/commands/tool-approvals/" + approvalId)
                .session(other)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "expectedRevision",
                            expectedRev,
                            "decisionToken",
                            decisionToken,
                            "decision",
                            "APPROVE"))))
        .andExpect(status().isNotFound());

    // 两线程并发抢答同一审批单：严格一胜（200）、一败（409 DECISION_STALE）
    try (var pool = Executors.newFixedThreadPool(2)) {
      Callable<Integer> task =
          () ->
              mvc.perform(
                      post("/api/runs/" + runId + "/reader/commands/tool-approvals/" + approvalId)
                          .session(owner)
                          .with(csrf())
                          .contentType(MediaType.APPLICATION_JSON)
                          .content(
                              json.writeValueAsString(
                                  Map.of(
                                      "expectedRevision",
                                      expectedRev,
                                      "decisionToken",
                                      decisionToken,
                                      "decision",
                                      "APPROVE"))))
                  .andReturn()
                  .getResponse()
                  .getStatus();
      List<Future<Integer>> futures = pool.invokeAll(List.of(task, task));
      List<Integer> statuses = List.of(futures.get(0).get(), futures.get(1).get());
      assertEquals(1L, statuses.stream().filter(s -> s == 200).count(), statuses.toString());
      assertEquals(1L, statuses.stream().filter(s -> s == 409).count(), statuses.toString());
    }
  }

  @Test
  void b2ExperimentsMatchProductionPureFunctionsAndEnforceZeroSideEffectsAndE03Errors()
      throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    MockHttpSession other = createSecondaryUserAndLogin(owner, "b2expother");
    String runId = createMockRun(owner, "B2 纯内存推演与机制测试");

    // 验证纯函数与生产规则一致性
    var vgMatch = VersionGuard.compareVersion("sha_1", "sha_1", VersionCompareMode.STRICT_MATCH);
    var vgDiff = VersionGuard.compareVersion("sha_1", "sha_2", VersionCompareMode.STRICT_MATCH);
    assertTrue(vgMatch.matched());
    assertFalse(vgDiff.matched());
    assertEquals("expectedDiffers", vgDiff.reasonKey());

    var assemblyBase =
        AgentAssemblyPlanner.assemble(
            new AgentAssemblyPlanner.AssemblySnapshotInput(
                AgentRole.CODER,
                List.of(ToolKind.WORKSPACE_READ, ToolKind.WORKSPACE_WRITE),
                true,
                1,
                1),
            new AgentAssemblyPlanner.AssemblyGrants(
                true, true, Set.of(ToolKind.WORKSPACE_READ, ToolKind.WORKSPACE_WRITE)));
    var assemblyNoWrite =
        AgentAssemblyPlanner.assemble(
            new AgentAssemblyPlanner.AssemblySnapshotInput(
                AgentRole.CODER,
                List.of(ToolKind.WORKSPACE_READ, ToolKind.WORKSPACE_WRITE),
                true,
                1,
                1),
            new AgentAssemblyPlanner.AssemblyGrants(
                true, false, Set.of(ToolKind.WORKSPACE_READ, ToolKind.WORKSPACE_WRITE)));
    assertTrue(assemblyBase.effectiveToolNames().contains(ToolKind.WORKSPACE_WRITE.recordName()));
    assertFalse(
        assemblyNoWrite.effectiveToolNames().contains(ToolKind.WORKSPACE_WRITE.recordName()));
    assertEquals(
        "writeGrantRemoved",
        assemblyNoWrite.itemReasons().get(ToolKind.WORKSPACE_WRITE.recordName()));

    // 获取真实 runs 中的动作列表，验证机制索引与 E03 错误矩阵
    MvcResult mechRes =
        mvc.perform(get("/api/runs/" + runId + "/reader/mechanisms").session(owner))
            .andExpect(status().isOk())
            .andReturn();
    JsonNode mechs = json.readTree(mechRes.getResponse().getContentAsString());
    assertEquals(9, mechs.get("items").size());

    var facts = readerStore.loadFacts(runId);
    // 构造一条带写前 expectedSha256 的工具动作详情，验证 E01 推演
    String toolId = UUID.randomUUID().toString();
    String writerId = UUID.randomUUID().toString();
    var writeTrace =
        new ToolCallTrace(
            "{\"expectedSha256\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\",\"content\":\"return 0;\"}",
            List.of(new dev.workbench.framework.trace.GlassboxModels.GatewayCheck(
                "CAS_VERSION_GUARD", "CAS", "PASS", "", null,
                Map.of("expectedVersion", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "actualVersion", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"))),
            "{\"ok\":true}",
            false);
    var syntheticFacts =
        new ReaderProjectionStore.RunReaderFacts(
            facts.run(),
            facts.task(),
            facts.lastRunSeq(),
            facts.evidenceVersion(),
            facts.agents(),
            facts.models(),
            List.of(
                new dev.workbench.persistence.repository.view.ToolData(
                    toolId,
                    runId,
                    "COMPLETED",
                    Instant.now().toString(),
                    Instant.now().toString(),
                    writerId,
                    "write_authorized_file",
                    "{\"ok\":true}",
                    null,
                    5L,
                    1,
                    "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
                    null,
                    null,
                    null)),
            facts.modelPayloads(),
            Map.of(toolId, writeTrace),
            facts.records(),
            facts.blocks(),
            facts.links(),
            facts.lessonTemplateId(),
            facts.lessonLaunchId(),
            facts.planNodes(),
            facts.handoffs(),
            List.of(
                new ReaderProjectionStore.AssemblyFact(
                    writerId,
                    Instant.now().toString(),
                    "coder",
                    1,
                    List.of(
                        ToolKind.WORKSPACE_READ.recordName(),
                        ToolKind.WORKSPACE_WRITE.recordName()),
                    List.of(),
                    "CODER",
                    true,
                    1,
                    true,
                    "ws-1",
                    "sha")));

    var e01 =
        ReaderExperimentEngine.evaluate(
            syntheticFacts,
            new ExperimentRequestDto(
                "act_tc_" + toolId, 1, null, "cas-v1", "E01", "OBSERVED_VERSION_DIFFERS"));
    assertEquals("MATCH", e01.baseline().decision());
    assertEquals("CONFLICT", e01.alternative().decision());
    assertEquals("VERSION_CHECK", e01.alternative().stopAt());
    assertEquals("expectedDiffers", e01.alternative().reasonKey());

    var e02 =
        ReaderExperimentEngine.evaluate(
            syntheticFacts,
            new ExperimentRequestDto(
                "act_tc_" + toolId, 1, null, "assembly-v1", "E02", "REMOVE_WRITE_GRANT"));
    assertEquals("ALLOWED", e02.baseline().decision());
    assertTrue(e02.baseline().tools().contains(ToolKind.WORKSPACE_WRITE.recordName()));
    assertFalse(e02.alternative().tools().contains(ToolKind.WORKSPACE_WRITE.recordName()));
    assertEquals(
        "writeGrantRemoved",
        e02.alternative().itemReasons().get(ToolKind.WORKSPACE_WRITE.recordName()));

    // E03 HTTP 错位与版本异常测试（等待异步模拟运行产生动作）
    String firstActionId = null;
    for (int i = 0; i < 40; i++) {
      MvcResult actionsRes =
          mvc.perform(get("/api/runs/" + runId + "/reader/actions").session(owner))
              .andExpect(status().isOk())
              .andReturn();
      JsonNode itemsNode = json.readTree(actionsRes.getResponse().getContentAsString()).get("items");
      if (itemsNode != null && !itemsNode.isEmpty()) {
        firstActionId = itemsNode.get(0).get("actionId").asText();
        break;
      }
      Thread.sleep(100);
    }
    assertNotNull(firstActionId, "模拟运行应在有界时间内产生首个动作");

    // 校验 /reader/compare 对非 MODEL_CALL 或逆序返回的 INELIGIBLE 判定
    MvcResult cmpRes =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/compare")
                    .session(owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "left",
                                Map.of("actionId", firstActionId),
                                "right",
                                Map.of("actionId", firstActionId)))))
            .andExpect(status().isOk())
            .andReturn();
    assertFalse(
        json.readTree(cmpRes.getResponse().getContentAsString())
            .get("eligibility")
            .get("comparable")
            .asBoolean());

    // actionRevision 过期 -> 409 ACTION_CHANGED
    MvcResult conflictRes =
        mvc.perform(
                post("/api/runs/" + runId + "/reader/experiments")
                    .session(owner)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "actionId",
                                firstActionId,
                                "actionRevision",
                                999,
                                "ruleVersion",
                                "cas-v1",
                                "kind",
                                "E01",
                                "change",
                                "OBSERVED_VERSION_DIFFERS"))))
            .andExpect(status().isConflict())
            .andReturn();
    assertEquals(
        "ACTION_CHANGED",
        json.readTree(conflictRes.getResponse().getContentAsString()).get("code").asText());

    // 跨用户访问 -> 404
    mvc.perform(
            post("/api/runs/" + runId + "/reader/experiments")
                .session(other)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "actionId",
                            firstActionId,
                            "actionRevision",
                            1,
                            "ruleVersion",
                            "cas-v1",
                            "kind",
                            "E01",
                            "change",
                            "OBSERVED_VERSION_DIFFERS"))))
        .andExpect(status().isNotFound());
  }

  @Test
  void e01EvaluatesCompletedWriteEvenWhenResourceVersionIsPostWriteJson() throws Exception {
    MockHttpSession owner = initializeAdminAndLogin();
    String runId = createMockRun(owner, "E01 写后版本 JSON 兼容");
    var baseFacts = readerStore.loadFacts(runId);

    String preWriteSha = "1111111111111111111111111111111111111111111111111111111111111111";
    String postWriteSha = "2222222222222222222222222222222222222222222222222222222222222222";
    String encodedPostWrite =
        dev.workbench.framework.tool.ResourceVersion.encode(Map.of("shipping.js", postWriteSha));
    String toolCallId = "tc_write_post_json";

    var toolData =
        new dev.workbench.persistence.repository.view.ToolData(
            toolCallId,
            runId,
            "COMPLETED",
            Instant.now().toString(),
            Instant.now().toString(),
            "agent_impl",
            "write_authorized_file",
            "已修改授权文件",
            null,
            12L,
            1,
            encodedPostWrite,
            "mc_1",
            "call_w_1",
            "req:mc_1:0:0");
    var trace =
        new ToolCallTrace(
            "{\"expectedSha256\":\"" + preWriteSha + "\",\"content\":\"ok\"}",
            List.of(new dev.workbench.framework.trace.GlassboxModels.GatewayCheck(
                "CAS_VERSION_GUARD", "CAS", "PASS", "", null,
                Map.of("expectedVersion", preWriteSha, "actualVersion", preWriteSha))),
            "已修改授权文件",
            false,
            "mc_1",
            "call_w_1",
            "req:mc_1:0:0");
    var facts =
        new ReaderProjectionStore.RunReaderFacts(
            baseFacts.run(),
            baseFacts.task(),
            baseFacts.lastRunSeq(),
            baseFacts.evidenceVersion(),
            baseFacts.agents(),
            baseFacts.models(),
            List.of(toolData),
            baseFacts.modelPayloads(),
            Map.of(toolCallId, trace),
            baseFacts.records(),
            baseFacts.blocks(),
            baseFacts.links(),
            baseFacts.lessonTemplateId(),
            baseFacts.lessonLaunchId(),
            baseFacts.planNodes(),
            baseFacts.handoffs(),
            baseFacts.assemblies(),
            baseFacts.pendingApprovals(), baseFacts.stopCause());

    var result =
        ReaderExperimentEngine.evaluate(
            facts,
            new ExperimentRequestDto(
                "act_tc_" + toolCallId,
                1,
                null,
                "cas-v1",
                "E01",
                "OBSERVED_VERSION_DIFFERS"));
    assertEquals("MATCH", result.baseline().decision());
    assertEquals("CONFLICT", result.alternative().decision());
    assertEquals("VERSION_CHECK", result.alternative().stopAt());
    assertEquals("expectedDiffers", result.alternative().reasonKey());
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
                                "goal", goal,
                                "scenario", "normal",
                                "modelMode", "mock",
                                "maxRounds", 4,
                                "maxTools", 4))))
            .andExpect(status().isOk())
            .andReturn();
    return json.readTree(res.getResponse().getContentAsString()).get("runId").asText();
  }

  private MockHttpSession initializeAdminAndLogin() throws Exception {
    String username = "b1b2-shared-admin";
    String password = "LessonPass!123456";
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
                              "B1B2 Owner",
                              "claimLegacyHistory",
                              false))))
          .andExpect(status().isOk());
    } else {
      username = "a2-shared-admin";
    }
    var res =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("username", username, "password", password))))
            .andReturn();
    if (res.getResponse().getStatus() != 200) {
      res =
          mvc.perform(
                  post("/api/auth/login")
                      .with(csrf())
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          json.writeValueAsString(
                              Map.of("username", "b1b2-shared-admin", "password", password))))
              .andExpect(status().isOk())
              .andReturn();
    }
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
