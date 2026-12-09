package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.StopCause;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.persistence.entity.RunIterationEntity;
import dev.workbench.persistence.repository.ProviderPriceVersionRepository;
import dev.workbench.persistence.repository.RunForkRepository;
import dev.workbench.persistence.repository.RunIterationRepository;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.store.RunIterationRecordService;
import dev.workbench.task.CostService;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import dev.workbench.workspace.WorkspaceService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * B2：BYOK 分叉不得静默丢弃父费用硬上限。
 *
 * <p>真实 H2 + 真实 {@link CostService}/{@link CandidateRunPersister}/Spring 事务：父 BYOK 运行有硬预算时，
 * 分叉必须继承剩余额度与冻结价；同连接沿用、换连接按目标参考单价冻结并校验币种；缺价/跨币种在落库前拒绝；
 * 父无账本时子维持无账本；余额为 0 时子运行首次预留必须受控停止。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:byok_fork_budget;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-byok-fork-budget",
      "workbench.retention.enabled=false"
    })
class ByokForkBudgetInheritanceIntegrationTest {
  @Autowired WorkspaceService workspaces;
  @Autowired WorkspaceAuthorizationService authorization;
  @Autowired CandidateRunPersister persister;
  @Autowired PlanningRunReader records;
  @Autowired PlanService plans;
  @Autowired ModelConnectionService connections;
  @Autowired RunEvidenceRecordService evidence;
  @Autowired RunForkRepository forks;
  @Autowired RunIterationRecordService iterations;
  @Autowired RunIterationRepository iterationRows;
  @Autowired ProviderPriceVersionRepository priceVersions;
  @Autowired CostService costs;
  @Autowired TransactionTemplate tx;
  @Autowired JdbcTemplate db;

