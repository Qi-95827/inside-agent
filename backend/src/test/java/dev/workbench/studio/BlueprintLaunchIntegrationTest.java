package dev.workbench.studio;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.studio.BlueprintModels.Budget;
import dev.workbench.studio.BlueprintModels.Draft;
import dev.workbench.studio.BlueprintModels.Edge;
import dev.workbench.studio.BlueprintModels.HandoffContract;
import dev.workbench.studio.BlueprintModels.LaunchRequest;
import dev.workbench.studio.BlueprintModels.Node;
import dev.workbench.studio.BlueprintModels.PublishRequest;
import dev.workbench.store.RunRecordService;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.web.server.ResponseStatusException;

/**
 * 蓝图启动的真实闭环：单事务物化出任务与运行、提交后派发一次，幂等键同参复用、异参冲突。
 *
 * <p>使用 {@code TEXT_ONLY} 蓝图与模拟模型：不创建 Docker、不写工作区、不调用外部模型。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:studio_blueprint_launch;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-studio-launch"
    })
class BlueprintLaunchIntegrationTest {
  @Autowired private BlueprintService blueprints;
  @Autowired private BlueprintLaunchService launches;
  @Autowired private RunRecordService runs;
  @Autowired private dev.workbench.planning.PlanService plans;
  @org.springframework.test.context.bean.override.mockito.MockitoSpyBean
  private dev.workbench.modelconnection.ModelConnectionService connectionService;
  @Autowired private org.springframework.jdbc.core.JdbcTemplate jdbc;
  @Autowired private dev.workbench.delivery.HandoffEdgeProjector handoffs;

  private static Node analyst() {
    return new Node(
        "analyze",
        "分析节点",
        "WORKER",
        "analyst",
        "builtin-analyst",
        null,
        List.of(),
        List.of(),
        List.of(),
        new Budget(2, 0),
        null,
        false,
        0,
        0);
  }

  private static Node reviewer() {
    return new Node(
        "review",
        "审查节点",
        "REVIEWER",
        "reviewer",
        "builtin-reviewer",
        null,
        List.of(),
        List.of(),
        List.of(),
        new Budget(2, 0),
        new dev.workbench.studio.BlueprintModels.ModelOverride("mock", null),
        false,
        0,
        0);
  }

  private String publishedBlueprint() {
    return publishedBlueprint(false);
  }

  private String publishedBlueprint(boolean reviewBreakpoint) {
    var analyze =
        new Node(
            "analyze",
            "分析节点",
            "WORKER",
            "analyst",
            "builtin-analyst",
            null,
            List.of(),
            List.of(),
            List.of(),
            new Budget(2, reviewBreakpoint ? 2 : 0),
            null,
            false,
            0,
            0);
    var review =
        new Node(
            "review",
            "审查节点",
            "REVIEWER",
            "reviewer",
            "builtin-reviewer",
            null,
            List.of(),
            List.of(),
            List.of(),
            new Budget(2, 0),
            new dev.workbench.studio.BlueprintModels.ModelOverride("mock", null),
            reviewBreakpoint,
            0,
            0);
    var created =
        blueprints.create(
            new Draft(
                "纯文本启动闭环",
                "集成测试",
                "TEXT_ONLY",
                2,
                List.of(analyze, review),
                List.of(new Edge("analyze", "review", new HandoffContract(List.of(), "复核"), false)),
                List.of()));
    return blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
  }

  private static LaunchRequest request(String clientRequestId, String goal) {
    return new LaunchRequest(null, goal, "mock", null, clientRequestId, List.of(), List.of());
  }

  @Test
  void textOnlyBlueprintLaunchesOneRunAndReplaysSameRequestKey() {
    String blueprintId = publishedBlueprint();
    var first = launches.launch(blueprintId, 1, request("launch-key-1", "检查空状态缺陷"));
    assertNotNull(first.runId());
    assertFalse(first.replayed());
    var run = runs.run(first.runId());
    assertNotNull(run.get("STATUS"), "启动必须物化出真实运行行");
    assertEquals(first.taskId(), run.get("TASK_ID"));
    var plan = plans.workflowPlan(first.runId());
    assertEquals(
        dev.workbench.framework.workflow.plan.WorkflowTemplate.Scope.TEXT_ONLY, plan.scope());
    assertEquals(2, plan.maxAttempts(), "蓝图 maxAttempts=2 必须落库并被读回");
    var analyze =
        plans.find(first.runId()).stream()
            .filter(node -> "analyze".equals(node.key()))
            .findFirst()
            .orElseThrow();
    assertEquals(2, analyze.budget().maxModelCalls(), "节点预算必须从运行表读回");
    assertEquals(0, analyze.budget().maxToolCalls());
    String overrideJson =
        jdbc.queryForObject(
            "SELECT model_override_json FROM plan_nodes WHERE run_id = ? AND node_key = 'review'",
            String.class,
            first.runId());
    assertEquals(
        "{\"mode\":\"mock\",\"connectionId\":null}", overrideJson, "节点模型覆盖必须落库");
    Integer contracts =
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM plan_edge_contracts WHERE run_id = ?", Integer.class, first.runId());
    assertEquals(1, contracts, "蓝图交接契约必须随计划一起落库");
    String contractSha =
        jdbc.queryForObject(
            "SELECT contract_sha256 FROM plan_edge_contracts WHERE run_id = ?",
            String.class,
            first.runId());
    assertEquals(64, contractSha.length());
    // 执行前守卫必须用同一批边契约重算出 v9 摘要并通过，否则节点认领会被拒绝。
    org.junit.jupiter.api.Assertions.assertDoesNotThrow(
        () -> plans.checkedWorkflowNodes(first.runId(), plan));
    assertEquals(
        blueprintId,
        jdbc.queryForObject(
            "SELECT source_blueprint_id FROM workflow_plans WHERE run_id = ?",
            String.class,
            first.runId()));
    assertEquals(
        1,
        jdbc.queryForObject(
            "SELECT source_blueprint_version FROM workflow_plans WHERE run_id = ?",
            Integer.class,
            first.runId()));
    assertEquals(
        64,
        jdbc.queryForObject(
                "SELECT source_blueprint_sha256 FROM workflow_plans WHERE run_id = ?",
                String.class,
                first.runId())
            .length());

    var replay = launches.launch(blueprintId, 1, request("launch-key-1", "检查空状态缺陷"));
    assertTrue(replay.replayed());
    assertEquals(first.runId(), replay.runId());
  }

  @Test
  void runtimeRagFlagPersistsAndLegacyDigestStaysByteCompatible() {
    String blueprintId = publishedBlueprint();
    // 旧 7 参请求与显式 false 的新 8 参请求必须命中同一幂等摘要，不能因新增键改变历史回放。
    var legacy =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "M3 摘要兼容", "mock", null, "m3-digest-compat", List.of(), List.of()));
    var explicitFalse =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null,
                "M3 摘要兼容",
                "mock",
                null,
                "m3-digest-compat",
                List.of(),
                List.of(),
                null,
                false));
    assertTrue(explicitFalse.replayed(), "runtimeRagEnabled=false 不得改变旧幂等摘要");
    assertEquals(legacy.runId(), explicitFalse.runId());

    var authorized =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null,
                "M3 运行期 RAG",
                "mock",
                null,
                "m3-runtime-rag-true",
                List.of(),
                List.of(),
                null,
                true));
    assertEquals(
        Boolean.TRUE,
        jdbc.queryForObject(
            "SELECT runtime_rag_enabled FROM tasks WHERE id = ?",
            Boolean.class,
            authorized.taskId()),
        "Studio 显式授权必须持久化到任务行");
  }

  @Test
  void sameRequestKeyWithDifferentGoalIsConflict() {    String blueprintId = publishedBlueprint();
    launches.launch(blueprintId, 1, request("launch-key-2", "目标 A"));
    var conflict =
        assertThrows(
            ResponseStatusException.class,
            () -> launches.launch(blueprintId, 1, request("launch-key-2", "目标 B")));
    assertEquals(409, conflict.getStatusCode().value());
  }

  @Test
  void foreignByokConnectionIs404WithZeroTaskRunOrAttempt() {
    var userNode =
        new Node(
            "analyze", "分析节点", "WORKER", "analyst", "builtin-analyst", null,
            List.of(), List.of(), List.of(), new Budget(2, 2),
            new dev.workbench.studio.BlueprintModels.ModelOverride("user", "conn-foreign"),
            false, 0, 0);
    var created =
        blueprints.create(
            new Draft(
                "外属连接蓝图", "集成测试", "TEXT_ONLY", 1,
                List.of(userNode), List.of(), List.of()));
    String blueprintId =
        blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
    int tasksBefore = runs.tasks().size();
    int runsBefore =
        jdbc.queryForObject("SELECT COUNT(*) FROM runs", Integer.class);
    // 先等本上下文里既有的异步运行收敛，避免把其他用例的在途派发尝试误算进本次拒绝。
    awaitNoActiveRuns();
    int attemptsBefore =
        jdbc.queryForObject("SELECT COUNT(*) FROM workflow_attempts", Integer.class);

    var error =
        assertThrows(
            ResponseStatusException.class,
            () -> launches.launch(blueprintId, 1, request("byok-foreign-404", "目标")));
    assertEquals(404, error.getStatusCode().value(), "不存在/外属连接统一 404");
    assertEquals(tasksBefore, runs.tasks().size(), "拒绝后不得落库任务");
    assertEquals(runsBefore, jdbc.queryForObject("SELECT COUNT(*) FROM runs", Integer.class));
    assertEquals(
        attemptsBefore,
        jdbc.queryForObject("SELECT COUNT(*) FROM workflow_attempts", Integer.class),
        "未创建运行就不可能有派发尝试");
  }

  @Test
  void byokPricingIsFrozenIntoRunCostLedger() {    String priceId = java.util.UUID.randomUUID().toString();
    jdbc.update(
        "INSERT INTO provider_price_versions(id, provider, model, version, currency,"
            + " input_micros_per_million, output_micros_per_million, input_token_upper_bound,"
            + " output_token_upper_bound, active, created_at)"
            + " VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        priceId,
        "default",
        "user-connection",
        1,
        "USD",
        1000,
        2000,
        100000,
        100000,
        true,
        "2026-11-30T00:00:00Z");
    org.mockito.Mockito.doReturn("conn-priced")
        .when(connectionService)
        .requireEnabledOwned("conn-priced");
    // M1：BYOK 费用预算必须来自连接自身的参考单价，而不是历史 "user-connection" 全局价格。
    org.mockito.Mockito.doReturn(
            java.util.Optional.of(
                new dev.workbench.modelconnection.ModelConnectionService.ReferencePrice(
                    "conn-priced", 1.0, 2.0, "USD")))
        .when(connectionService)
        .referencePrice("conn-priced");
    var userNode =
        new Node(
            "analyze", "分析节点", "WORKER", "analyst", "builtin-analyst", null,
            List.of(), List.of(), List.of(), new Budget(2, 2),
            new dev.workbench.studio.BlueprintModels.ModelOverride("user", "conn-priced"),
            false, 0, 0);
    var created =
        blueprints.create(
            new Draft(
                "定价冻结蓝图", "集成测试", "TEXT_ONLY", 1,
                List.of(userNode), List.of(), List.of()));
    String blueprintId =
        blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
    var launched =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "目标", "mock", null, "price-freeze-1", List.of(), List.of(), 1_000_000L));
    var limit =
        jdbc.queryForMap(
            "SELECT max_cost_micros, price_version_id, model_price_versions_json"
                + " FROM run_cost_limits WHERE run_id = ?",
            launched.runId());
    assertEquals(1_000_000L, ((Number) limit.get("MAX_COST_MICROS")).longValue());
    assertNotNull(limit.get("PRICE_VERSION_ID"), "必须冻结 BYOK 参考价格版本");
    assertTrue(
        String.valueOf(limit.get("MODEL_PRICE_VERSIONS_JSON"))
            .contains("user_connection:conn-priced"),
        "逐连接复合键必须写入账本：" + limit.get("MODEL_PRICE_VERSIONS_JSON"));
  }

  @Test
  void missingAttributionDegradesToLegacyEstimateOnly() throws Exception {
    var analyze =
        new Node(
            "analyze", "分析节点", "WORKER", "analyst", "builtin-analyst", null,
            List.of(), List.of(), List.of(), new Budget(2, 2), null, false, 0, 0);
    var review =
        new Node(
            "review", "审查节点", "REVIEWER", "reviewer", "builtin-reviewer", null,
            List.of(), List.of(), List.of(), new Budget(2, 2),
            new dev.workbench.studio.BlueprintModels.ModelOverride("mock", null), false, 0, 0);
    var created =
        blueprints.create(
            new Draft(
                "历史归因蓝图", "集成测试", "TEXT_ONLY", 1,
                List.of(analyze, review),
                List.of(new Edge("analyze", "review", new HandoffContract(List.of(), "复核"), false)),
                List.of()));
    String blueprintId =
        blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
    var launched = launches.launch(blueprintId, 1, request("legacy-attribution-1", "目标"));
    awaitStatus(launched.runId(), "COMPLETED");
    var nodes = plans.find(launched.runId());
    String from = nodes.stream().filter(node -> "analyze".equals(node.key())).findFirst().orElseThrow().id().toString();
    String to = nodes.stream().filter(node -> "review".equals(node.key())).findFirst().orElseThrow().id().toString();
    // 模拟历史运行：交接回执存在，但升级前没有写入上下文归因行。
    jdbc.update(
        "DELETE FROM workflow_handoff_context_attributions WHERE run_id = ?", launched.runId());
    var occurrence = handoffs.occurrences(launched.runId(), from, to).getFirst();
    var detail =
        handoffs.detail(launched.runId(), from, to, "AGENT", occurrence.receiverId());
    assertEquals("LEGACY_ESTIMATE_ONLY", detail.receiver().values().get("attribution"));
    assertEquals("UNAVAILABLE", detail.receiver().values().get("payloadAvailability"));
    assertTrue(
        detail.receiver().notes().stream().anyMatch(note -> note.contains("历史运行缺少上下文归因行")),
        "历史降级必须显式说明：" + detail.receiver().notes());
  }

  @Test
  void tamperedNodeSubtableIsRejectedBeforeCreatingAnyRun() {
    String blueprintId = publishedBlueprint();
    int tasksBefore = runs.tasks().size();
    // 只篡改规范化子表，保持 snapshot_json 不变：物化必须以子表为准并发现摘要不一致。
    jdbc.update(
        "UPDATE workflow_blueprint_nodes SET label = ? WHERE blueprint_id = ? AND version = 1"
            + " AND node_key = 'analyze'",
        "被篡改的标签",
        blueprintId);
    var error =
        assertThrows(
            ResponseStatusException.class,
            () -> launches.launch(blueprintId, 1, request("launch-tamper", "目标")));
    assertEquals(409, error.getStatusCode().value(), "子表篡改必须拒绝启动");
    assertEquals(tasksBefore, runs.tasks().size(), "拒绝后不得创建任何任务/运行");
  }

  @Autowired private dev.workbench.orchestration.RunService runService;

  @Test
  void twoUpstreamsKeepIndependentSendersForSameReceiver() throws Exception {
    var first =
        new Node(
            "first", "上游一", "WORKER", "analyst", "builtin-analyst", null,
            List.of(), List.of(), List.of(), new Budget(2, 2), null, false, 0, 0);
    var second =
        new Node(
            "second", "上游二", "WORKER", "analyst", "builtin-analyst", null,
            List.of(), List.of(), List.of(), new Budget(2, 2), null, false, 0, 0);
    var review =
        new Node(
            "review", "汇总审查", "REVIEWER", "reviewer", "builtin-reviewer", null,
            List.of(), List.of(), List.of(), new Budget(2, 2),
            new dev.workbench.studio.BlueprintModels.ModelOverride("mock", null), false, 0, 0);
    var created =
        blueprints.create(
            new Draft(
                "双上游蓝图", "集成测试", "TEXT_ONLY", 1,
                List.of(first, second, review),
                List.of(
                    new Edge("first", "review", new HandoffContract(List.of(), "上游一"), false),
                    new Edge("second", "review", new HandoffContract(List.of(), "上游二"), false)),
                List.of()));
    String blueprintId =
        blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
    var launched = launches.launch(blueprintId, 1, request("double-upstream-1", "目标"));
    awaitStatus(launched.runId(), "COMPLETED");
    var nodes = plans.find(launched.runId());
    String reviewId =
        nodes.stream().filter(node -> "review".equals(node.key())).findFirst().orElseThrow()
            .id().toString();
    String firstId =
        nodes.stream().filter(node -> "first".equals(node.key())).findFirst().orElseThrow()
            .id().toString();
    String secondId =
        nodes.stream().filter(node -> "second".equals(node.key())).findFirst().orElseThrow()
            .id().toString();
    var firstOccurrence = handoffs.occurrences(launched.runId(), firstId, reviewId).getFirst();
    var secondOccurrence = handoffs.occurrences(launched.runId(), secondId, reviewId).getFirst();
    var firstDetail =
        handoffs.detail(launched.runId(), firstId, reviewId, "AGENT", firstOccurrence.receiverId());
    var secondDetail =
        handoffs.detail(
            launched.runId(), secondId, reviewId, "AGENT", secondOccurrence.receiverId());
    assertNotNull(firstDetail.upstream().values().get("senderAttemptId"));
    assertNotNull(secondDetail.upstream().values().get("senderAttemptId"));
    assertNotEquals(
        firstDetail.upstream().values().get("senderAttemptId"),
        secondDetail.upstream().values().get("senderAttemptId"),
        "两条边必须各自定位自己的发送尝试");
    assertEquals(
        firstOccurrence.receiverId(), secondOccurrence.receiverId(), "接收尝试应相同");
  }

  private void awaitStatus(String runId, String expected) throws InterruptedException {
    for (int attempt = 0; attempt < 200; attempt++) {
      if (expected.equals(runs.run(runId).get("STATUS"))) return;
      Thread.sleep(100);
    }
    throw new AssertionError(
        "期望状态 " + expected + "，实际 " + runs.run(runId).get("STATUS"));
  }

  @Test
  void presetBreakpointPausesBeforeTargetThenResumesToCompletion() throws Exception {
    String blueprintId = publishedBlueprint(true);
    var launched = launches.launch(blueprintId, 1, request("launch-bp-1", "目标"));
    awaitStatus(launched.runId(), "PAUSED");
    var review =
        plans.find(launched.runId()).stream()
            .filter(node -> "review".equals(node.key()))
            .findFirst()
            .orElseThrow();
    String breakpoints =
        jdbc.queryForObject(
            "SELECT breakpoints_json FROM workflow_plan_controls WHERE run_id = ?",
            String.class,
            launched.runId());
    assertTrue(
        breakpoints != null && breakpoints.contains(review.id().toString()),
        "预设断点必须写入目标节点 UUID：" + breakpoints);
    runService.resume(launched.runId());
    awaitStatus(launched.runId(), "COMPLETED");
  }

  @Test
  void tamperedContractJsonIsRejectedAtResume() throws Exception {
    String blueprintId = publishedBlueprint(true);
    var launched = launches.launch(blueprintId, 1, request("launch-bp-2", "目标"));
    awaitStatus(launched.runId(), "PAUSED");
    jdbc.update(
        "UPDATE plan_edge_contracts SET contract_json = ? WHERE run_id = ?",
        "{\"expectedArtifacts\":[],\"summaryHint\":\"被篡改\"}",
        launched.runId());
    runService.resume(launched.runId());
    awaitStatus(launched.runId(), "FAILED");
  }

  /** 等待本上下文里所有既有异步运行收敛，保证拒绝用例的全局计数基线稳定。 */
  private void awaitNoActiveRuns() {
    long deadline = System.nanoTime() + java.time.Duration.ofSeconds(20).toNanos();
    while (true) {
      Integer active =
          jdbc.queryForObject(
              "SELECT COUNT(*) FROM runs WHERE status IN ('PENDING','RUNNING','PAUSED')",
              Integer.class);
      if (active == null || active == 0) return;
      if (System.nanoTime() > deadline) throw new AssertionError("既有运行未在 20 秒内收敛");
      try {
        Thread.sleep(25);
      } catch (InterruptedException interrupted) {
        Thread.currentThread().interrupt();
        throw new AssertionError("等待既有运行收敛被中断");
      }
    }
  }
}
