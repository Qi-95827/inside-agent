package dev.workbench.subagent;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.CheckpointStage;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.StopCause;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.agent.execution.SubagentReadonlyPolicy;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.framework.tool.ReadOnlySubagentPort;
import dev.workbench.framework.tool.SubagentGrant;
import dev.workbench.framework.tool.ToolContracts;
import dev.workbench.framework.tool.ToolEffect;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.orchestration.ReadOnlySubagentRunner;
import dev.workbench.planning.PlanService;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.task.CostService;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

/**
 * M4 只读子分队的结构性红线。
 *
 * <p>每个用例都锁定一条「不可降级」的约束：开关关闭就不可见、深度封顶不可绕过、子实例只读且不能再派发、
 * 轮次封顶 4、预算拒绝不炸父运行、取消必须上抛、账本无论成败都要落一行。
 */
class ReadOnlySubagentTest {
  private static final String RUN_ID = "run-" + UUID.randomUUID();
  private static final String PARENT_AGENT_ID = UUID.randomUUID().toString();

  private final InvocationRepository agents = mock(InvocationRepository.class);
  private final PlanService plans = mock(PlanService.class);
  private final CostService costs = mock(CostService.class);
  private final SubagentLedgerStore ledger = mock(SubagentLedgerStore.class);
  private final ObjectProvider<AgentExecutor> executors = mock(ObjectProvider.class);
  private final SubagentReadonlyPolicy policy = new SubagentReadonlyPolicy(true, 4000, 30);

  private ReadOnlySubagentRunner runner;

  @BeforeEach
  void setUp() {
    runner = new ReadOnlySubagentRunner(executors, agents, plans, costs, ledger, policy);
    when(plans.find(RUN_ID)).thenReturn(List.of());
  }

  @Test
  void toolKindIsReadOnlyAndScopeVersioned() {
    assertEquals(ToolEffect.READ_ONLY, ToolContracts.effectFor(ToolKind.SUBAGENT_READONLY_EXPLORE));
    assertEquals(
        ToolContracts.READ_SCOPE_VERSION,
        ToolContracts.versionFor(ToolKind.SUBAGENT_READONLY_EXPLORE, 3));
    assertEquals("delegate_readonly_explore", ToolKind.SUBAGENT_READONLY_EXPLORE.recordName());
  }

  @Test
  void switchOffMakesTheToolDelegableFalseAndRefusesThePort() {
    var disabled = new SubagentReadonlyPolicy(false, 4000, 30);
    var offRunner = new ReadOnlySubagentRunner(executors, agents, plans, costs, ledger, disabled);

    assertFalse(SubagentGrant.disabled().delegable());
    var result = offRunner.launch(request(0, "问题", "目的"));
    assertTrue(result.rejected());
    verify(agents, never()).insertAgent(anyString(), anyString(), any(), anyString(), anyString());
  }

  @Test
  void depthOneItselfCannotDelegateAgain() {
    var result = runner.launch(request(1, "问题", "目的"));
    assertTrue(result.rejected());
    assertTrue(result.message().contains("DEPTH_LIMIT_EXCEEDED"));
    verify(agents, never()).insertAgent(anyString(), anyString(), any(), anyString(), anyString());
  }

  @Test
  void requestRejectsDepthTwoAtConstruction() {
    var exceeded =
        assertThrows(
            IllegalArgumentException.class,
            () ->
                new AgentExecutionRequest(
                        AgentRole.ANALYST,
                        UUID.randomUUID().toString(),
                        new AgentInput(RUN_ID, "目标", List.of()),
                        "ws-1",
                        List.of("a.md"),
                        false,
                        Scenario.NORMAL,
                        ModelMode.MOCK,
                        CheckpointStage.BEFORE_TOOL,
                        null,
                        mock(AgentRuntime.class),
                        null,
                        null)
                    .withDelegationDepth(2));
    assertTrue(exceeded.getMessage().contains("DEPTH_LIMIT_EXCEEDED"));
  }

