package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.planning.PlanCandidateModel;
import dev.workbench.infrastructure.model.DeepSeekPlanCandidateModel;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.persistence.entity.UserModelConnectionEntity;
import dev.workbench.persistence.repository.UserModelConnectionRepository;
import dev.workbench.workspace.WorkspaceService;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.dao.EmptyResultDataAccessException;

/**
 * 规划模式路由：只有显式声明的模式才会走到对应适配器。
 *
 * <p>测试替身统计每一次「外部模型」调用：{@code MOCK}/{@code LOCAL}、缺失模式、失效/停用/无权的连接都必须是 0 次；显式 {@code USER} 恰好 1
 * 次且幂等。另覆盖未知用量保持 {@code null}（绝不伪装成 0）与历史输入 JSON 缺少模式字段仍可反序列化。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:plan_modes;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-plan-modes"
    })
@Import(PlanCandidatePlanningModeIntegrationTest.StubModel.class)
class PlanCandidatePlanningModeIntegrationTest {
  private static final List<String> FILES = List.of("sort.js", "index.html", "style.css");
  private static final AtomicInteger EXTERNAL_CALLS = new AtomicInteger();
  private static final AtomicReference<String> LAST_CONNECTION = new AtomicReference<>();
  private static final AtomicBoolean UNKNOWN_USAGE = new AtomicBoolean(false);

  /** 每次外呼按顺序取一条正文；队列为空时回落到 VALID_PLAN，保持既有用例语义不变。 */
  private static final BlockingQueue<String> REPLIES = new LinkedBlockingQueue<>();

  @TestConfiguration
  static class StubModel {
    @Bean
    @Primary
    PlanCandidateModel countingPlanModel() {
      return new PlanCandidateModel() {
        @Override
        public Reply propose(String instructions, String input) {
          return propose(instructions, input, null);
        }

        @Override
        public Reply propose(String instructions, String input, String modelConnectionId) {
          EXTERNAL_CALLS.incrementAndGet();
          LAST_CONNECTION.set(modelConnectionId);
          String body = REPLIES.poll();
          String text = body == null ? VALID_PLAN : body;
          if (UNKNOWN_USAGE.get()) return new Reply(text, "stub-plan", null, null);
          return new Reply(text, "stub-plan", 120, 80);
        }
      };
    }
  }

  @Autowired PlanCandidateService candidates;
  @Autowired WorkspaceService workspaces;
  @Autowired ModelConnectionService connections;
  @Autowired UserModelConnectionRepository connectionRepository;
  @Autowired ObjectMapper json;

  @BeforeEach
  void resetCounters() {
    EXTERNAL_CALLS.set(0);
    LAST_CONNECTION.set(null);
    UNKNOWN_USAGE.set(false);
    REPLIES.clear();
  }

  @Test
  void mockModeNeverCallsExternalClientEvenWhenDefaultByokExists() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String defaultConnection = defaultConnection();
    assertNotNull(defaultConnection, "测试前置：存在默认 BYOK 连接");

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-mock-0001", input(workspace, "MOCK"), null, "draft-mock-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(0, EXTERNAL_CALLS.get(), "MOCK 必须零外呼");
    assertEquals("local-rule-plan", view.modelName());
    assertNull(view.inputTokens(), "本地规则不产生 token，必须保持未知");
    assertNull(view.outputTokens());
    assertEquals("MOCK", view.input().planningModelMode());
    assertNull(view.input().modelConnectionId(), "MOCK 不能悄悄绑定默认连接");
    assertTrue(view.candidate().nodes().size() >= 2);
  }

  @Test
  void missingModeDegradesToLocalRulesWithoutDefaultConnectionFallback() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    assertNotNull(defaultConnection(), "测试前置：存在默认 BYOK 连接");

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-legacy-0001", input(workspace, null), null, "draft-legacy-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(0, EXTERNAL_CALLS.get(), "缺失模式不能回退默认连接或宿主机密钥");
    assertEquals("LOCAL", view.input().planningModelMode());
    assertNull(view.input().modelConnectionId());
    assertEquals("local-rule-plan", view.modelName());
  }

  @Test
  void missingModeWithValidConnectionStillDegradesToLocalWithoutExternalCall() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String validConnection = createConnection("旧客户端携带的执行连接", true, false);
    assertNotNull(defaultConnection(), "测试前置：存在默认 BYOK 连接");

    // 复现旧前端把执行模型连接塞进 modelConnectionId 但不传 planningModelMode 的载荷。
    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-legacy-conn-0001",
                input(workspace, null, validConnection),
                null,
                "draft-legacy-conn-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(0, EXTERNAL_CALLS.get(), "旧请求缺规划模式时即使带有效连接也不得外呼付费规划");
    assertNull(LAST_CONNECTION.get());
    assertEquals("LOCAL", view.input().planningModelMode());
    assertNull(view.input().modelConnectionId(), "安全降级为本地规则时必须剥离未确认的付费连接");
    assertEquals("local-rule-plan", view.modelName());
    assertNull(view.inputTokens());
    assertNull(view.outputTokens());
  }

  @Test
  void userModeValidatesConnectionAndCallsExactlyOnce() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("我的连接", true, false);

    var request =
        new PlanCandidateService.GenerateRequest(
            "req-user-0001", input(workspace, "USER", connection), null, "draft-user-0001");
    var created = candidates.generate(request);
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(1, EXTERNAL_CALLS.get(), "显式 USER 只允许一次外呼");
    assertEquals(connection, LAST_CONNECTION.get());
    assertEquals(Integer.valueOf(120), view.inputTokens());
    assertEquals(Integer.valueOf(80), view.outputTokens());
    assertEquals("USER", view.input().planningModelMode());
    assertEquals(connection, view.input().modelConnectionId());

    // 相同请求标识与输入幂等：返回同一候选，不重复外呼。
    var repeated = candidates.generate(request);
    assertEquals(created.id(), repeated.id());
    assertEquals(1, EXTERNAL_CALLS.get());
  }

  @Test
  void invalidDisabledOrForeignConnectionIsRejectedBeforeAnyCall() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    int baseline = EXTERNAL_CALLS.get();

    assertThrows(
        EmptyResultDataAccessException.class,
        () ->
            candidates.generate(
                request("req-bad-0001", input(workspace, "USER", "no-such-connection"))));

    String disabled = createConnection("停用连接", false, false);
    assertThrows(
        IllegalStateException.class,
        () -> candidates.generate(request("req-bad-0002", input(workspace, "USER", disabled))));

    String foreign = foreignConnection();
    assertThrows(
        EmptyResultDataAccessException.class,
        () -> candidates.generate(request("req-bad-0003", input(workspace, "USER", foreign))));

    assertThrows(
        IllegalArgumentException.class,
        () -> candidates.generate(request("req-bad-0004", input(workspace, "USER"))));
    assertThrows(
        IllegalArgumentException.class,
        () -> candidates.generate(request("req-bad-0005", input(workspace, "MOCK", disabled))));

    assertEquals(baseline, EXTERNAL_CALLS.get(), "被拒绝的规划不能触发任何外部调用");
  }

  @Test
  void deepSeekModeUsesLegacyAdapterOnlyWhenDeclared() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-deepseek-0001", input(workspace, "DEEPSEEK"), null, "draft-deepseek-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(1, EXTERNAL_CALLS.get());
    assertNull(LAST_CONNECTION.get(), "宿主机内置模型不允许携带自带 Key 连接");
    assertEquals("DEEPSEEK", view.input().planningModelMode());

    // 生产适配器声明自己会读取宿主机全局密钥；测试替身不会，因此这里无需管理员会话。
    assertTrue(new DeepSeekPlanCandidateModel(null).usesHostLegacyKey());
  }

  @Test
  void unknownUsageStaysNullInsteadOfZero() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("未知用量连接", true, false);
    UNKNOWN_USAGE.set(true);

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-usage-0001", input(workspace, "USER", connection), null, "draft-usage-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertNull(view.inputTokens(), "未知用量不能写成 0");
    assertNull(view.outputTokens());
  }

  @Test
  void historicalInputJsonWithoutModeStillDeserializes() throws Exception {
    String legacy =
        """
        {"goal":"制作可单步演示的冒泡排序网页","entryKind":"CODE","workspaceId":"ws-1",
         "writeEnabled":true,"fileScopes":["sort.js"],"constraints":[],"acceptanceCriteria":["完成"],
         "deliverable":null,"agentMode":"BUILTIN","manualAgentId":null,"manualAgentVersion":null,
         "candidateAgentIds":[],"readOnly":false,"modelConnectionId":null,"locale":null,
         "directoryScopes":[],"excludedPaths":[]}
        """;
    PlanCandidateInput input = json.readValue(legacy, PlanCandidateInput.class);
    assertNull(input.planningModelMode());
    assertEquals(List.of("sort.js"), input.fileScopes());

    String legacyWithConnection =
        """
        {"goal":"制作可单步演示的冒泡排序网页","entryKind":"CODE","workspaceId":"ws-1",
         "writeEnabled":true,"fileScopes":["sort.js"],"constraints":[],"acceptanceCriteria":["完成"],
         "deliverable":null,"agentMode":"BUILTIN","manualAgentId":null,"manualAgentVersion":null,
         "candidateAgentIds":[],"readOnly":false,"modelConnectionId":"conn-legacy-1","locale":null,
         "directoryScopes":[],"excludedPaths":[]}
        """;
    PlanCandidateInput withConn = json.readValue(legacyWithConnection, PlanCandidateInput.class);
    assertNull(withConn.planningModelMode());
    assertEquals("conn-legacy-1", withConn.modelConnectionId());
  }

  @Test
  void fencedJsonIsStrippedWithoutExtraCallAndReportedAsPass() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("围栏计划连接", true, false);
    REPLIES.offer("```json\n" + VALID_PLAN + "\n```");

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-fence-0001", input(workspace, "USER", connection), null, "draft-fence-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(1, EXTERNAL_CALLS.get(), "剥离围栏不能额外调用模型");
    assertEquals(3, view.planDefenseChecks().size());
    PlanDefenseCheck fence = view.planDefenseChecks().get(0);
    assertEquals(PlanDefenseCheck.JSON_FENCE_STRIP, fence.code());
    assertEquals(PlanDefenseCheck.Status.PASS, fence.status());
    assertEquals(0, fence.repairAttempts());
    assertTrue(fence.evidence().contains("fenceStripped=true"), fence.evidence().toString());
    assertTrue(fence.evidence().contains("repaired=false"), fence.evidence().toString());
    assertEquals(PlanDefenseCheck.Status.PASS, view.planDefenseChecks().get(1).status());
    assertEquals(PlanDefenseCheck.Status.PASS, view.planDefenseChecks().get(2).status());
  }

  @Test
  void unparseableJsonTriggersExactlyOneBoundedRepair() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("修复计划连接", true, false);
    REPLIES.offer("这不是 JSON，只是一段解释。");
    REPLIES.offer(VALID_PLAN);

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-repair-0001",
                input(workspace, "USER", connection),
                null,
                "draft-repair-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(2, EXTERNAL_CALLS.get(), "首次失败后只允许一次有界修复");
    PlanDefenseCheck fence = view.planDefenseChecks().get(0);
    assertEquals(PlanDefenseCheck.Status.PASS, fence.status());
    assertEquals(1, fence.repairAttempts());
    assertTrue(
        fence.evidence().stream().anyMatch(item -> item.startsWith("firstErrorLine=")),
        fence.evidence().toString());
    assertTrue(fence.evidence().contains("repaired=true"), fence.evidence().toString());
    // 两次外呼的用量必须如实相加，不能只记最后一次。
    assertEquals(Integer.valueOf(240), view.inputTokens());
    assertEquals(Integer.valueOf(160), view.outputTokens());
  }

  @Test
  void unparseableTwiceFailsAfterExactlyTwoCalls() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("两次失败连接", true, false);
    REPLIES.offer("坏输出一");
    REPLIES.offer("坏输出二");

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-repair-fail-0001",
                input(workspace, "USER", connection),
                null,
                "draft-repair-fail-0001"));
    var view = await(created.id());

    assertEquals("FAILED", view.status());
    assertNull(view.candidate());
    assertEquals(2, EXTERNAL_CALLS.get(), "绝不允许第三次模型调用");
    assertTrue(
        view.errors().stream().anyMatch(reason -> reason.contains("不是可解析的 JSON")),
        view.errors().toString());
    PlanDefenseCheck fence = view.planDefenseChecks().get(0);
    assertEquals(PlanDefenseCheck.Status.FAIL, fence.status());
    assertEquals(1, fence.repairAttempts());
    assertTrue(
        fence.evidence().stream().anyMatch(item -> item.startsWith("errorLine=")),
        fence.evidence().toString());
    assertTrue(
        fence.evidence().stream().anyMatch(item -> item.startsWith("errorColumn=")),
        fence.evidence().toString());
    // 没有图就没有图证据：必须显示未记录，而不是伪造通过。
    assertEquals(PlanDefenseCheck.Status.NOT_RECORDED, view.planDefenseChecks().get(1).status());
    assertEquals(PlanDefenseCheck.Status.NOT_RECORDED, view.planDefenseChecks().get(2).status());
  }

  @Test
  void localModeRecordsFenceDefenseAsNotApplicableWithoutExternalCall() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-local-defense-0001",
                input(workspace, "LOCAL"),
                null,
                "draft-local-defense-0001"));
    var view = await(created.id());

    assertEquals("READY", view.status(), view.errors().toString());
    assertEquals(0, EXTERNAL_CALLS.get(), "本地规则规划必须零外呼");
    PlanDefenseCheck fence = view.planDefenseChecks().get(0);
    assertEquals(PlanDefenseCheck.Status.NOT_APPLICABLE, fence.status());
    assertEquals(0, fence.repairAttempts());
    assertEquals(PlanDefenseCheck.Status.PASS, view.planDefenseChecks().get(1).status());
  }

  @Test
  void restartWithoutFenceMemoryFallsBackToNotRecordedButKeepsGraphDefenses() {
    String workspace = workspaces.createIdeaWorkspace(FILES).id();
    String connection = createConnection("重启记录连接", true, false);

    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-restart-0001",
                input(workspace, "USER", connection),
                null,
                "draft-restart-0001"));
    var ready = await(created.id());
    assertEquals(PlanDefenseCheck.Status.PASS, ready.planDefenseChecks().get(0).status());

    // 模拟进程重启：内存里的解析细节消失，图结构仍可从已持久化的候选派生。
    PlanCandidateStoreService.forgetFences();
    var afterRestart = candidates.get(created.id());
    assertEquals(
        PlanDefenseCheck.Status.NOT_RECORDED, afterRestart.planDefenseChecks().get(0).status());
    assertEquals(PlanDefenseCheck.Status.PASS, afterRestart.planDefenseChecks().get(1).status());
    assertEquals(PlanDefenseCheck.Status.PASS, afterRestart.planDefenseChecks().get(2).status());
  }

  private PlanCandidateService.GenerateRequest request(String id, PlanCandidateInput input) {
    return new PlanCandidateService.GenerateRequest(id, input, null, id + "-draft");
  }

  private String defaultConnection() {
    return connections.list().connections().stream()
        .filter(ModelConnectionService.ConnectionView::isDefault)
        .map(ModelConnectionService.ConnectionView::id)
        .findFirst()
        .orElseGet(() -> createConnection("默认连接", true, true));
  }

  private String createConnection(String name, boolean enabled, boolean isDefault) {
    return connections
        .create(
            new ModelConnectionService.SaveRequest(
                name,
                "CUSTOM_OPENAI",
                "http://127.0.0.1:8899/v1",
                "local-test-model",
                "sk-test-123456",
                enabled,
                isDefault,
                null,
                null,
                "CNY"))
        .id();
  }

  /** 直接落库一条属于其他用户的连接，验证「无权使用」不会回退到任何可用连接。 */
  private String foreignConnection() {
    String id = "foreign-" + System.nanoTime();
    connectionRepository.save(
        new UserModelConnectionEntity(
            id,
            "another-user",
            "他人的连接",
            "CUSTOM_OPENAI",
            "http://127.0.0.1:8899/v1",
            "local-test-model",
            "cipher",
            "sk-****",
            true,
            false,
            null,
            null,
            "CNY",
            "now",
            "now"));
    return id;
  }

  private PlanCandidateInput input(String workspace, String mode) {
    return input(workspace, mode, null);
  }

  private PlanCandidateInput input(String workspace, String mode, String connection) {
    return new PlanCandidateInput(
        "制作可单步演示的冒泡排序网页",
        TaskEntryKind.CODE,
        workspace,
        true,
        FILES,
        List.of("使用原生 JavaScript，不引入构建工具。"),
        List.of("输入 5,1,4,2,8，单步执行后显示升序结果 1,2,4,5,8。"),
        "冒泡排序网页",
        "BUILTIN",
        null,
        null,
        List.of(),
        false,
        connection,
        null,
        List.of(),
        List.of(),
        mode);
  }

  private PlanCandidateService.CandidateView await(String id) {
    long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
    while (true) {
      var view = candidates.get(id);
      if (!"GENERATING".equals(view.status())) return view;
      if (System.nanoTime() > deadline) fail("候选未在 20 秒内结算：" + view.status());
      try {
        Thread.sleep(25);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        fail("等待候选被中断");
      }
    }
  }

  private static final String VALID_PLAN =
      """
      {"schemaVersion":1,"nodes":[
        {"key":"engine","title":"实现排序逻辑","role":"IMPLEMENT","objective":"生成逐轮比较与交换的结果。",
         "dependsOn":[],"readFiles":["sort.js"],"writeFiles":["sort.js"],
         "expectedOutputs":[{"kind":"FILE","path":"sort.js","required":true}],
         "acceptanceCriteria":["sort.js 导出可调用的排序步骤函数。"]},
        {"key":"review","title":"汇合审查","role":"REVIEW","objective":"核对产出和证据。",
         "dependsOn":["engine"],"readFiles":[],"writeFiles":[],
         "expectedOutputs":[{"kind":"TEXT","path":null,"required":true}],
         "acceptanceCriteria":["列出未验证项。"]}],
       "assumptions":[],"openQuestions":[]}
      """;
}
