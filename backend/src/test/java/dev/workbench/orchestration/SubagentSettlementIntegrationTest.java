package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RoleBudget;
import dev.workbench.domain.RunLimits;
import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.agent.execution.SubagentReadonlyPolicy;
import dev.workbench.framework.control.AgentBudgetPolicy;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.control.RunControl;
import dev.workbench.framework.control.RunControlStore;
import dev.workbench.framework.model.AgentModelRegistry.ModelReference;
import dev.workbench.framework.tool.ReadOnlySubagentPort;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.store.RunRecordService;
import dev.workbench.store.RunStateStore;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.task.CostService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 真实 {@link ControlledAgentRuntime} + 真实 {@link CostService} 的结算边界。
 *
 * <p>锁定两条不可降级的账本事实：①「先结算、后超预算」路径的账本状态必须是
 * {@code BUDGET_EXCEEDED}，Token/费用等于真实结算；②子实例的厂商缓存与前缀观测必须落进
 * {@code model_invocations}，不能停在装饰器内存里。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:subagent-settlement;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-subagent-settlement"
    })
class SubagentSettlementIntegrationTest {
  private static final String RUN_ID = UUID.randomUUID().toString();

  @Autowired CostService costs;
  @Autowired RunControlStore controls;
  @Autowired InvocationRepository invocations;
  @Autowired SubagentLedgerStore ledgerRows;
  @Autowired RunRecordService records;
  @Autowired AgentAssemblyRecordService assemblies;
  @Autowired JdbcTemplate jdbc;

  @Test
  void settledThenOverBudgetIsBudgetExceededWithActualSettlementTokensAndCost() {
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 10, 10, "test");
    costs.bindLimit(RUN_ID, ModelMode.MOCK, 300L);