  @Test
  void childRunsAsDepthOneReadOnlyWithDistinctAgentAndLedgerRow() {
    var captured = new AtomicReference<AgentExecutionRequest>();
    when(executors.getIfAvailable()).thenReturn(childExecutor(captured));

    var result = runner.launch(request(0, "定位重试策略", "定位重试策略"));

    assertTrue(result.succeeded(), result.message());
    var child = captured.get();
    assertEquals(1, child.delegationDepth(), "子实例必须是深度 1");
    assertNotEquals(PARENT_AGENT_ID, child.agentId(), "子实例必须有独立 agentId");
    assertFalse(child.writeEnabled(), "子实例不得写入");
    assertTrue(child.writeFiles().isEmpty(), "子实例不得有写入文件");
    assertEquals(List.of("a.md", "b.md"), child.fileScopes(), "只继承父节点读取范围");
    assertEquals(1, result.toolCalls());
    assertEquals(120, result.inputTokens());
    assertEquals(20, result.outputTokens());
    assertNull(result.costMicros(), "没有真实结算证据时费用必须诚实为 null");

    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertEquals(SubagentLedgerStore.SUCCEEDED, rows.getValue().status());
    assertEquals(1, rows.getValue().depth());
    assertEquals(1, rows.getValue().toolCalls());
    assertEquals(120, rows.getValue().subagentInputTokens());
    assertNull(rows.getValue().subagentCostMicros());
    assertEquals("定位重试策略", rows.getValue().purpose());
  }

  @Test
  void overBudgetBecomesToolLevelRejectionInsteadOfCrashingTheParent() {
    when(executors.getIfAvailable())
        .thenReturn(
            request -> {
              throw new StopExecution(StopCause.COST_LIMIT, "实际费用已超过硬预算");
            });

    var result = runner.launch(request(0, "问题", "目的"));

    assertTrue(result.rejected(), "超预算必须是工具级拒绝");
    assertEquals(SubagentLedgerStore.BUDGET_EXCEEDED, result.status());
    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertEquals(SubagentLedgerStore.BUDGET_EXCEEDED, rows.getValue().status());
  }

  @Test
  void userCancelPropagatesAndStillLeavesALedgerRow() {
    when(executors.getIfAvailable())
        .thenReturn(
            request -> {
              throw new StopExecution(StopCause.USER_CANCELLED, "用户已取消运行。");
            });

    var cancelled =
        assertThrows(StopExecution.class, () -> runner.launch(request(0, "问题", "目的")));

    assertEquals(StopCause.USER_CANCELLED, cancelled.stopCause());
    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertEquals(SubagentLedgerStore.CANCELLED, rows.getValue().status());
    verify(agents).finishAgent(anyString(), any(), any(), anyString());
  }

  @Test
  void failedChildIsRecordedAsFailedAndNeverAsSucceeded() {
    when(executors.getIfAvailable())
        .thenReturn(
            request -> {
              throw new IllegalStateException("模型连接中断");
            });

    var result = runner.launch(request(0, "问题", "目的"));

    assertTrue(result.rejected());
    assertEquals(SubagentLedgerStore.FAILED, result.status());
    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertEquals(SubagentLedgerStore.FAILED, rows.getValue().status());
  }

  private AgentExecutor childExecutor(AtomicReference<AgentExecutionRequest> captured) {
    return request -> {
      captured.set(request);
      var runtime = request.runtime();
      runtime.beforeTool(ToolKind.WORKSPACE_SEARCH, 1, "fingerprint");
      runtime.toolResult("x".repeat(400));
      runtime.modelResult(120, 20);
      return "子分队摘要";
    };
  }

  private ReadOnlySubagentPort.Request request(int depth, String question, String purpose) {
    return new ReadOnlySubagentPort.Request(
        RUN_ID,
        PARENT_AGENT_ID,
        PARENT_AGENT_ID,
        AgentRole.ANALYST,
        "ws-1",
        List.of("a.md", "b.md"),
        Scenario.NORMAL,
        ModelMode.MOCK,
        null,
        null,
        null,
        "zh-CN",
        false,
        childParentRuntime(),
        question,
        purpose,
        depth,
        4000);
  }

  /** 父运行时：子运行时是一个同类型桩，保证装饰器只统计真实回调。 */
  private AgentRuntime childParentRuntime() {
    var child = mock(AgentRuntime.class);
    when(child.beforeTool(any(), org.mockito.ArgumentMatchers.anyInt(), anyString()))
        .thenReturn(UUID.randomUUID());
    var parent = mock(AgentRuntime.class);
    when(parent.subagentRuntime(anyString())).thenReturn(child);
    return parent;
  }
}
