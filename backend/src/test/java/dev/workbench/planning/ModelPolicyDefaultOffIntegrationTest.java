package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.orchestration.RunService;
import dev.workbench.task.CostService;
import dev.workbench.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * B2：生产默认关闭（{@code allow-mock-runs=false} + {@code allow-host-legacy-key=false}）下的
 * 八入口统一模型策略与 BYOK 参考单价双校验。
 *
 * <p>直接创建 {@code POST /api/tasks} 与候选确认 {@code POST /api/plan-candidates/{id}/runs} 走同一套
 * 策略：缺连接/MOCK 返回 {@code 400 MODEL_CONNECTION_REQUIRED}，DEEPSEEK 返回
 * {@code 400 HOST_LEGACY_KEY_DISABLED}；BYOK 带参考单价时按 {@code "user_connection:" + connectionId}
 * 冻结/预留/结算，未配单价却要求费用硬预算返回 {@code 400 MODEL_REFERENCE_PRICE_REQUIRED}，
 * 仅 Token 上限照常放行；历史账本按真实历史键 {@code "user-connection"} 兼容读取。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:model_policy_default_off;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-model-policy-off",
      "workbench.model.allow-mock-runs=false",
      "workbench.model.allow-host-legacy-key=false",
      "workbench.retention.enabled=false"
    })
class ModelPolicyDefaultOffIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
  @Autowired JdbcTemplate db;
  @Autowired ModelConnectionService connections;
  @Autowired CostService costs;
  @Autowired WorkspaceService workspaces;
  @Autowired PlanCandidateService candidates;
  /** 真实派发计数器：直接创建与候选确认都经同一 RunDispatchService 递增，用于观测派发边界。 */
  @Autowired RunService runService;
  @TempDir Path temp;

  // ------------------------------------------------------------------------------------------
  // 直接创建：POST /api/tasks
  // ------------------------------------------------------------------------------------------

  @Test
  void directCreateRejectsMissingModeAndMockWithModelConnectionRequired() throws Exception {
    assertErrorCode(Map.of("goal", "缺少模型模式的运行"), "MODEL_CONNECTION_REQUIRED");
    assertErrorCode(
        Map.of("goal", "显式内置模拟模型", "modelMode", "mock"),
        "MODEL_CONNECTION_REQUIRED");
  }

  @Test
  void directCreateRejectsHostLegacyDeepSeek() throws Exception {
    assertErrorCode(
        Map.of("goal", "使用宿主机旧密钥", "modelMode", "deepseek"),
        "HOST_LEGACY_KEY_DISABLED");
  }

  /**
   * B1：连线标识绝不能反向推断/改写调用者的模型意图。
   *
   * <p>四组对照都在生产默认关闭配置下走真实 HTTP：缺模式、显式 mock、显式 deepseek 即使都带了有效本人连接，
   * 也必须按原意图拒绝（0 运行落库）；只有显式 user + 有效启用连接才通过。
   */
  @Test
  void directCreateNeverRewritesExplicitIntentFromConnection() throws Exception {
    var connection = createConnection("B1 直连 BYOK", "CNY", 1.0, 2.0);
    long runsBefore = count("runs");
    int dispatchesBefore = dispatchCount();

    Map<String, Object> missingMode = new LinkedHashMap<>();
    missingMode.put("goal", "缺模式但带连接");
    missingMode.put("modelConnectionId", connection.id());
    assertErrorCode(missingMode, "MODEL_CONNECTION_REQUIRED");

    Map<String, Object> explicitMock = new LinkedHashMap<>();
    explicitMock.put("goal", "显式 mock 但带连接");
    explicitMock.put("modelMode", "mock");
    explicitMock.put("modelConnectionId", connection.id());
    assertErrorCode(explicitMock, "MODEL_CONNECTION_REQUIRED");

    Map<String, Object> explicitDeepSeek = new LinkedHashMap<>();
    explicitDeepSeek.put("goal", "显式 deepseek 但带连接");
    explicitDeepSeek.put("modelMode", "deepseek");
    explicitDeepSeek.put("modelConnectionId", connection.id());
    assertErrorCode(explicitDeepSeek, "HOST_LEGACY_KEY_DISABLED");

    assertEquals(runsBefore, count("runs"), "三种被拒绝的意图都不得落库任何运行");
    assertEquals(dispatchesBefore, dispatchCount(), "三种被拒绝的意图都不得发生任何派发");

    Map<String, Object> explicitUser = new LinkedHashMap<>();
    explicitUser.put("goal", "显式 BYOK 且带连接");
    explicitUser.put("modelMode", "user");
    explicitUser.put("modelConnectionId", connection.id());
    String runId = createTask(explicitUser);
    assertEquals(runsBefore + 1, count("runs"), "显式 user 必须落库 1 个运行");
    assertEquals(dispatchesBefore + 1, dispatchCount(), "显式 user 必须恰好派发 1 次");
    assertEquals(
        connection.id(),
        db.queryForObject(
            "select model_connection_id from tasks where id = (select task_id from runs where id=?)",
            String.class,
            runId),
        "只有显式 user 才允许把连接写入任务定义");
  }

  /** B1：候选确认与直接创建使用完全相同的意图裁决顺序与错误码。 */
  @Test
  void candidateConfirmationNeverRewritesExplicitIntentFromConnection() throws Exception {
    String workspaceId = workspace();
    var connection = createConnection("B1 候选 BYOK", "CNY", 1.0, 2.0);
    var candidate = readyCandidate(workspaceId);
    var view = candidates.get(candidate);
    long runsBefore = count("runs");
    int dispatchesBefore = dispatchCount();

    var missingMode =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    candidate,
                    new PlanCandidateService.ConfirmRequest(
                        view.candidateSha256(),
                        view.inputSha256(),
                        view.inputVersion(),
                        null,
                        null,
                        connection.id(),
                        null)));
    assertEquals(ModelPolicyService.MODEL_CONNECTION_REQUIRED, missingMode.errorCode());

    var explicitMock =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    candidate,
                    new PlanCandidateService.ConfirmRequest(
                        view.candidateSha256(),
                        view.inputSha256(),
                        view.inputVersion(),
                        "mock",
                        null,
                        connection.id(),
                        null)));
    assertEquals(ModelPolicyService.MODEL_CONNECTION_REQUIRED, explicitMock.errorCode());

    var explicitDeepSeek =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    candidate,
                    new PlanCandidateService.ConfirmRequest(
                        view.candidateSha256(),
                        view.inputSha256(),
                        view.inputVersion(),
                        "deepseek",
                        null,
                        connection.id(),
                        null)));
    assertEquals(ModelPolicyService.HOST_LEGACY_KEY_DISABLED, explicitDeepSeek.errorCode());
    assertEquals(runsBefore, count("runs"), "被拒绝的候选确认不得落库任何运行");
    assertEquals(dispatchesBefore, dispatchCount(), "被拒绝的候选确认不得发生任何派发");

    var confirmed =
        candidates.confirm(
            candidate,
            new PlanCandidateService.ConfirmRequest(
                view.candidateSha256(),
                view.inputSha256(),
                view.inputVersion(),
                "user",
                null,
                connection.id(),
                null));
    assertEquals(
        connection.id(),
        db.queryForObject(
            "select model_connection_id from tasks where id = (select task_id from runs where id=?)",
            String.class,
            confirmed.runId()),
        "显式 user 确认必须把连接写入任务定义");
    assertEquals(runsBefore + 1, count("runs"), "显式 user 确认必须落库 1 个运行");
    assertEquals(dispatchesBefore + 1, dispatchCount(), "显式 user 确认必须恰好派发 1 次");
  }

  @Test
  void directCreateFreezesByokReferencePriceUnderCompositeKey() throws Exception {
    var connection =
        createConnection("BYOK 已配单价", "CNY", 1.0, 2.0);
    Map<String, Object> body = new LinkedHashMap<>();
    body.put("goal", "带参考单价的 BYOK 运行");
    body.put("modelMode", "user");
    body.put("modelConnectionId", connection.id());
    body.put("maxCostMicros", 5_000_000L);
    String runId = createTask(body);
    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            runId);
    assertNotNull(ledger);
    assertTrue(
        ledger.contains("user_connection:" + connection.id()),
        "冻结账本必须使用复合键 user_connection:<connectionId>，实际：" + ledger);
    String model =
        db.queryForObject(
            "select p.model from provider_price_versions p join run_cost_limits l "
                + "on l.price_version_id=p.id where l.run_id=?",
            String.class,
            runId);
    assertEquals("user_connection:" + connection.id(), model);
  }

  @Test
  void directCreateRejectsCostBudgetWithoutReferencePriceButAllowsTokenLimit() throws Exception {
    var connection = createConnection("BYOK 无单价", "CNY", null, null);
    Map<String, Object> withCost = new LinkedHashMap<>();
    withCost.put("goal", "无参考单价却要求费用硬预算");
    withCost.put("modelMode", "user");
    withCost.put("modelConnectionId", connection.id());
    withCost.put("maxCostMicros", 1_000_000L);
    assertErrorCode(withCost, "MODEL_REFERENCE_PRICE_REQUIRED");

    Map<String, Object> tokenOnly = new LinkedHashMap<>();
    tokenOnly.put("goal", "只用 Token 上限");
    tokenOnly.put("modelMode", "user");
    tokenOnly.put("modelConnectionId", connection.id());
    tokenOnly.put("maxReportedTokens", 4321L);
    String runId = createTask(tokenOnly);
    Long limit =
        db.queryForObject(
            "select max_reported_tokens from runs where id=?", Long.class, runId);
    assertEquals(4321L, limit, "Token 硬停上限必须真实落库");
  }

  // ------------------------------------------------------------------------------------------
  // 候选确认：POST /api/plan-candidates/{id}/runs（与直接创建同策略）
  // ------------------------------------------------------------------------------------------

  @Test
  void candidateConfirmationSharesTheSamePolicyAndSupportsTokenLimit() throws Exception {
    String workspaceId = workspace();
    var candidate = readyCandidate(workspaceId);
    var view = candidates.get(candidate);

    var mockRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    candidate,
                    new PlanCandidateService.ConfirmRequest(
                        view.candidateSha256(),
                        view.inputSha256(),
                        view.inputVersion(),
                        "mock",
                        null,
                        null,
                        null)));
    assertEquals(ModelPolicyService.MODEL_CONNECTION_REQUIRED, mockRejected.errorCode());

    var deepSeekRejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    candidate,
                    new PlanCandidateService.ConfirmRequest(
                        view.candidateSha256(),
                        view.inputSha256(),
                        view.inputVersion(),
                        "deepseek",
                        null,
                        null,
                        null)));
    assertEquals(ModelPolicyService.HOST_LEGACY_KEY_DISABLED, deepSeekRejected.errorCode());

    var priced = createConnection("候选 BYOK 已配单价", "CNY", 3.0, 6.0);
    var confirmed =
        candidates.confirm(
            candidate,
            new PlanCandidateService.ConfirmRequest(
                view.candidateSha256(),
                view.inputSha256(),
                view.inputVersion(),
                "user",
                5_000_000L,
                priced.id(),
                null));
    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            confirmed.runId());
    assertTrue(ledger.contains("user_connection:" + priced.id()), ledger);
  }

  @Test
  void candidateConfirmationEnforcesReferencePriceButAcceptsConfirmTokenLimit() throws Exception {
    String workspaceId = workspace();
    var unpriced = createConnection("候选 BYOK 无单价", "CNY", null, null);
    var first = readyCandidate(workspaceId);
    var firstView = candidates.get(first);

    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                candidates.confirm(
                    first,
                    new PlanCandidateService.ConfirmRequest(
                        firstView.candidateSha256(),
                        firstView.inputSha256(),
                        firstView.inputVersion(),
                        "user",
                        1_000_000L,
                        unpriced.id(),
                        null)));
    assertEquals(ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED, rejected.errorCode());

    var second = readyCandidate(workspaceId);
    var secondView = candidates.get(second);
    var confirmed =
        candidates.confirm(
            second,
            new PlanCandidateService.ConfirmRequest(
                secondView.candidateSha256(),
                secondView.inputSha256(),
                secondView.inputVersion(),
                "user",
                null,
                unpriced.id(),
                2468L));
    Long tokens =
        db.queryForObject(
            "select max_reported_tokens from runs where id=?", Long.class, confirmed.runId());
    assertEquals(2468L, tokens, "ConfirmRequest.maxReportedTokens 必须覆盖 RunLimits");
  }

  // ------------------------------------------------------------------------------------------
  // BYOK 双连接冻结 / 预留 / 结算 + 币种与历史键
  // ------------------------------------------------------------------------------------------

  @Test
  void twoByokConnectionsFreezeReserveAndSettleUnderDistinctCompositeKeys() {
    var first = createConnection("BYOK 连接一", "CNY", 1.0, 2.0);
    var second = createConnection("BYOK 连接二", "CNY", 5.0, 9.0);
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(
                new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, first.id()),
                new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, second.id())),
            50_000_000L);
    assertEquals(2, pricing.prices().size());
    assertEquals(
        "user_connection:" + first.id(), pricing.prices().get(0).bindingKey());
    assertEquals(
        "user_connection:" + second.id(), pricing.prices().get(1).bindingKey());

    String runId = UUID.randomUUID().toString();
    costs.bindLimit(runId, pricing);

    var firstReservation = costs.reserve(runId, ModelKind.USER_CONNECTION, first.id());
    assertNotEquals(CostService.Reservation.NONE, firstReservation);
    var secondReservation = costs.reserve(runId, ModelKind.USER_CONNECTION, second.id());
    assertNotEquals(CostService.Reservation.NONE, secondReservation);

    var firstSettlement = costs.settle(firstReservation, 1_000, 500);
    var secondSettlement = costs.settle(secondReservation, 2_000, 1_000);
    assertTrue(firstSettlement.settledMicros() > 0);
    assertTrue(secondSettlement.settledMicros() > 0);
    assertTrue(
        secondSettlement.settledMicros() > firstSettlement.settledMicros(),
        "不同单价的连接必须各自按自身价格结算");

    var ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            runId);
    assertTrue(ledger.contains("user_connection:" + first.id()), ledger);
    assertTrue(ledger.contains("user_connection:" + second.id()), ledger);
  }

  @Test
  void mixedCurrencyByokConnectionsAreRejected() {
    var cny = createConnection("BYOK 人民币", "CNY", 1.0, 2.0);
    var usd = createConnection("BYOK 美元", "USD", 1.0, 2.0);
    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                costs.requireBudgetPricingFor(
                    List.of(
                        new CandidateBudgetValidator.PriceRequest(
                            ModelKind.USER_CONNECTION, cny.id()),
                        new CandidateBudgetValidator.PriceRequest(
                            ModelKind.USER_CONNECTION, usd.id())),
                    10_000_000L));
    assertEquals(ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY, rejected.errorCode());
  }

  @Test
  void historicalLedgerKeyUserConnectionRemainsReadable() {
    var legacy =
        costs.publish("default", "user-connection", "CNY", 1_000_000, 2_000_000, 100, 100, "test");
    String runId = UUID.randomUUID().toString();
    costs.bindLimit(
        runId,
        new BudgetPricing(
            1_000_000L,
            List.of(
                new BudgetPricing.ModelPrice(ModelKind.USER_CONNECTION, legacy.id(), "CNY"))));
    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            runId);
    assertTrue(ledger.contains("\"user-connection\""), ledger);

    // 新连接键缺失时按真实历史键兼容读取，仍可完成预留与结算。
    var reservation = costs.reserve(runId, ModelKind.USER_CONNECTION, "legacy-connection-id");
    assertNotEquals(CostService.Reservation.NONE, reservation);
    assertTrue(costs.settle(reservation, 10, 20).settledMicros() > 0);
  }

  // ------------------------------------------------------------------------------------------
  // helpers
  // ------------------------------------------------------------------------------------------

  private void assertErrorCode(Map<String, Object> body, String expected) throws Exception {
    MvcResult result =
        mvc.perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(
                        "/api/tasks")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.status()
                .isBadRequest())
            .andReturn();
    String code =
        json.readTree(result.getResponse().getContentAsString()).path("errorCode").asText();
    assertEquals(expected, code, result.getResponse().getContentAsString());
  }

  private long count(String table) {
    Long value = db.queryForObject("select count(*) from " + table, Long.class);
    return value == null ? 0 : value;
  }

  /**
   * 读取真实 {@link RunService} 的派发计数。
   *
   * <p>该字段由唯一派发路径 {@code RunDispatchService.dispatchInitial} 递增；反射只读观测，不修改生产分支。
   */
  private int dispatchCount() throws Exception {
    var field = RunService.class.getDeclaredField("dispatchInvocationCount");
    field.setAccessible(true);
    return field.getInt(runService);
  }

  private String createTask(Map<String, Object> body) throws Exception {
    MvcResult result =
        mvc.perform(
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/tasks")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(body)))
            .andExpect(
                org.springframework.test.web.servlet.result.MockMvcResultMatchers.status().isOk())
            .andReturn();
    return json.readTree(result.getResponse().getContentAsString()).path("runId").asText();
  }

  private ModelConnectionService.ConnectionView createConnection(
      String name, String currency, Double input, Double output) {
    return connections.create(
        new ModelConnectionService.SaveRequest(
            name,
            "CUSTOM_OPENAI",
            "https://api.example.invalid/v1",
            "example-model",
            "sk-test-1234",
            true,
            false,
            input,
            output,
            currency));
  }

  private String workspace() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo-" + UUID.randomUUID()));
    run(repo, "init", "-b", "main");
    run(repo, "config", "user.email", "test@example.invalid");
    run(repo, "config", "user.name", "Test");
    Files.writeString(repo.resolve("index.html"), "<!doctype html><title>demo</title>\n", StandardCharsets.UTF_8);
    run(repo, "add", ".");
    run(repo, "commit", "-m", "fixture");
    return workspaces.create(repo.toString(), "main").id();
  }

  private String readyCandidate(String workspaceId) throws Exception {
    var input =
        new PlanCandidateInput(
            "为工作区生成一个可执行的冒泡排序演示计划",
            TaskEntryKind.CODE,
            workspaceId,
            true,
            List.of("index.html"),
            List.of(),
            List.of("打开 index.html 能看到五根柱状条"),
            null,
            "BUILTIN",
            null,
            null,
            List.of(),
            false,
            null,
            "zh-CN",
            List.of(),
            List.of(),
            "LOCAL");
    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-" + UUID.randomUUID(), input, null, null));
    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(30).toNanos();
    while (System.nanoTime() < deadline) {
      var view = candidates.get(created.id());
      if ("READY".equals(view.status())) return created.id();
      if (!"GENERATING".equals(view.status()) && !"PENDING".equals(view.status()))
        fail("候选生成未就绪：" + view.status() + " " + view.errors());
      Thread.sleep(50);
    }
    fail("候选生成超时");
    return null;
  }

  private static void run(Path dir, String... args) throws Exception {
    var command = new java.util.ArrayList<String>(List.of("git", "-C", dir.toString()));
    command.addAll(List.of(args));
    var process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
  }
}