  @Test
  void sameConnectionForkInheritsRemainingBudgetAndFrozenPrice() {
    var connection = createConnection("B2 同连接", "CNY", 1.0, 2.0);
    String source = seedCompletedSource(connection.id());
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, connection.id())),
            10_000_000L);
    costs.bindLimit(source, pricing);
    var reservation = costs.reserve(source, ModelKind.USER_CONNECTION, connection.id());
    assertNotEquals(CostService.Reservation.NONE, reservation);
    costs.settle(reservation, 1_000, 500);

    long max = db.queryForObject("select max_cost_micros from run_cost_limits where run_id=?", Long.class, source);
    long settled =
        db.queryForObject("select settled_micros from run_cost_limits where run_id=?", Long.class, source);
    long reserved =
        db.queryForObject("select reserved_micros from run_cost_limits where run_id=?", Long.class, source);
    long remaining = max - settled - reserved;

    var forked = fork(source, null, null);

    assertEquals(
        remaining,
        db.queryForObject(
            "select max_cost_micros from run_cost_limits where run_id=?", Long.class, forked.runId()),
        "子运行必须继承父剩余额度，不能静默丢失父硬上限");
    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            forked.runId());
    assertTrue(ledger.contains("user_connection:" + connection.id()), ledger);
    assertNotEquals(
        CostService.Reservation.NONE,
        costs.reserve(forked.runId(), ModelKind.USER_CONNECTION, connection.id()),
        "同连接分叉必须能按冻结价继续预留");
  }

  @Test
  void exhaustedParentForkStopsOnFirstReserve() {
    var connection = createConnection("B2 余额耗尽", "CNY", 1.0, 2.0);
    String source = seedCompletedSource(connection.id());
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, connection.id())),
            1_000_000L);
    costs.bindLimit(source, pricing);
    db.update(
        "update run_cost_limits set max_cost_micros=0, settled_micros=0, reserved_micros=0 where run_id=?",
        source);

    var forked = fork(source, null, null);
    var stopped =
        assertThrows(
            StopExecution.class,
            () -> costs.reserve(forked.runId(), ModelKind.USER_CONNECTION, connection.id()));
    assertEquals(StopCause.COST_LIMIT, stopped.stopCause());
  }

  @Test
  void changedConnectionForkFreezesTargetPriceAndKeepsRemaining() {
    var first = createConnection("B2 连接 A", "CNY", 1.0, 2.0);
    var second = createConnection("B2 连接 B", "CNY", 5.0, 9.0);
    String source = seedCompletedSource(first.id());
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, first.id())),
            10_000_000L);
    costs.bindLimit(source, pricing);

    var forked = fork(source, "user", second.id());

    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            forked.runId());
    assertTrue(ledger.contains("user_connection:" + first.id()), ledger);
    assertTrue(ledger.contains("user_connection:" + second.id()), "换连接分叉必须并入新连接冻结价：" + ledger);
    var reservation = costs.reserve(forked.runId(), ModelKind.USER_CONNECTION, second.id());
    assertNotEquals(CostService.Reservation.NONE, reservation);
    String model =
        db.queryForObject(
            "select p.model from provider_price_versions p join cost_reservations r "
                + "on r.price_version_id = p.id where r.run_id=?",
            String.class,
            forked.runId());
    assertEquals("user_connection:" + second.id(), model, "预留必须使用目标连接自己的冻结价");
  }

  @Test
  void changedConnectionWithoutReferencePriceOrAcrossCurrencyFailsBeforePersisting() {
    var first = createConnection("B2 连接 A2", "CNY", 1.0, 2.0);
    var unpriced = createConnection("B2 无单价", "CNY", null, null);
    var otherCurrency = createConnection("B2 美元", "USD", 1.0, 2.0);
    String source = seedCompletedSource(first.id());
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, first.id())),
            10_000_000L);
    costs.bindLimit(source, pricing);
    long runsBefore = count("runs");

    var missingPrice =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> fork(source, "user", unpriced.id()));
    assertEquals(ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED, missingPrice.errorCode());

    var currencyMismatch =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> fork(source, "user", otherCurrency.id()));
    assertEquals(ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY, currencyMismatch.errorCode());

    assertEquals(runsBefore, count("runs"), "拒绝发生在落库前，0 子运行");
  }

  @Test
  void parentWithoutLedgerKeepsChildWithoutLedger() {
    var connection = createConnection("B2 无父账本", "CNY", 1.0, 2.0);
    String source = seedCompletedSource(connection.id());

    var forked = fork(source, null, null);

    assertEquals(
        0,
        db.queryForObject(
            "select count(*) from run_cost_limits where run_id=?", Integer.class, forked.runId()),
        "父运行没有硬预算时子运行不得凭空出现账本");
  }

  /**
   * 历史旧键账本必须按父运行「实际轮次连接」判定，而不是任务初始连接。
   *
   * <p>任务初始 A，第 2 轮覆写 B，账本冻结在历史键 user-connection：从第 2 轮分叉沿用 B 时复用旧冻结价；
   * 切回 A 时绝不把 B 的历史价套给 A，而是对 A 重新取价（无价拒绝、有价绑定 user_connection:A）。
   */
  @Test
  void legacyLedgerUsesTheIterationOverrideConnection() {
    var initial = createConnection("B2 历史初始 A", "CNY", null, null);
    var overridden = createConnection("B2 历史覆写 B", "CNY", null, null);
    String source = seedCompletedSource(initial.id());
    iterationRows.save(
        new RunIterationEntity(
            source,
            taskIdOf(source),
            "round-1-run",
            2,
            null,
            "user",
            overridden.id(),
            "第 2 轮改用 B",
            "上一轮交付",
            "2026-01-01T00:00:00Z"));
    var legacyPrice = costs.publish("byok", "user-connection", "CNY", 1, 2, 64_000, 8_000, "test");
    String legacyJson = "{\"user-connection\":\"" + legacyPrice.id() + "\"}";
    String now = "2026-01-01T00:00:00Z";
    db.update(
        "insert into run_cost_limits(run_id, max_cost_micros, settled_micros, reserved_micros,"
            + " unknown_calls, price_version_id, model_price_versions_json, created_at, updated_at)"
            + " values (?,?,?,?,?,?,?,?,?)",
        source,
        10_000_000L,
        0L,
        0L,
        0,
        legacyPrice.id(),
        legacyJson,
        now,
        now);

    // 从第 2 轮分叉、未覆写连接 → effectiveSource 为 B，历史键应视为同连接，不再重取 B 的单价。
    var forked = fork(source, null, null);
    String childLedger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            forked.runId());
    assertTrue(childLedger.contains("user-connection"), childLedger);
    assertNotEquals(
        CostService.Reservation.NONE,
        costs.reserve(forked.runId(), ModelKind.USER_CONNECTION, overridden.id()),
        "沿用时必须按父冻结价成功预留");

    // 从第 2 轮显式切回初始连接 A：A 尚未配置参考单价 → 必须重新取价并拒绝，绝不沿用 B 的历史价。
    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> fork(source, "user", initial.id()));
    assertEquals(ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED, rejected.errorCode());

    // 给 A 补参考单价后重试：按换连接重新冻结 user_connection:A，而不是继续使用历史键。
    connections.update(
        initial.id(),
        new ModelConnectionService.SaveRequest(
            "B2 历史初始 A",
            "CUSTOM_OPENAI",
            "https://api.example.invalid/v1",
            "example-model",
            null,
            true,
            false,
            1.0,
            2.0,
            "CNY"));
    var switched = fork(source, "user", initial.id());
    String switchedLedger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            switched.runId());
    assertTrue(switchedLedger.contains("user_connection:" + initial.id()), switchedLedger);
    assertFalse(
        switchedLedger.contains("user-connection"),
        "换连接时必须排除历史旧键，不能把 B 的冻结价带给 A：" + switchedLedger);
  }

  /** 零余额 + 极小单价（上界整除为 0）也必须立即受控停止，不能因 0+0 放行。 */
  @Test
  void exhaustedLedgerWithZeroEstimateStillStopsOnFirstReserve() {
    var tiny = createConnection("B2 极小单价", "CNY", 0.000001, 0.000001);
    String source = seedCompletedSource(tiny.id());
    var pricing =
        costs.requireBudgetPricingFor(
            List.of(new CandidateBudgetValidator.PriceRequest(ModelKind.USER_CONNECTION, tiny.id())),
            1_000_000L);
    costs.bindLimit(source, pricing);
    db.update(
        "update run_cost_limits set max_cost_micros=0, settled_micros=0, reserved_micros=0 where run_id=?",
        source);

    var forked = fork(source, null, null);
    String priceId =
        db.queryForObject(
            "select price_version_id from run_cost_limits where run_id=?",
            String.class,
            forked.runId());
    var price = priceVersions.findById(priceId).orElseThrow();
    assertEquals(0, price.upperBoundMicros(), "极小单价在整数除法下必须归零，才能覆盖该缺陷");
    var stopped =
        assertThrows(
            StopExecution.class,
            () -> costs.reserve(forked.runId(), ModelKind.USER_CONNECTION, tiny.id()));
    assertEquals(StopCause.COST_LIMIT, stopped.stopCause());
  }

  // ------------------------------------------------------------------ helpers

  private RunForkService.Forked fork(String source, String mode, String connectionId) {
    var dispatcher = mock(CandidateRunDispatcher.class);
    var service =
        new RunForkService(
            records,
            plans,
            authorization,
            persister,
            dispatcher,
            connections,
            evidence,
            forks,
            costs,
            iterations,
            tx);
    var forked =
        service.fork(source, new RunForkService.Request(null, null, null, mode, connectionId));
    return forked;
  }

  private String taskIdOf(String runId) {
    return db.queryForObject("select task_id from runs where id=?", String.class, runId);
  }

  private String seedCompletedSource(String connectionId) {
    String workspaceId = workspaces.createIdeaWorkspace(List.of("sort.js")).id();
    var preparedScope = authorization.prepare(workspaceId, List.of("sort.js"), List.of(), List.of());
    UUID sourceTaskId = UUID.randomUUID();
    UUID sourceRunId = UUID.randomUUID();
    var task =
        new TaskDefinition(
            sourceTaskId,
            "父 BYOK 运行",
            Scenario.NORMAL,
            ModelMode.USER,
            workspaceId,
            "sort.js",
            true,
            null,
            false,
            List.of(),
            List.of("排序可核对"),
            TaskEntryKind.CODE,
            List.of("sort.js"),
            Map.of(),
            Map.of(),
            connectionId,
            "zh-CN");
    var impl =
        new CandidateRunPlan.Node(
            "impl",
            "修改排序逻辑",
            "implementation",
            new AgentDefinitionRef("workspace-edit", 1),
            List.of(),
            List.of("sort.js"),
            List.of("sort.js"),
            List.of(new PlanNodeSpec.Output(PlanNodeSpec.Kind.FILE, "sort.js", true)),
            List.of("排序正确"),
            null);
    var review =
        new CandidateRunPlan.Node(
            "review",
            "独立审查改动",
            "review",
            new AgentDefinitionRef("workspace-change-review", 1),
            List.of("impl"),
            List.of(),
            List.of(),
            List.of(new PlanNodeSpec.Output(PlanNodeSpec.Kind.TEXT, null, true)),
            List.of("审查通过"),
            null);
    persister.persistFromCandidate(
        task,
        sourceRunId,
        PlanCandidateConfirmationService.defaultRunLimits(),
        "父运行创建",
        new CandidateRunPlan(1, "a".repeat(64), List.of(impl, review), List.of()),
        preparedScope,
        null);
    db.update("update runs set status = 'COMPLETED' where id = ?", sourceRunId.toString());
    return sourceRunId.toString();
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

  private long count(String table) {
    Long value = db.queryForObject("select count(*) from " + table, Long.class);
    return value == null ? 0 : value;
  }
}
