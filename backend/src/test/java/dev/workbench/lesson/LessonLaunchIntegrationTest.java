package dev.workbench.lesson;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunStatus;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.model.AgentModelProvider;
import dev.workbench.framework.model.ModelClient;
import dev.workbench.infrastructure.agentscope.AgentScopeModelClient;
import dev.workbench.orchestration.RunService;
import dev.workbench.persistence.repository.LessonLaunchRepository;
import dev.workbench.persistence.repository.PlanStateRepository;
import dev.workbench.persistence.repository.RunRepository;
import dev.workbench.persistence.repository.TaskRepository;
import dev.workbench.store.LessonLaunchStore;
import dev.workbench.store.RunStateStore;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import reactor.core.publisher.Flux;

/**
 * A2 真实首课预览、幂等启动、隔离小仓、故障注入与端到端阅读器贯通验证（02 §1–2 & 06 §2 A01/A02）。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a2_lesson_launch;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-a2-lesson",
      "workbench.model.allow-mock-runs=false",
      "workbench.outbound.allow-loopback=true"
    })
@AutoConfigureMockMvc
@Import(LessonLaunchIntegrationTest.DeterministicUserProviderConfig.class)
class LessonLaunchIntegrationTest {

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired LessonLaunchService lessonService;
  @Autowired LessonLaunchRepository launchRepo;
  @Autowired LessonLaunchStore launchStore;
  @Autowired LessonPreviewTokenService tokenService;
  @Autowired TaskRepository taskRepo;
  @Autowired RunRepository runRepo;
  @Autowired RunStateStore runStateStore;
  @Autowired RunService runService;

  @AfterEach
  void resetHooks() {
    lessonService.autoStartWorker = true;
    lessonService.injectedFault = LessonLaunchService.FaultPoint.NONE;
  }

  @Test
  void previewIdempotentDoubleClickRetryAfterExpiryCrossOwner404AndFullReaderFlow()
      throws Exception {
    MockHttpSession ownerA = initializeAdminAndLogin("a2owner-" + shortRand());
    MockHttpSession ownerB = createSecondaryUserAndLogin(ownerA, "a2other-" + shortRand());

    // 1. GET /api/lessons 仅返回内置模板元信息（无模型答案/脚本）
    String templatesJson =
        mvc.perform(get("/api/lessons").session(ownerA))
            .andExpect(status().isOk())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    JsonNode templates = json.readTree(templatesJson);
    assertEquals(2, templates.size());
    assertEquals("shipping-v1", templates.get(0).get("templateId").asText());
    assertEquals("activities-v1", templates.get(1).get("templateId").asText());
    assertFalse(templates.get(1).get("writeEnabled").asBoolean());

    // 2. 创建两个真实连接（保存不探测网络）：云端 BYOK 与本机 Ollama
    String byokId =
        createConnection(
            ownerA,
            "My DeepSeek",
            "DEEPSEEK",
            "https://api.deepseek.com",
            "deepseek-chat",
            "sk-test-byok-1234567890",
            true);
    String ollamaId =
        createConnection(
            ownerA,
            "Local Ollama",
            "OLLAMA",
            "http://127.0.0.1:11434/v1",
            "qwen2.5-coder:14b",
            null,
            true);

    // 预览只读边界：放大超限被 422 拒绝，跨人连接被 422 拒绝
    mvc.perform(
            post("/api/lessons/preview")
                .session(ownerA)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "templateId", "shipping-v1",
                            "connectionId", byokId,
                            "maxRounds", 99))))
        .andExpect(status().isUnprocessableEntity());

    mvc.perform(
            post("/api/lessons/preview")
                .session(ownerB)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of("templateId", "shipping-v1", "connectionId", byokId))))
        .andExpect(status().isUnprocessableEntity());

    // 3. 合法预览：分别检验 CLOUD_BYOK 与 LOCAL_OLLAMA 返回范畴与不可变摘要
    JsonNode ollamaPreview =
        postJsonOk(
            ownerA,
            "/api/lessons/preview",
            Map.of("templateId", "activities-v1", "connectionId", ollamaId, "locale", "zh-CN"));
    assertEquals("LOCAL_OLLAMA", ollamaPreview.get("endpointCategory").asText());
    assertFalse(ollamaPreview.get("writeEnabled").asBoolean());

    JsonNode byokNarrowPreview =
        postJsonOk(
            ownerA,
            "/api/lessons/preview",
            Map.of(
                "templateId", "shipping-v1",
                "connectionId", byokId,
                "locale", "zh-CN",
                "maxRounds", 4));
    assertEquals(4, byokNarrowPreview.get("limits").get("maxRounds").asInt());

    JsonNode byokPreview =
        postJsonOk(
            ownerA,
            "/api/lessons/preview",
            Map.of(
                "templateId", "shipping-v1",
                "connectionId", byokId,
                "locale", "zh-CN",
                "maxRounds", 6));
    assertEquals("CLOUD_BYOK", byokPreview.get("endpointCategory").asText());
    assertTrue(byokPreview.get("writeEnabled").asBoolean());
    assertEquals("shipping.js", byokPreview.get("writePaths").get(0).asText());
    assertEquals(6, byokPreview.get("limits").get("maxRounds").asInt());
    String previewToken = byokPreview.get("previewToken").asText();
    assertNotNull(previewToken);

    // 4. 故障点 1：并发双击同一 Idempotency-Key + 同一 previewToken -> 只建立一个仓、一条启动记录、一次运行
    String key1 = "idem-double-" + UUID.randomUUID();
    var latch = new CountDownLatch(1);
    var pool = Executors.newFixedThreadPool(2);
    String launchId;
    try {
      Future<MvcResult> f1 =
          pool.submit(
              () -> {
                assertTrue(latch.await(5, TimeUnit.SECONDS));
                return mvc.perform(
                        post("/api/lessons/launches")
                            .session(ownerA)
                            .with(csrf())
                            .header("Idempotency-Key", key1)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("previewToken", previewToken))))
                    .andReturn();
              });
      Future<MvcResult> f2 =
          pool.submit(
              () -> {
                assertTrue(latch.await(5, TimeUnit.SECONDS));
                return mvc.perform(
                        post("/api/lessons/launches")
                            .session(ownerA)
                            .with(csrf())
                            .header("Idempotency-Key", key1)
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(json.writeValueAsString(Map.of("previewToken", previewToken))))
                    .andReturn();
              });
      latch.countDown();
      MvcResult r1 = f1.get(10, TimeUnit.SECONDS);
      MvcResult r2 = f2.get(10, TimeUnit.SECONDS);
      assertEquals(202, r1.getResponse().getStatus());
      assertEquals(202, r2.getResponse().getStatus());
      JsonNode j1 = json.readTree(r1.getResponse().getContentAsString(StandardCharsets.UTF_8));
      JsonNode j2 = json.readTree(r2.getResponse().getContentAsString(StandardCharsets.UTF_8));
      assertEquals(j1.get("launchId").asText(), j2.get("launchId").asText());
      launchId = j1.get("launchId").asText();
    } finally {
      pool.shutdownNow();
    }

    // 等待异步建仓与运行到达终态
    JsonNode finalLaunch = waitForLaunchRun(ownerA, launchId, 15_000L);
    String runId = finalLaunch.get("runId").asText();
    assertNotNull(runId);
    RunStatus terminalStatus = waitForTerminalRun(runId, 15_000L);
    assertFalse(
        terminalStatus.canCancel(),
        () ->
            "运行应进入终态，实际="
                + terminalStatus
                + " body="
                + getRunDebug(ownerA, runId));
    // 测试仅模拟了读取且未修改 shipping.js，workflow-change 允许安全终止为 COMPLETED 或 BLOCKED
    assertTrue(
        terminalStatus == RunStatus.COMPLETED || terminalStatus == RunStatus.BLOCKED,
        () -> "非预期终态：" + terminalStatus + " body=" + getRunDebug(ownerA, runId));

    // 同键异体 -> 409 KEY_REUSED
    String otherPreviewToken = ollamaPreview.get("previewToken").asText();
    MvcResult reusedConflict =
        mvc.perform(
                post("/api/lessons/launches")
                    .session(ownerA)
                    .with(csrf())
                    .header("Idempotency-Key", key1)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("previewToken", otherPreviewToken))))
            .andExpect(status().isConflict())
            .andReturn();
    assertEquals(
        "KEY_REUSED",
        json.readTree(reusedConflict.getResponse().getContentAsString()).get("errorCode").asText());

    // 篡改/无效令牌换新键被 409 PREVIEW_STALE 拒绝
    mvc.perform(
            post("/api/lessons/launches")
                .session(ownerA)
                .with(csrf())
                .header("Idempotency-Key", "idem-tampered-" + UUID.randomUUID())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsString(Map.of("previewToken", previewToken + "x"))))
        .andExpect(status().isConflict());

    // 跨用户访问启动记录与运行阅读器一律返回 404 + no-store
    mvc.perform(get("/api/lessons/launches/{id}", launchId).session(ownerB))
        .andExpect(status().isNotFound())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
    mvc.perform(get("/api/runs/{id}/reader", runId).session(ownerB))
        .andExpect(status().isNotFound())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

    // 5. 验证 Reader 与机制索引完整贯通（03 §3 + 05 §1 + 首课 opportunity）
    JsonNode readerOverview =
        json.readTree(
            mvc.perform(get("/api/runs/{id}/reader", runId).session(ownerA))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString(StandardCharsets.UTF_8));
    assertEquals(
        "shipping-v1",
        readerOverview.get("capabilities").get("lessonTemplateId").asText());
    assertTrue(readerOverview.get("capabilities").get("planStages").isArray());

    JsonNode mechIndex =
        json.readTree(
            mvc.perform(get("/api/runs/{id}/reader/mechanisms", runId).session(ownerA))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString(StandardCharsets.UTF_8));
    assertEquals(9, mechIndex.get("items").size());
    boolean memoryDisabled = false;
    boolean loopObserved = false;
    for (JsonNode item : mechIndex.get("items")) {
      String topic = item.get("definition").get("topicKey").asText();
      if ("memory".equals(topic)) {
        memoryDisabled = "DISABLED".equals(item.get("availability").asText());
      }
      if ("loop".equals(topic)) {
        loopObserved = "OBSERVED".equals(item.get("availability").asText());
      }
    }
    assertTrue(memoryDisabled, "教学课默认关闭个人记忆与运行期 RAG，memory 应诚实标为 DISABLED");
    assertTrue(loopObserved, "真实多轮调用后 loop 机制应为 OBSERVED");

    // 验证停用连接后：新键被拒；但按原 Idempotency-Key + 原 previewToken 重送仍能找回既有 launchId
    disableConnection(ownerA, byokId);
    JsonNode idempotentReplay =
        postJsonAccepted(
            ownerA,
            "/api/lessons/launches",
            key1,
            Map.of("previewToken", previewToken));
    assertEquals(launchId, idempotentReplay.get("launchId").asText());
    MvcResult stalePolicy =
        mvc.perform(
                post("/api/lessons/launches")
                    .session(ownerA)
                    .with(csrf())
                    .header("Idempotency-Key", "idem-stale-conn-" + UUID.randomUUID())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("previewToken", previewToken))))
            .andReturn();
    assertTrue(
        stalePolicy.getResponse().getStatus() == 422
            || stalePolicy.getResponse().getStatus() == 409,
        "连接失效后再用旧预览启动必须拒绝，实际=" + stalePolicy.getResponse().getStatus());
  }

  @Test
  void faultInjectionCoversWorkspaceInterruptRollbackOnBindFailureAndPostCommitReconcile()
      throws Exception {
    MockHttpSession owner = initializeAdminAndLogin("a2fault-" + shortRand());
    String connId =
        createConnection(
            owner,
            "Fault BYOK",
            "DEEPSEEK",
            "https://api.deepseek.com",
            "deepseek-chat",
            "sk-fault-key-123456",
            true);

    // 故障点 A：建仓后中断（未转 READY）-> GET 纯读不推进 -> 租约过期对账恢复且不重建立仓
    lessonService.autoStartWorker = false;
    JsonNode preview1 =
        postJsonOk(
            owner,
            "/api/lessons/preview",
            Map.of("templateId", "activities-v1", "connectionId", connId, "locale", "zh-CN"));
    String keyA = "idem-ws-interrupt-" + UUID.randomUUID();
    JsonNode resA =
        postJsonAccepted(
            owner, "/api/lessons/launches", keyA, Map.of("previewToken", preview1.get("previewToken").asText()));
    String launchIdA = resA.get("launchId").asText();

    // GET 永远不推进 RESERVED 状态
    JsonNode afterGet =
        json.readTree(
            mvc.perform(get("/api/lessons/launches/{id}", launchIdA).session(owner))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    assertEquals(LessonLaunchStore.STATUS_RESERVED, afterGet.get("status").asText());

    lessonService.injectedFault = LessonLaunchService.FaultPoint.INTERRUPT_AFTER_WORKSPACE_CREATE;
    lessonService.initializeAndBind(launchIdA, null);
    var stuckRow = launchRepo.findById(launchIdA).orElseThrow();
    assertEquals(LessonLaunchStore.STATUS_INITIALIZING, stuckRow.getStatus());

    // 租约到期前用显式版本模拟对账接手前先验证过期陈旧版本不会误绑定
    assertThrows(
        LessonLaunchStore.StaleLaunchLeaseException.class,
        () ->
            launchStore.bindRunInTransaction(
                new LessonLaunchStore.LaunchBinding(launchIdA, 999),
                UUID.randomUUID().toString(),
                null,
                Instant.now().plusSeconds(30)));

    // 故障点 B：成本绑定故障回滚 -> 零孤立任务与运行
    lessonService.injectedFault = LessonLaunchService.FaultPoint.FAIL_COST_BIND_ON_RUN_BIND;
    long tasksBeforeFail = taskRepo.count();
    long runsBeforeFail = runRepo.count();
    JsonNode preview2 =
        postJsonOk(
            owner,
            "/api/lessons/preview",
            Map.of("templateId", "activities-v1", "connectionId", connId, "locale", "zh-CN"));
    String keyB = "idem-cost-fail-" + UUID.randomUUID();
    JsonNode resB =
        postJsonAccepted(
            owner, "/api/lessons/launches", keyB, Map.of("previewToken", preview2.get("previewToken").asText()));
    String launchIdB = resB.get("launchId").asText();
    lessonService.initializeAndBind(launchIdB, null);
    assertEquals(tasksBeforeFail, taskRepo.count(), "成本绑定失败不能遗留任何任务行");
    assertEquals(runsBeforeFail, runRepo.count(), "成本绑定失败不能遗留任何运行行");
    var failedRow = launchRepo.findById(launchIdB).orElseThrow();
    assertEquals(LessonLaunchStore.STATUS_NEEDS_ATTENTION, failedRow.getStatus());
    assertEquals(keyB, failedRow.getIdempotencyKey(), "失败记录仍需保留幂等键防止重送变二建");

    // 故障点 C：提交后丢失 SCHEDULED 回执 -> lease 过期进入 RECONCILE -> 按 runId 查已投递补齐 SCHEDULED 不二次派发
    lessonService.injectedFault = LessonLaunchService.FaultPoint.NONE;
    lessonService.autoStartWorker = false;
    JsonNode preview3 =
        postJsonOk(
            owner,
            "/api/lessons/preview",
            Map.of("templateId", "activities-v1", "connectionId", connId, "locale", "zh-CN"));
    String keyC = "idem-lost-ack-" + UUID.randomUUID();
    JsonNode resC =
        postJsonAccepted(
            owner, "/api/lessons/launches", keyC, Map.of("previewToken", preview3.get("previewToken").asText()));
    String launchIdC = resC.get("launchId").asText();

    // 让 RunDispatchService 跳过 SCHEDULED 回执更新
    var rowC0 = launchRepo.findById(launchIdC).orElseThrow();
    assertNotNull(rowC0);
    // 直接手工执行正常初始化（开启后模拟通知丢失先通过 Store 转 RECONCILE）
    lessonService.initializeAndBind(launchIdC, null);
    var rowCAfter = launchRepo.findById(launchIdC).orElseThrow();
    assertNotNull(rowCAfter.getRunId());
    waitForTerminalRun(rowCAfter.getRunId(), 15_000L);
    // 将行手动降回 RUN_BOUND + 过期租约模拟“提交绑定与派发已完成，但 SCHEDULED 回执丢失”
    launchStore.markFailure(
        launchIdC,
        rowCAfter.getStatus(),
        rowCAfter.getVersion(),
        LessonLaunchStore.STATUS_RUN_BOUND,
        rowCAfter.getWorkspaceId(),
        rowCAfter.getRunId(),
        null);
    long runsBeforeReconcile = runRepo.count();
    // 把 lease_until 置为过去时间
    launchRepo.findById(launchIdC).ifPresent(r -> {
      var updated =
          new dev.workbench.persistence.entity.LessonLaunchEntity(
              r.getLaunchId(),
              r.getOwnerId(),
              r.getIdempotencyKey(),
              r.getRequestDigest(),
              r.getTemplateId(),
              r.getTemplateVersion(),
              r.getConnectionId(),
              r.getPolicyDigest(),
              r.getMaxRounds(),
              r.getMaxTools(),
              r.getMaxSeconds(),
              r.getMaxCostMicros(),
              r.getLocale(),
              r.getWorkspaceId(),
              r.getRunId(),
              LessonLaunchStore.STATUS_RUN_BOUND,
              r.getVersion(),
              Instant.now().minusSeconds(60).toString(),
              null,
              r.getCreatedAt(),
              Instant.now().toString());
      launchRepo.saveAndFlush(updated);
    });
    lessonService.reconcileExpiredLeases();
    var reconciled = launchRepo.findById(launchIdC).orElseThrow();
    assertEquals(LessonLaunchStore.STATUS_SCHEDULED, reconciled.getStatus());
    assertEquals(runsBeforeReconcile, runRepo.count(), "对账绝不允许再次 create 新运行");
  }

  private MockHttpSession initializeAdminAndLogin(String _ignoredPrefix) throws Exception {
    String username = "a2-shared-admin";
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
                              "A2 Owner",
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
                            username,
                            "password",
                            password,
                            "displayName",
                            "Other User",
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
                            Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) res.getRequest().getSession(false);
  }

  private String createConnection(
      MockHttpSession session,
      String displayName,
      String providerType,
      String baseUrl,
      String modelName,
      String apiKey,
      boolean enabled)
      throws Exception {
    var body = new java.util.LinkedHashMap<String, Object>();
    body.put("displayName", displayName);
    body.put("providerType", providerType);
    body.put("baseUrl", baseUrl);
    body.put("modelName", modelName);
    body.put("apiKey", apiKey);
    body.put("enabled", enabled);
    body.put("isDefault", false);
    JsonNode node = postJsonOk(session, "/api/model-connections", body);
    return node.get("id").asText();
  }

  private void disableConnection(MockHttpSession session, String connId) throws Exception {
    mvc.perform(
            put("/api/model-connections/{id}", connId)
                .session(session)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "displayName",
                            "My DeepSeek",
                            "providerType",
                            "DEEPSEEK",
                            "baseUrl",
                            "https://api.deepseek.com",
                            "modelName",
                            "deepseek-chat",
                            "enabled",
                            false))))
        .andExpect(status().isOk());
  }

  private JsonNode postJsonOk(MockHttpSession session, String uri, Object body) throws Exception {
    String str =
        mvc.perform(
                post(uri)
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    return json.readTree(str);
  }

  private JsonNode postJsonAccepted(
      MockHttpSession session, String uri, String idemKey, Object body) throws Exception {
    String str =
        mvc.perform(
                post(uri)
                    .session(session)
                    .with(csrf())
                    .header("Idempotency-Key", idemKey)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andExpect(status().isAccepted())
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    return json.readTree(str);
  }

  private JsonNode waitForLaunchRun(MockHttpSession session, String launchId, long timeoutMs)
      throws Exception {
    long deadline = System.currentTimeMillis() + timeoutMs;
    while (System.currentTimeMillis() < deadline) {
      JsonNode node =
          json.readTree(
              mvc.perform(get("/api/lessons/launches/{id}", launchId).session(session))
                  .andExpect(status().isOk())
                  .andReturn()
                  .getResponse()
                  .getContentAsString(StandardCharsets.UTF_8));
      String status = node.get("status").asText();
      if ("SCHEDULED".equals(status) && !node.path("runId").isNull()) return node;
      if ("INIT_FAILED".equals(status) || "NEEDS_ATTENTION".equals(status)) {
        fail("教学启动进入失败状态: " + node.toPrettyString());
      }
      Thread.sleep(50L);
    }
    fail("等待教学启动绑定 runId 超时");
    return null;
  }

  private RunStatus waitForTerminalRun(String runId, long timeoutMs) throws Exception {
    long deadline = System.currentTimeMillis() + timeoutMs;
    while (System.currentTimeMillis() < deadline) {
      var snap = runStateStore.runSnapshot(runId);
      if (!snap.status().canCancel()) return snap.status();
      Thread.sleep(50L);
    }
    return runStateStore.runSnapshot(runId).status();
  }

  private static String shortRand() {
    return UUID.randomUUID().toString().substring(0, 6);
  }

  private String getRunDebug(MockHttpSession session, String runId) {
    try {
      return mvc.perform(get("/api/runs/{id}?includeEvents=true", runId).session(session))
          .andReturn()
          .getResponse()
          .getContentAsString(StandardCharsets.UTF_8);
    } catch (Exception e) {
      return e.getMessage();
    }
  }

  @TestConfiguration
  static class DeterministicUserProviderConfig {
    @Bean
    static BeanPostProcessor deterministicUserModelPostProcessor() {
      return new BeanPostProcessor() {
        @Override
        public Object postProcessAfterInitialization(Object bean, String beanName)
            throws BeansException {
          if (bean instanceof AgentModelProvider provider && provider.mode() == ModelMode.USER) {
            return new AgentModelProvider() {
              @Override
              public ModelMode mode() {
                return ModelMode.USER;
              }

              @Override
              public int configurationVersion() {
                return provider.configurationVersion();
              }

              @Override
              public ModelClient create(AgentExecutionRequest request) {
                return new AgentScopeModelClient(new LessonDeterministicProtocolModel());
              }
            };
          }
          return bean;
        }
      };
    }
  }

  /** 测试作用域两轮确定性协议模型：有单文件读授权则先读再总结，无工具则直接总结；绝不发生真实外网请求。 */
  static final class LessonDeterministicProtocolModel implements Model {
    private final AtomicInteger calls = new AtomicInteger();

    @Override
    public String getModelName() {
      return "a2-lesson-protocol-model";
    }

    @Override
    public int getContextWindowSize() {
      return 32_768;
    }

    @Override
    public Flux<ChatResponse> stream(
        List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
      int turn = calls.getAndIncrement();
      boolean hasToolResult =
          messages != null
              && messages.stream()
                  .anyMatch(
                      m ->
                          m.getContent() != null
                              && m.getContent().stream()
                                  .anyMatch(b -> b instanceof ToolResultBlock));
      boolean canRead =
          tools != null
              && tools.stream().anyMatch(t -> "read_authorized_file".equals(t.getName()));
      if (turn == 0 && !hasToolResult && canRead) {
        var use =
            ToolUseBlock.builder()
                .id("call_lesson_read_" + turn)
                .name("read_authorized_file")
                .input(Map.of())
                .build();
        return Flux.just(
            ChatResponse.builder()
                .id("resp-" + turn)
                .content(List.<ContentBlock>of(use))
                .usage(ChatUsage.builder().inputTokens(80).outputTokens(20).build())
                .finishReason("tool_calls")
                .build());
      }
      return Flux.just(
          ChatResponse.builder()
              .id("resp-" + turn)
              .content(
                  List.<ContentBlock>of(
                      TextBlock.builder().text("已完成授权文件读取并按规则完成检查。").build()))
              .usage(ChatUsage.builder().inputTokens(100).outputTokens(25).build())
              .finishReason("stop")
              .build());
    }
  }
}
