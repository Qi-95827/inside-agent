package dev.workbench.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.domain.InvocationStatus;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.WorkflowAttempt;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.GlassboxTraceStore;
import dev.workbench.store.RunStateStore;
import dev.workbench.store.SubagentLedgerStore;
import dev.workbench.task.WorkflowExecutionService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.dao.EmptyResultDataAccessException;

/**
 * P5 双账本的归属与投影口径。
 *
 * <p>红线有两条：① 账本必须在 {@code ownership.requireRun} 之后才可读取，别人的运行连一次查询都不该发生；
 * ② 投影只搬运真实字段，未上报的 Token 与费用保持 null，绝不补 0。
 */
class SubagentLedgerProjectionTest {
  private static final String RUN_ID = UUID.randomUUID().toString();
  private static final UUID NODE_ID = UUID.randomUUID();
  private static final UUID AGENT_ID = UUID.randomUUID();

  private final RunStateStore runs = mock(RunStateStore.class);
  private final AgentAssemblyRecordService agents = mock(AgentAssemblyRecordService.class);
  private final PlanService plans = mock(PlanService.class);
  private final WorkflowExecutionService workflows = mock(WorkflowExecutionService.class);
  private final EventRepository events = mock(EventRepository.class);
  private final ExecutionGraphProjector graph = mock(ExecutionGraphProjector.class);
  private final GlassboxTraceStore traces = mock(GlassboxTraceStore.class);
  private final AgentDefinitionCatalog definitions = mock(AgentDefinitionCatalog.class);
  private final OwnershipService ownership = mock(OwnershipService.class);
  private final SubagentLedgerStore ledger = mock(SubagentLedgerStore.class);

  private ExecutionNodeDetailProjector projector;

  @BeforeEach
  void setUp() {
    projector =
        new ExecutionNodeDetailProjector(
            runs, agents, plans, workflows, events, graph, ownership, traces, definitions, ledger);
  }

  @Test
  void foreignRunNeverTriggersALedgerQuery() {
    doThrow(new EmptyResultDataAccessException(1)).when(ownership).requireRun(RUN_ID);

    assertThrows(
        EmptyResultDataAccessException.class, () -> projector.detail(RUN_ID, NODE_ID.toString()));
    verify(ledger, never()).forNode(anyString(), anyString(), any());
  }

  @Test
  void ledgerRowsAreProjectedWithNullsKeptAsUnreported() {
    stubOneNodeAndAttempt();
    when(ledger.forNode(RUN_ID, NODE_ID.toString(), java.util.Set.of(AGENT_ID.toString())))
        .thenReturn(
            List.of(
                new SubagentLedgerStore.Entry(
                    "ledger-1",
                    RUN_ID,
                    NODE_ID.toString(),
                    "child-call-1",
                    "定位重试策略",
                    1,
                    3,
                    250,
                    null,
                    null,
                    null,
                    SubagentLedgerStore.BUDGET_EXCEEDED,
                    "2026-12-11T13:00:00Z")));

    var detail = projector.detail(RUN_ID, NODE_ID.toString());

    assertEquals(1, detail.subagentLedger().size());
    var row = detail.subagentLedger().getFirst();
    assertEquals("定位重试策略", row.purpose());
    assertEquals(SubagentLedgerStore.BUDGET_EXCEEDED, row.status());
    assertEquals(3, row.toolCalls());
    assertEquals(250, row.parentSavedTokensEst());
    assertNull(row.subagentInputTokens(), "未上报的 Token 不得补 0");
    assertNull(row.subagentOutputTokens());
    assertNull(row.subagentCostMicros(), "未上报的费用不得补 0");
    assertEquals(1, row.depth());
  }

  private void stubOneNodeAndAttempt() {
    var node = mock(PlanNode.class);
    when(node.id()).thenReturn(NODE_ID);
    when(node.label()).thenReturn("验证节点");
    when(node.systemCheck()).thenReturn(false);
    when(plans.find(RUN_ID)).thenReturn(List.of(node));
    var attempt =
        new WorkflowAttempt(
            UUID.randomUUID(), NODE_ID, 1, AGENT_ID, InvocationStatus.COMPLETED, null, null, null);
    when(workflows.workflowAttempts(RUN_ID)).thenReturn(List.of(attempt));
    when(agents.models(RUN_ID)).thenReturn(List.of());
    when(agents.tools(RUN_ID)).thenReturn(List.of());
    when(agents.agents(RUN_ID)).thenReturn(List.of());
    when(agents.agentAssemblies(RUN_ID)).thenReturn(List.of());
    when(traces.modelPayloadsByIds(anyString(), any())).thenReturn(Map.of());
  }
}
