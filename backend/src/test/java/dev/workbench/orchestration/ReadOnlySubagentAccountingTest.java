package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.framework.agent.execution.AgentExecutor;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.agent.execution.SubagentReadonlyPolicy;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.tool.ReadOnlySubagentPort;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.task.CostService;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

/** 只读子分队用量装饰器的边界：真实 0、observation 透传、结算前失败不记账。 */
class ReadOnlySubagentAccountingTest {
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
  void genuineZeroInputAndOutputStayZeroInTheLedgerInsteadOfNull() {
    var child = mock(AgentRuntime.class);
    when(child.beforeTool(any(), anyInt(), anyString())).thenReturn(UUID.randomUUID());
    when(executors.getIfAvailable())
        .thenReturn(
            request -> {
              request.runtime().modelResult(0, 0);
              return "子分队摘要";
            });

    var result = runner.launch(request(child));

    assertTrue(result.succeeded(), result.message());
    assertEquals(0, result.inputTokens());
    assertEquals(0, result.outputTokens());
    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertEquals(0, rows.getValue().subagentInputTokens(), "真实上报的 0 不能被写成未上报");
    assertEquals(0, rows.getValue().subagentOutputTokens());
    assertEquals(SubagentLedgerStore.SUCCEEDED, rows.getValue().status());
  }

  @Test
  void failureBeforeSettlementDoesNotCountUsage() {
    var child = mock(AgentRuntime.class);
    doThrow(new IllegalStateException("结算前落库失败"))
        .when(child)
        .modelResult(any(), any(), any());
    when(executors.getIfAvailable())
        .thenReturn(
            request -> {
              request.runtime().modelResult(5, 3);
              return "不可达";
            });

    var result = runner.launch(request(child));

    assertEquals(SubagentLedgerStore.FAILED, result.status());
    assertNull(result.inputTokens(), "结算前失败不得记成已发生用量");
    assertNull(result.outputTokens());
    var rows = ArgumentCaptor.forClass(SubagentLedgerStore.Entry.class);
    verify(ledger).record(rows.capture());
    assertNull(rows.getValue().subagentInputTokens());
    assertNull(rows.getValue().subagentOutputTokens());
  }

  @Test
  void threeArgumentObservationIsForwardedToTheDelegate() {
    var delegate = mock(AgentRuntime.class);
    var usage = new ReadOnlySubagentRunner.UsageCapturingRuntime(delegate);
    var observation =
        new ModelCallObservation(7, 2, null, "VENDOR_API_DEEPSEEK", "a".repeat(64), 0.5, 2);

    usage.modelResult(11, 13, observation);

    verify(delegate).modelResult(11, 13, observation);
    assertEquals(11, usage.inputTokens());
    assertEquals(13, usage.outputTokens());
  }

  @Test
  void twoArgumentCallIsStillForwardedAsAnEmptyObservation() {
    var delegate = mock(AgentRuntime.class);
    var usage = new ReadOnlySubagentRunner.UsageCapturingRuntime(delegate);

    usage.modelResult(0, 0);

    verify(delegate).modelResult(0, 0, ModelCallObservation.EMPTY);
    assertEquals(0, usage.inputTokens());
    assertEquals(0, usage.outputTokens());
  }

  @Test
  void a1EvidenceCaptureCallbacksAreForwardedToDelegateWithChildIdentity() {
    var delegate = mock(AgentRuntime.class);
    var usage = new ReadOnlySubagentRunner.UsageCapturingRuntime(delegate);
    var scope =
        new dev.workbench.framework.trace.Scope(
            RUN_ID, "plan-1", "node-1", "attempt-1", "child-agent", "main");
    var handle = new dev.workbench.framework.trace.ModelHandle(scope, "mc-sub-1");
    var dispatch = new dev.workbench.framework.trace.Dispatch(handle, 0);
    var deliveryEvidence =
        new dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence(
            dispatch, "JSON", "RECONSTRUCTED", "{}", null, List.of());
    var outputEvidence =
        new dev.workbench.framework.trace.EvidenceCaptureModels.ModelOutputEvidence(
            handle, dispatch, "JSON", "RECONSTRUCTED", "{}", null, List.of());

    usage.beforeModelDelivery(dispatch, List.of("msg"), List.of(), deliveryEvidence);
    usage.modelTrace(handle, dispatch, null, outputEvidence);
    usage.modelDispatchCompleted(
        dispatch,
        List.of(),
        dev.workbench.framework.trace.TraceCorrelation.OriginStatus.VERIFIED);

    verify(delegate).beforeModelDelivery(dispatch, List.of("msg"), List.of(), deliveryEvidence);
    verify(delegate).modelTrace(handle, dispatch, null, outputEvidence);
    verify(delegate)
        .modelDispatchCompleted(
            dispatch,
            List.of(),
            dev.workbench.framework.trace.TraceCorrelation.OriginStatus.VERIFIED);
  }

  private ReadOnlySubagentPort.Request request(AgentRuntime child) {
    var parent = mock(AgentRuntime.class);
    when(parent.subagentRuntime(anyString())).thenReturn(child);
    when(child.beforeTool(any(), anyInt(), anyString())).thenReturn(UUID.randomUUID());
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
        parent,
        "问题",
        "目的",
        0,
        4000);
  }
}