    var child = runtimeFor(RUN_ID, UUID.randomUUID().toString());
    var parent = mock(AgentRuntime.class);
    when(parent.subagentRuntime(anyString())).thenReturn(child);
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  var runtime = request.runtime();
                  runtime.assemblyResolved(components());
                  runtime.beforeModel(ModelKind.MOCK);
                  // ControlledAgentRuntime 先结算 500，再因上限 300 抛出 COST_LIMIT。
                  runtime.modelResult(100, 400, ModelCallObservation.EMPTY);
                  return "不可达";
                });
    var plans = mock(PlanService.class);
    when(plans.find(RUN_ID)).thenReturn(List.of());
    var runner =
        new ReadOnlySubagentRunner(
            executors,
            mock(InvocationRepository.class),
            plans,
            costs,
            ledgerRows,
            new SubagentReadonlyPolicy(true, 4000, 30));

    var result = runner.launch(request(parent));

    assertTrue(result.rejected(), "超预算必须是工具级拒绝");
    assertEquals(SubagentLedgerStore.BUDGET_EXCEEDED, result.status());
    assertEquals(100, result.inputTokens());
    assertEquals(400, result.outputTokens());
    assertEquals(500L, result.costMicros(), "费用必须等于真实结算额");

    var rows = ledgerRows.forRun(RUN_ID);
    assertEquals(1, rows.size());
    assertEquals(SubagentLedgerStore.BUDGET_EXCEEDED, rows.getFirst().status());
    assertEquals(100, rows.getFirst().subagentInputTokens());
    assertEquals(400, rows.getFirst().subagentOutputTokens());
    assertEquals(500L, rows.getFirst().subagentCostMicros());

    var estimate = costs.estimate(RUN_ID);
    assertEquals(500L, estimate.get("SETTLED_MICROS"));
    assertEquals(200L, estimate.get("OVERAGE_MICROS"));
    @SuppressWarnings("unchecked")
    var reservation =
        (Map<String, Object>)
            ((List<?>) estimate.get("RESERVATIONS")).getFirst();
    assertEquals("OVER_BUDGET", reservation.get("STATUS"));
    assertEquals(200L, reservation.get("OVER_BUDGET_MICROS"));
  }

  @Test
  void userCancelledAfterOneRealSettlementKeepsExactlyThatCost() {
    String runId = UUID.randomUUID().toString();
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 10, 10, "test");
    costs.bindLimit(runId, ModelMode.MOCK, 30_000L);
    var parent = runtimeFor(runId, UUID.randomUUID().toString());
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  var runtime = request.runtime();
                  runtime.assemblyResolved(components());
                  runtime.beforeModel(ModelKind.MOCK);
                  runtime.modelResult(100, 400, ModelCallObservation.EMPTY);
                  throw new dev.workbench.framework.control.StopExecution(
                      dev.workbench.domain.StopCause.USER_CANCELLED, "用户已取消运行。");
                });
    var runner = runner(executors, costs);

    var cancelled =
        assertThrows(
            dev.workbench.framework.control.StopExecution.class,
            () -> runner.launch(request(runId, parent)));
    assertEquals(dev.workbench.domain.StopCause.USER_CANCELLED, cancelled.stopCause());

    var row = ledgerRows.forRun(runId).getFirst();
    assertEquals(SubagentLedgerStore.CANCELLED, row.status());
    assertEquals(100, row.subagentInputTokens());
    assertEquals(400, row.subagentOutputTokens());
    assertEquals(500L, row.subagentCostMicros(), "不能丢失取消前已经真实结算的 500 微单位");
  }

  @Test
  void interruptedAfterOneRealSettlementKeepsExactlyThatCost() throws Exception {
    String runId = UUID.randomUUID().toString();
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 10, 10, "test");
    costs.bindLimit(runId, ModelMode.MOCK, 30_000L);
    var parent = runtimeFor(runId, UUID.randomUUID().toString());
    var settled = new java.util.concurrent.CountDownLatch(1);
    var block = new java.util.concurrent.CountDownLatch(1);
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  var runtime = request.runtime();
                  runtime.assemblyResolved(components());
                  runtime.beforeModel(ModelKind.MOCK);
                  runtime.modelResult(100, 400, ModelCallObservation.EMPTY);
                  settled.countDown();
                  try {
                    block.await(10, java.util.concurrent.TimeUnit.SECONDS);
                  } catch (InterruptedException interrupted) {
                    Thread.currentThread().interrupt();
                  }
                  return "不可达";
                });
    var runner = runner(executors, costs);
    var failure = new java.util.concurrent.atomic.AtomicReference<Throwable>();
    Thread launch =
        new Thread(
            () -> {
              try {
                runner.launch(request(runId, parent));
              } catch (Throwable thrown) {
                failure.set(thrown);
              }
            });
    launch.start();
    assertTrue(settled.await(5, java.util.concurrent.TimeUnit.SECONDS));
    launch.interrupt();
    launch.join(5_000);

    assertTrue(failure.get() instanceof dev.workbench.framework.control.StopExecution, String.valueOf(failure.get()));
    assertEquals(
        dev.workbench.domain.StopCause.INTERRUPTED,
        ((dev.workbench.framework.control.StopExecution) failure.get()).stopCause());
    var row = ledgerRows.forRun(runId).getFirst();
    assertEquals(SubagentLedgerStore.CANCELLED, row.status());
    assertEquals(100, row.subagentInputTokens());
    assertEquals(400, row.subagentOutputTokens());
    assertEquals(500L, row.subagentCostMicros(), "中断也不能丢失已真实结算的 500 微单位");
  }

  @Test
  void lateChildSettlementReconcilesTheSingleTerminalLedgerAfterParentInterrupt() throws Exception {
    String runId = UUID.randomUUID().toString();
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 10, 10, "test");
    costs.bindLimit(runId, ModelMode.MOCK, 30_000L);
    var parent = runtimeFor(runId, UUID.randomUUID().toString());
    var settled = new java.util.concurrent.CountDownLatch(1);
    var release = new java.util.concurrent.CountDownLatch(1);
    var childInterrupted = new java.util.concurrent.atomic.AtomicBoolean();
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  var runtime = request.runtime();
                  runtime.assemblyResolved(components());
                  runtime.beforeModel(ModelKind.MOCK);
                  // delegate 内真实 settle 500 后，UsageCapturingRuntime.observe 才被调用；
                  // 测试钩子在 observe 累加前暂停，精确复现「已提交结算、尚未写内存」的窗口。
                  runtime.modelResult(100, 400, ModelCallObservation.EMPTY);
                  return "不可达";
                });
    var runner = runner(executors, costs);
    runner.setBeforeObserveForTest(
        () -> {
          settled.countDown();
          while (true) {
            try {
              release.await();
              break;
            } catch (InterruptedException interrupted) {
              childInterrupted.set(true);
            }
          }
          if (childInterrupted.get()) Thread.currentThread().interrupt();
        });
    var failure = new java.util.concurrent.atomic.AtomicReference<Throwable>();
    Thread launch =
        new Thread(
            () -> {
              try {
                runner.launch(request(runId, parent));
              } catch (Throwable thrown) {
                failure.set(thrown);
              }
            });
    launch.start();
    assertTrue(settled.await(5, java.util.concurrent.TimeUnit.SECONDS));
    assertEquals(
        500L,
        costs.estimate(runId).get("SETTLED_MICROS"),
        "父线程离开 future.get 前，数据库必须已有真实 500 结算");

    launch.interrupt();
    launch.join(5_000);
    assertTrue(failure.get() instanceof dev.workbench.framework.control.StopExecution, String.valueOf(failure.get()));
    assertEquals(
        dev.workbench.domain.StopCause.INTERRUPTED,
        ((dev.workbench.framework.control.StopExecution) failure.get()).stopCause());

    var initial = ledgerRows.forRun(runId);
    assertEquals(1, initial.size(), "父线程必须先落唯一终态账本");
    assertEquals(SubagentLedgerStore.CANCELLED, initial.getFirst().status());
    assertNull(initial.getFirst().subagentCostMicros(), "子线程尚未 observe 时初始终态费用为空");

    release.countDown();
    var reconciled = awaitLedgerCost(runId, 500L);
    assertEquals(1, reconciled.size(), "迟到回补不得新增第二条账本");
    assertEquals(SubagentLedgerStore.CANCELLED, reconciled.getFirst().status());
    assertEquals(100, reconciled.getFirst().subagentInputTokens());
    assertEquals(400, reconciled.getFirst().subagentOutputTokens());
    assertEquals(500L, reconciled.getFirst().subagentCostMicros());
  }

  private List<SubagentLedgerStore.Entry> awaitLedgerCost(String runId, long expected)
      throws InterruptedException {
    long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
    while (System.nanoTime() < deadline) {
      var rows = ledgerRows.forRun(runId);
      if (rows.size() == 1 && Long.valueOf(expected).equals(rows.getFirst().subagentCostMicros()))
        return rows;
      Thread.sleep(20);
    }
    return ledgerRows.forRun(runId);
  }

  @Test
  void tokensWithPriceButNoRealSettlementLeaveCostNull() {
    String runId = UUID.randomUUID().toString();
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 10, 10, "test");
    costs.bindLimit(runId, ModelMode.MOCK, 30_000L);
    // 只上报 Token、不预留也不结算：CostService.microsFor 即使能算出价格，也绝不能被写入真实费用列。
    var child = mock(AgentRuntime.class);
    when(child.subagentRuntime(anyString())).thenReturn(child);
    var parent = mock(AgentRuntime.class);
    when(parent.subagentRuntime(anyString())).thenReturn(child);
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  request.runtime().modelResult(100, 400, ModelCallObservation.EMPTY);
                  return "子分队摘要";
                });
    var runner = runner(executors, costs);

    var result = runner.launch(request(runId, parent));

    assertTrue(result.succeeded(), result.message());
    assertEquals(100, result.inputTokens());
    assertEquals(400, result.outputTokens());
    assertNull(result.costMicros(), "没有真实 reservationId 时不得用单价补填费用");
    var row = ledgerRows.forRun(runId).getFirst();
    assertNull(row.subagentCostMicros(), "subagent_cost_micros 必须严格为 null");
    assertEquals(500L, costs.microsFor(runId, ModelKind.MOCK, null, 100, 400), "单价归因仍可独立计算");
  }

  @Test
  void trustedReadonlySubagentAssemblyPersistsOnceAndCredentialCannotBeReused() {
    String runId = newRun();
    var parent = trustedRuntime(runId);
    var executors = mock(ObjectProvider.class);
    when(executors.getIfAvailable())
        .thenReturn(
            (AgentExecutor)
                request -> {
                  request.runtime().assemblyResolved(components(Map.of(ToolKind.WORKSPACE_READ, 1)));
                  return "只读摘要";
                });
    var runner =
        new ReadOnlySubagentRunner(
            executors,
            invocations,
            mock(PlanService.class),
            costs,
            mock(SubagentLedgerStore.class),
            new SubagentReadonlyPolicy(true, 4000, 30),
            assemblies);

    var result = runner.launch(request(runId, parent));

    assertTrue(result.succeeded(), result.message());
    var stored = records.agentAssemblies(runId);
    assertEquals(1, stored.size());
    assertEquals(UUID.fromString(result.childAgentId()), stored.getFirst().agentId());
    assertThrows(
        IllegalStateException.class,
        () ->
            assemblies.recordSubagentAssembly(
                runId,
                result.childAgentId(),
                new AgentAssemblySnapshot(
                    AgentAssemblySnapshot.VERSION,
                    components(Map.of(ToolKind.WORKSPACE_READ, 1)),
                    budgetPolicy())));
  }

  @Test
  void ordinaryUnclaimedAgentCannotBypassPlanOwnershipEvenBySubagentEntry() {
    String runId = newRun();
    String agentId = UUID.randomUUID().toString();
    invocations.insertAgent(
        agentId, runId, AgentRole.ANALYST, "未认领实例", WorkbenchTime.now());
    var snapshot =
        new AgentAssemblySnapshot(
            AgentAssemblySnapshot.VERSION,
            components(Map.of(ToolKind.WORKSPACE_READ, 1)),
            budgetPolicy());

    assertThrows(
        IllegalStateException.class, () -> assemblies.recordAgentAssembly(runId, agentId, snapshot));
    assertThrows(
        IllegalStateException.class,
        () -> assemblies.recordSubagentAssembly(runId, agentId, snapshot));
    assertTrue(records.agentAssemblies(runId).isEmpty());
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT COUNT(*) FROM agent_assemblies WHERE agent_id = ?", Integer.class, agentId));
    assertNull(
        jdbc.queryForObject(
            "SELECT definition_id FROM agent_invocations WHERE id = ?", String.class, agentId));
  }

  @Test
  void trustedReadonlySubagentCannotAssembleWriteOrDelegationTools() {
    String runId = newRun();
    String agentId = UUID.randomUUID().toString();
    invocations.insertAgent(agentId, runId, AgentRole.ANALYST, "只读实例", WorkbenchTime.now());
    var registration = assemblies.registerReadonlySubagent(runId, agentId, AgentRole.ANALYST);
    try {
      assertThrows(
          IllegalStateException.class,
          () ->
              assemblies.recordSubagentAssembly(
                  runId,
                  agentId,
                  new AgentAssemblySnapshot(
                      AgentAssemblySnapshot.VERSION,
                      components(Map.of(ToolKind.WORKSPACE_WRITE, 1)),
                      budgetPolicy())));
    } finally {
      assemblies.unregisterReadonlySubagent(registration);
    }
    assertTrue(records.agentAssemblies(runId).isEmpty());
    assertNull(
        jdbc.queryForObject(
            "SELECT definition_id FROM agent_invocations WHERE id = ?", String.class, agentId));
  }

  private String newRun() {
    String runId = UUID.randomUUID().toString();
    String taskId = UUID.randomUUID().toString();
    TaskDefinition task =
        new TaskDefinition(
            UUID.fromString(taskId),
            "只读子实例装配测试",
            Scenario.NORMAL,
            ModelMode.MOCK,
            null,
            null,
            false,
            null,
            false,
            List.of(),
            List.of(),
            TaskEntryKind.GENERAL);
    records.createTaskAndFirstRun(
        task,
        UUID.fromString(runId),
        new RunLimits(4, 2, 2, null, null, 30, null, null),
        "只读子实例装配测试");
    return runId;
  }

  private ControlledAgentRuntime trustedRuntime(String runId) {
    var control = mock(RunControl.class);
    when(control.budgetPolicy(any(), any())).thenReturn(budgetPolicy());
    return new ControlledAgentRuntime(
        runId,
        UUID.randomUUID().toString(),
        control,
        assemblies,
        mock(RunStateStore.class),
        mock(RunEvidenceRecordService.class),
        null,
        costs,
        null,
        null);
  }

  private static AgentBudgetPolicy budgetPolicy() {
    return new AgentBudgetPolicy(
        1,
        new RunLimits(4, 2, 2, null, null, 30, null, null),
        new RoleBudget(5, 5),
        Map.of(),
        null);
  }

  private static AgentAssemblySnapshot.Components components(Map<ToolKind, Integer> tools) {
    return new AgentAssemblySnapshot.Components(
        new AgentDefinitionRef("readonly", 1),
        "a".repeat(64),
        new ModelReference(ModelMode.MOCK, "mock", 1),
        20,
        1,
        List.of(),
        tools,
        new AgentAssemblySnapshot.Authorization(
            1, AgentRole.ANALYST, 1, "ws-1", 1, "b".repeat(64), false),
        new AgentAssemblySnapshot.Input("c".repeat(64), List.of()));
  }

  private ReadOnlySubagentRunner runner(ObjectProvider<AgentExecutor> executors, CostService costs) {
    var plans = mock(PlanService.class);
    when(plans.find(anyString())).thenReturn(List.of());
    return new ReadOnlySubagentRunner(
        executors,
        mock(InvocationRepository.class),
        plans,
        costs,
        ledgerRows,
        new SubagentReadonlyPolicy(true, 4000, 30));
  }

  @Test
  void childVendorObservationPersistsToChildModelInvocationColumns() {
    String runId = UUID.randomUUID().toString();
    String agentId = UUID.randomUUID().toString();
    costs.publish("default", "mock", "CNY", 1_000_000, 1_000_000, 100, 100, "test");
    costs.bindLimit(runId, ModelMode.MOCK, 10_000L);
    var parent = runtimeFor(runId, UUID.randomUUID().toString());
    var child = (ControlledAgentRuntime) parent.subagentRuntime(agentId);
    child.assemblyResolved(components());
    child.beforeModel(ModelKind.MOCK);
    var usage = new ReadOnlySubagentRunner.UsageCapturingRuntime(child);
    var observation =
        new ModelCallObservation(9, 4, 2, "VENDOR_API_DEEPSEEK", "d".repeat(64), 0.75, 1);

    usage.modelResult(10, 2, observation);

    var rows = invocations.findModelCalls(runId);
    assertEquals(1, rows.size());
    var row = rows.getFirst();
    assertEquals(agentId, row.agentId());
    assertEquals(9, row.vendorCacheHitTokens());
    assertEquals(4, row.vendorCacheMissTokens());
    assertEquals(2, row.vendorCacheWriteTokens());
    assertEquals("VENDOR_API_DEEPSEEK", row.cacheBillingSource());
    assertEquals("d".repeat(64), row.prefixSha256());
    assertEquals(0.75, row.localPrefixHitRatio());
    assertEquals(1, row.prefixBreakBlockIndex());
    assertNotNull(usage.inputTokens());
    assertEquals(10, usage.inputTokens());
    assertEquals(2, usage.outputTokens());
    assertEquals(12L, usage.costMicros(), "费用取真实结算额，不是按上界估算");
  }

  private ControlledAgentRuntime runtimeFor(String runId, String agentId) {
    var snapshot =
        new RunSnapshot(
            UUID.fromString(runId),
            UUID.randomUUID(),
            null,
            RunStatus.RUNNING,
            0,
            0,
            20,
            20,
            20,
            null,
            null,
            300,
            0,
            null,
            null);
    var control =
        new RunControl(
            runId,
            snapshot,
            controls,
            new Object(),
            ConcurrentHashMap.newKeySet(),
            ConcurrentHashMap.newKeySet(),
            ConcurrentHashMap.newKeySet(),
            Map.of(),
            Map.of());
    return new ControlledAgentRuntime(
        runId,
        agentId,
        control,
        mock(AgentAssemblyRecordService.class),
        mock(RunStateStore.class),
        mock(RunEvidenceRecordService.class),
        null,
        costs);
  }

  private static AgentAssemblySnapshot.Components components() {
    return new AgentAssemblySnapshot.Components(
        new AgentDefinitionRef("analyst", 1),
        "a".repeat(64),
        new ModelReference(ModelMode.MOCK, "mock", 1),
        20,
        1,
        List.of(),
        Map.of(ToolKind.WORKSPACE_READ, 1),
        new AgentAssemblySnapshot.Authorization(
            1, AgentRole.ANALYST, 1, "ws-1", 1, "b".repeat(64), false),
        new AgentAssemblySnapshot.Input("c".repeat(64), List.of()));
  }

  private ReadOnlySubagentPort.Request request(AgentRuntime parent) {
    return request(RUN_ID, parent);
  }

  private ReadOnlySubagentPort.Request request(String runId, AgentRuntime parent) {
    return new ReadOnlySubagentPort.Request(
        runId,
        UUID.randomUUID().toString(),
        UUID.randomUUID().toString(),
        AgentRole.ANALYST,
        "ws-1",
        List.of("a.md"),
        Scenario.NORMAL,
        ModelMode.MOCK,
        null,
        null,
        null,
        "zh-CN",
        false,
        parent,
        "定位重试策略",
        "定位重试策略",
        0,
        4000);
  }
}
