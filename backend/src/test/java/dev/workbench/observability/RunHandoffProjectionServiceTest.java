package dev.workbench.observability;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import dev.workbench.persistence.repository.MonitoringDashboardRepository;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.HandoffRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.NodeRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.WorkflowHandoffRow;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 统一交接投影：两种来源各自保留身份，只有在能证明是同一条时才去重。
 *
 * <p>当前旧版 {@code handoffs.id} 与工作流 {@code (receiver_attempt_id, dependency_node_id)}
 * 之间没有显式映射，因此测试明确断言「两条都保留」，防止将来用节点名猜测合并。
 */
class RunHandoffProjectionServiceTest {
  private static final String RUN = "run-1";

  private static NodeRow node(String id, String agentId) {
    return new NodeRow(id, RUN, "节点-" + id, "WORKER", "COMPLETED", agentId, null, null, false, "AGENT");
  }

  @Test
  void onlyWorkflowHandoffsAreProjectedAsReceivedWithNodeIdentity() {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.handoffs(RUN)).thenReturn(List.of());
    when(repository.workflowHandoffs(RUN))
        .thenReturn(
            List.of(
                new WorkflowHandoffRow(
                    "send-1", "node-up", "agent-up", "node-up", "recv-1", "node-down", "agent-down",
                    "2026-12-01T10:00:00Z")));
    var service = new RunHandoffProjectionService(repository);

    var facts = service.project(RUN, List.of(node("node-up", "agent-up"), node("node-down", "agent-down")));

    assertEquals(1, facts.size());
    var fact = facts.getFirst();
    assertEquals(RunHandoffProjectionService.WORKFLOW, fact.source());
    assertEquals(RunHandoffProjectionService.RECEIVED, fact.status());
    assertEquals("node-up", fact.fromNodeId());
    assertEquals("node-down", fact.toNodeId());
    assertEquals("send-1", fact.senderAttemptId());
    assertEquals("recv-1", fact.receiverAttemptId());
    assertNull(fact.sentAt(), "工作流记录只有接收时间，没有发送时间时保持未知");
  }

  @Test
  void onlyLegacyHandoffWithoutReceiptIsSentAndKeepsAgentNode() {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.handoffs(RUN))
        .thenReturn(List.of(new HandoffRow("h-1", "agent-down", "DELEGATION", "2026-12-01T09:00:00Z", null)));
    when(repository.workflowHandoffs(RUN)).thenReturn(List.of());
    var service = new RunHandoffProjectionService(repository);

    var facts = service.project(RUN, List.of(node("node-down", "agent-down")));

    var fact = facts.getFirst();
    assertEquals(RunHandoffProjectionService.LEGACY, fact.source());
    assertEquals(RunHandoffProjectionService.SENT, fact.status());
    assertNull(fact.fromNodeId(), "委派的发送方是协调者，没有节点身份");
    assertEquals("node-down", fact.toNodeId());
    assertEquals("agent-down", fact.receiverAgentId());
  }

  @Test
  void bothSourcesAreRetainedWithoutGuessingDeduplication() {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.handoffs(RUN))
        .thenReturn(List.of(new HandoffRow("h-1", "agent-down", "DELEGATION", "2026-12-01T09:00:00Z", "2026-12-01T09:01:00Z")));
    when(repository.workflowHandoffs(RUN))
        .thenReturn(
            List.of(
                new WorkflowHandoffRow(
                    "send-1", "node-up", "agent-up", "node-up", "recv-1", "node-down", "agent-down",
                    "2026-12-01T09:00:30Z")));
    var service = new RunHandoffProjectionService(repository);

    var facts = service.project(RUN, List.of(node("node-up", "agent-up"), node("node-down", "agent-down")));

    assertEquals(2, facts.size());
    assertEquals(
        List.of(RunHandoffProjectionService.LEGACY, RunHandoffProjectionService.WORKFLOW),
        facts.stream().map(RunHandoffProjectionService.UnifiedHandoff::source).toList());
  }

  @Test
  void edgesWithoutHandoffRecordsYieldNoFacts() {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.handoffs(RUN)).thenReturn(List.of());
    when(repository.workflowHandoffs(RUN)).thenReturn(List.of());
    var service = new RunHandoffProjectionService(repository);

    assertTrue(service.project(RUN, List.of(node("a", "agent-a"), node("b", "agent-b"))).isEmpty());
    assertTrue(service.project(RUN, List.of()).isEmpty());
  }

  @Test
  void unknownAgentIdentityDoesNotInventNodeMapping() {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.handoffs(RUN))
        .thenReturn(List.of(new HandoffRow("h-2", "agent-missing", "AGENT_TRANSFER", "2026-12-01T09:00:00Z", "2026-12-01T09:02:00Z")));
    when(repository.workflowHandoffs(RUN)).thenReturn(List.of());
    var service = new RunHandoffProjectionService(repository);

    var fact = service.project(RUN, List.of(node("node-down", "agent-down"))).getFirst();

    assertEquals(RunHandoffProjectionService.RECEIVED, fact.status());
    assertNull(fact.fromNodeId());
    assertNull(fact.toNodeId());
    assertEquals("agent-missing", fact.senderAgentId());
  }
}
