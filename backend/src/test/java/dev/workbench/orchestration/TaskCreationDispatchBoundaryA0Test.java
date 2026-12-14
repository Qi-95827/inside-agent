package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunLimits;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.planning.EntryPolicyService;
import dev.workbench.store.RunStateStore;
import dev.workbench.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * A0 事务与调度集成验证：证明「TaskCreationService 事务提交 ↔ RunDispatchService 提交后派发 ↔ RunExecutionEngine 认领」
 * 的真实边界，为 A2 首课 {@code lesson_launch} 集成提供实证依据。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a0_tx_dispatch;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-a0-tx",
      "workbench.model.allow-mock-runs=true",
      "workbench.outbound.allow-loopback=true"
    })
class TaskCreationDispatchBoundaryA0Test {
  @Autowired RunService runService;
  @Autowired TaskCreationService taskCreationService;
  @Autowired TaskCreationHooks creationHooks;
  @Autowired WorkflowScheduler workflowScheduler;
  @Autowired RunStateStore runStateStore;
  @Autowired EntryPolicyService entryPolicyService;
  @Autowired WorkspaceService workspaceService;
  @Autowired JdbcTemplate db;
  @Autowired TransactionTemplate tx;

  @TempDir Path temp;

  @AfterEach
  void cleanup() {
    creationHooks.reset();
    runService.beforeDispatch = () -> {};
  }

