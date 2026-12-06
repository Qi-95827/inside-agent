package dev.workbench.observability;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.persistence.repository.MonitoringDashboardRepository;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.HandoffRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.NodeRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.RunRow;
import dev.workbench.persistence.repository.MonitoringDashboardRepository.WorkflowHandoffRow;
import java.util.List;
import java.util.Locale;
import org.junit.jupiter.api.Test;

/**
 * 步骤 4 的交接判定必须区分：零记录、只有依赖边、已发送未接收、正常已接收。
 *
 * <p>同时验证「旧版交接 + 工作流交接」合并统计后仍能给出可定位的深链，不把画布依赖边数量当成已发生交接数。
 */
class RunDiagnosticsHandoffStepTest {
  private static RunDiagnostics diagnose(
      List<NodeRow> nodes,
      List<HandoffRow> legacy,
      List<WorkflowHandoffRow> workflow) {
    return diagnose(nodes, 0L, legacy, workflow);
  }

  private static RunDiagnostics diagnose(
      List<NodeRow> nodes,
      long dependencyEdges,
      List<HandoffRow> legacy,
      List<WorkflowHandoffRow> workflow) {
    var repository = mock(MonitoringDashboardRepository.class);
    when(repository.findRun("run-1"))
        .thenReturn(
            new RunRow(
                "run-1",
                "task-1",
                "构建页面",
                "COMPLETED",
                null,
                null,
                "2026-01-01T00:00:00Z",
                "2026-01-01T00:01:00Z",
                60_000,
                "mock",
                null));
    when(repository.nodes(List.of("run-1"))).thenReturn(nodes);
    when(repository.dependencyEdgeCount("run-1")).thenReturn(dependencyEdges);
    when(repository.modelCalls(List.of("run-1"))).thenReturn(List.of());
    when(repository.toolCalls(List.of("run-1"))).thenReturn(List.of());
    when(repository.gatewayTraces(List.of("run-1"))).thenReturn(List.of());
    when(repository.modelPayloads("run-1")).thenReturn(List.of());
    when(repository.handoffs("run-1")).thenReturn(legacy);
    when(repository.workflowHandoffs("run-1")).thenReturn(workflow);
    when(repository.recentEvents("run-1", 30)).thenReturn(List.of());
    when(repository.assemblies(List.of())).thenReturn(List.of());
    when(repository.gitActions(null)).thenReturn(List.of());
    when(repository.deliveredWorkspaceIds()).thenReturn(java.util.Set.of());
    return new RunDiagnosticsService(repository, new ObjectMapper())
        .diagnose("run-1", Locale.SIMPLIFIED_CHINESE);
  }

  private static NodeRow node(String id, String agentId) {
    return new NodeRow(id, "run-1", "节点-" + id, "WORKER", "COMPLETED", agentId, null, null, false, "AGENT");
  }

  private static RunDiagnostics.TroubleshootingStep step4(RunDiagnostics diagnostic) {
    return diagnostic.troubleshootingSteps().stream()
        .filter(step -> step.stepOrder() == 4)
        .findFirst()
        .orElseThrow();
  }

  @Test
  void multipleNodesWithDependenciesAndNoHandoffsRecommendCheck() {
    var step =
        step4(
            diagnose(
                List.of(node("a", "agent-a"), node("b", "agent-b")), 1L, List.of(), List.of()));

    assertEquals(RunDiagnostics.CHECK_RECOMMENDED, step.status());
    assertTrue(step.finding().contains("1 条依赖边"), step.finding());
    assertTrue(step.finding().contains("尚无任何交接记录"), step.finding());
  }

  @Test
  void multipleIndependentNodesWithoutDependenciesDoNotClaimDeclaredEdges() {
    var step =
        step4(
            diagnose(
                List.of(node("a", "agent-a"), node("b", "agent-b")), 0L, List.of(), List.of()));

    assertEquals(RunDiagnostics.LOOKS_OK, step.status());
    assertTrue(step.finding().contains("独立节点"), step.finding());
    assertTrue(step.finding().contains("未声明节点间依赖边"), step.finding());
    assertFalse(step.finding().contains("并声明了"), step.finding());
  }

  @Test
  void singleNodeWithoutHandoffsIsNotTreatedAsAnIssue() {
    var step = step4(diagnose(List.of(node("a", "agent-a")), List.of(), List.of()));

    assertEquals(RunDiagnostics.LOOKS_OK, step.status());
    assertTrue(step.finding().contains("没有任何交接记录"), step.finding());
  }

  @Test
  void sentButUnreceivedHandoffDeepLinksToReceiverNode() {
    var step =
        step4(
            diagnose(
                List.of(node("a", "agent-a"), node("b", "agent-b")),
                List.of(
                    new HandoffRow(
                        "h-1", "agent-b", "DELEGATION", "2026-01-01T00:00:10Z", null)),
                List.of()));

    assertEquals(RunDiagnostics.CHECK_RECOMMENDED, step.status());
    assertTrue(step.finding().contains("没有接收回执"), step.finding());
    assertTrue(step.targetRoute().contains("nodeId=b"), step.targetRoute());
    assertTrue(step.targetRoute().contains("glassbox=handoff"), step.targetRoute());
  }

  @Test
  void receivedLegacyAndWorkflowHandoffsAreCountedTogetherWithLocatableRoute() {
    var step =
        step4(
            diagnose(
                List.of(node("a", "agent-a"), node("b", "agent-b")),
                List.of(
                    new HandoffRow(
                        "h-1",
                        "agent-b",
                        "DELEGATION",
                        "2026-01-01T00:00:10Z",
                        "2026-01-01T00:00:20Z")),
                List.of(
                    new WorkflowHandoffRow(
                        "send-1",
                        "a",
                        "agent-a",
                        "a",
                        "recv-1",
                        "b",
                        "agent-b",
                        "2026-01-01T00:00:30Z"))));

    assertEquals(RunDiagnostics.LOOKS_OK, step.status());
    assertTrue(step.finding().contains("1 条旧版角色交接"), step.finding());
    assertTrue(step.finding().contains("1 条工作流依赖交接"), step.finding());
    assertTrue(step.targetRoute().contains("nodeId=b"), step.targetRoute());
  }
}