  private String prepareWorkspace() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo-" + UUID.randomUUID()));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@example.invalid");
    git(repo, "config", "user.name", "Test");
    Files.writeString(
        repo.resolve("shipping.js"),
        "export function shippingCost(total) { return total >= 100 ? 0 : 10; }\n",
        StandardCharsets.UTF_8);
    git(repo, "add", ".");
    git(repo, "commit", "-m", "fixture");
    var ws = workspaceService.create(repo.toString(), "main");
    return ws.id();
  }

  private static void git(Path dir, String... args) throws Exception {
    var cmd = new java.util.ArrayList<String>(List.of("git", "-C", dir.toString()));
    cmd.addAll(List.of(args));
    var p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, p.waitFor(), out);
  }

  private int count(String table) {
    Integer n = db.queryForObject("select count(*) from " + table, Integer.class);
    return n == null ? 0 : n;
  }

  @Test
  void rollbackInsideTaskCreationLeavesZeroOrphanRowsAndZeroDispatches() throws Exception {
    String wsId = prepareWorkspace();
    int tasksBefore = count("tasks");
    int runsBefore = count("runs");
    int plansBefore = count("workflow_plans");
    int nodesBefore = count("plan_nodes");
    int eventsBefore = count("events");
    int authBefore = count("task_workspace_scopes");
    int policyBefore = count("task_entry_policies");
    int costBefore = count("run_cost_limits");
    int dispatchBefore = runService.dispatchInvocationCount;

    creationHooks.setBeforeEntryPolicySave(
        () -> {
          throw new IllegalStateException("A0 模拟事务中段失败");
        });

    var request =
        CreateTaskRequest.builder()
            .goal("检查 shipping.js 免邮阈值")
            .scenario(Scenario.NORMAL.code())
            .modelMode(ModelMode.MOCK.code())
            .workspace(wsId, null)
            .fileScopes(List.of("shipping.js"))
            .writeEnabled(true)
            .entryKind(TaskEntryKind.CODE)
            .acceptanceCriteria(List.of("受控检查完成"))
            .maxCostMicros(10_000L)
            .build();

    assertThrows(IllegalStateException.class, () -> runService.create(request));

    assertEquals(tasksBefore, count("tasks"), "回滚后不得残留 task");
    assertEquals(runsBefore, count("runs"), "回滚后不得残留 run");
    assertEquals(plansBefore, count("workflow_plans"), "回滚后不得残留 workflow_plan");
    assertEquals(nodesBefore, count("plan_nodes"), "回滚后不得残留 plan_node");
    assertEquals(eventsBefore, count("events"), "回滚后不得残留 event");
    assertEquals(authBefore, count("task_workspace_scopes"), "回滚后不得残留工作区授权");
    assertEquals(policyBefore, count("task_entry_policies"), "回滚后不得残留入口策略");
    assertEquals(costBefore, count("run_cost_limits"), "回滚后不得残留费用上限");
    assertEquals(dispatchBefore, runService.dispatchInvocationCount, "事务失败绝对不得触发派发");
  }

  @Test
  void costBindFailureRollsBackTaskRunAndWorkflowPlanAtomically() throws Exception {
    String wsId = prepareWorkspace();
    int tasksBefore = count("tasks");
    int runsBefore = count("runs");
    int plansBefore = count("workflow_plans");

    UUID taskId = UUID.randomUUID();
    UUID runId = UUID.randomUUID();
    var task =
        new TaskDefinition(
            taskId,
            "费用绑定失败原子回滚验证",
            Scenario.NORMAL,
            ModelMode.USER,
            wsId,
            "shipping.js",
            false,
            null,
            false,
            List.of(),
            List.of("验收"),
            TaskEntryKind.GENERAL,
            List.of("shipping.js"),
            Map.of(),
            Map.of(),
            "nonexistent-connection-id",
            "zh-CN",
            false);
    var limits = new RunLimits(4, 4, 2, null, null, 30, null, null);
    var template = workflowScheduler.template("workspace-analysis");

    // BYOK 未配置参考单价时 costs.bindLimit 抛出 CodedClientException；前面创建的 task/run/plan 必须全量回滚。
    assertThrows(
        RuntimeException.class,
        () ->
            taskCreationService.persist(
                task,
                runId,
                limits,
                "init",
                template,
                false,
                entryPolicyService.validate(
                    TaskEntryKind.CODE,
                    "费用绑定失败原子回滚验证",
                    wsId,
                    true,
                    List.of("shipping.js"),
                    List.of("验收")),
                null,
                null,
                50_000L));

    assertEquals(tasksBefore, count("tasks"));
    assertEquals(runsBefore, count("runs"));
    assertEquals(plansBefore, count("workflow_plans"));
  }

  @Test
  void dispatchAfterCommitFiresOnlyAfterOuterTransactionCommitsAndSeesCommittedRows()
      throws Exception {
    String wsId = prepareWorkspace();
    UUID taskId = UUID.randomUUID();
    UUID runId = UUID.randomUUID();
    var task =
        new TaskDefinition(
            taskId,
            "提交后可见性验证",
            Scenario.NORMAL,
            ModelMode.MOCK,
            wsId,
            "shipping.js",
            false,
            null,
            false,
            List.of(),
            List.of("验收"),
            TaskEntryKind.GENERAL,
            List.of("shipping.js"),
            Map.of(),
            Map.of(),
            null,
            "zh-CN",
            false);
    var limits = new RunLimits(4, 4, 2, null, null, 30, null, null);
    var template = workflowScheduler.template("workspace-analysis");

    // 1) 外层事务回滚时：RunService.launch / dispatchContinuation（调用 dispatchAfterCommit）不得派发。
    int beforeRollback = runService.dispatchInvocationCount;
    tx.executeWithoutResult(
        status -> {
          taskCreationService.persist(task, runId, limits, "init", template, false, null);
          runService.dispatchContinuation(runId.toString());
          assertEquals(
              beforeRollback,
              runService.dispatchInvocationCount,
              "外层事务尚未提交前不得提前派发");
          status.setRollbackOnly();
        });
    assertEquals(
        beforeRollback, runService.dispatchInvocationCount, "外层事务回滚后绝对不得触发派发");
    assertEquals(0, db.queryForObject("select count(*) from runs where id=?", Integer.class, runId.toString()));

    // 2) 外层事务提交时：dispatchAfterCommit 必须在提交后触发，且独立新事务里能立即读到已提交的 Run 与 Plan。
    UUID committedRunId = UUID.randomUUID();
    UUID committedTaskId = UUID.randomUUID();
    var committedTask =
        new TaskDefinition(
            committedTaskId,
            "提交后派发验证",
            Scenario.NORMAL,
            ModelMode.MOCK,
            wsId,
            "shipping.js",
            false,
            null,
            false,
            List.of(),
            List.of("验收"),
            TaskEntryKind.GENERAL,
            List.of("shipping.js"),
            Map.of(),
            Map.of(),
            null,
            "zh-CN",
            false);
    var seenInNewTx = new AtomicBoolean(false);
    var dispatchCalled = new CountDownLatch(1);
    var requiresNew = new TransactionTemplate(tx.getTransactionManager());
    requiresNew.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);

    runService.beforeDispatch =
        () -> {
          Boolean exists =
              requiresNew.execute(
                  ignored -> {
                    Integer r =
                        db.queryForObject(
                            "select count(*) from runs where id=?",
                            Integer.class,
                            committedRunId.toString());
                    Integer p =
                        db.queryForObject(
                            "select count(*) from workflow_plans where run_id=?",
                            Integer.class,
                            committedRunId.toString());
                    return r != null && r == 1 && p != null && p == 1;
                  });
          seenInNewTx.set(Boolean.TRUE.equals(exists));
          dispatchCalled.countDown();
        };

    tx.executeWithoutResult(
        status -> {
          taskCreationService.persist(
              committedTask, committedRunId, limits, "init", template, false, null);
          runService.dispatchContinuation(committedRunId.toString());
          assertEquals(0L, dispatchCalled.getCount() == 0 ? 1L : 0L);
        });

    assertTrue(dispatchCalled.await(5, TimeUnit.SECONDS), "提交后应触发一次派发");
    assertTrue(seenInNewTx.get(), "afterCommit 触发时独立新事务必须已能看到落库的 Run 与 Plan");
  }

  @Test
  void duplicateDispatchForSameRunIdExecutesAtMostOnceAtClaimBoundary() throws Exception {
    String wsId = prepareWorkspace();
    var request =
        CreateTaskRequest.builder()
            .goal("验证同一 runId 重复派发不会双执行")
            .scenario(Scenario.NORMAL.code())
            .modelMode(ModelMode.MOCK.code())
            .workspace(wsId, null)
            .fileScopes(List.of("shipping.js"))
            .writeEnabled(false)
            .entryKind(TaskEntryKind.TEST)
            .acceptanceCriteria(List.of("核对运行只启动一次"))
            .maxCostMicros(10_000L)
            .build();

    String runId = runService.create(request);
    // 等待首轮执行进入终态
    long deadline = System.currentTimeMillis() + 15_000L;
    RunStatus status = RunStatus.PENDING;
    while (System.currentTimeMillis() < deadline) {
      status = runStateStore.runSnapshot(runId).status();
      if (!status.canCancel() && status != RunStatus.PENDING) break;
      Thread.sleep(50);
    }
    assertFalse(status.canCancel(), "运行应已到达终态：" + status);

    int modelCallsAfterFirst =
        db.queryForObject(
            "select count(*) from model_invocations where run_id=?", Integer.class, runId);
    int runStartedEventsAfterFirst =
        db.queryForObject(
            "select count(*) from events where run_id=? and event_type='RUN_STARTED'",
            Integer.class,
            runId);
    assertEquals(1, runStartedEventsAfterFirst);
    assertTrue(modelCallsAfterFirst >= 1);

    // 模拟 RECONCILE / 重复投递：对同一 runId 再次调用 dispatchConfirmed
    var secondDispatchObserved = new CountDownLatch(1);
    var callsBeforeSecond = new AtomicInteger(modelCallsAfterFirst);
    runService.beforeDispatch = secondDispatchObserved::countDown;
    runService.dispatchConfirmed(runId);
    assertTrue(secondDispatchObserved.await(5, TimeUnit.SECONDS));
    Thread.sleep(200);

    int modelCallsAfterSecond =
        db.queryForObject(
            "select count(*) from model_invocations where run_id=?", Integer.class, runId);
    int runStartedAfterSecond =
        db.queryForObject(
            "select count(*) from events where run_id=? and event_type='RUN_STARTED'",
            Integer.class,
            runId);
    assertEquals(callsBeforeSecond.get(), modelCallsAfterSecond, "非 PENDING 运行重复派发绝不能再次调模型");
    assertEquals(1, runStartedAfterSecond, "非 PENDING 运行重复派发绝不能再次启动工作流");
  }
}
