package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.check.SystemCheckRef;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.PlanNodeKind;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanNodeStatus;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.persistence.repository.RunForkRepository;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.store.RunIterationRecordService;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/**
 * 分叉资格的结构化结论。
 *
 * <p>只读资格必须与 {@code fork()} 的结构性拒绝同口径：非终态、无工作区、无授权文件、空计划、系统检查 节点、缺规格、缺定义引用与跨计划依赖各有独立原因码，并给出可定位节点/边；历史缺规格运行绝不回填或猜测。
 */
class RunForkEligibilityTest {
  private final PlanningRunReader records = mock(PlanningRunReader.class);
  private final PlanService plans = mock(PlanService.class);
  private final WorkspaceAuthorizationService authorization =
      mock(WorkspaceAuthorizationService.class);
  private final CandidateRunPersister creations = mock(CandidateRunPersister.class);
  private final CandidateRunDispatcher runs = mock(CandidateRunDispatcher.class);
  private final ModelConnectionService connections = mock(ModelConnectionService.class);
  private final RunEvidenceRecordService evidence = mock(RunEvidenceRecordService.class);
  private final RunForkRepository forks = mock(RunForkRepository.class);
  private final CostLimitPort costs = mock(CostLimitPort.class);
  private final RunIterationRecordService iterations = mock(RunIterationRecordService.class);

  private RunForkService service;
  private final UUID sourceId = UUID.randomUUID();
  private final UUID taskId = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    service =
        new RunForkService(
            records,
            plans,
            authorization,
            creations,
            runs,
            connections,
            evidence,
            forks,
            costs,
            iterations);
    when(iterations.note(anyString())).thenReturn(Optional.empty());
    when(records.taskDefinition(taskId.toString())).thenReturn(task("ws-1", List.of("sort.js")));
    when(records.runSnapshot(sourceId.toString())).thenReturn(snapshot(RunStatus.COMPLETED));
    when(plans.find(sourceId.toString())).thenReturn(List.of());
    when(plans.specsByNode(sourceId.toString())).thenReturn(Map.of());
    when(forks.findByParentRunIdOrderByCreatedAt(sourceId.toString())).thenReturn(List.of());
    when(authorization.prepare(anyString(), any(), any(), any()))
        .thenReturn(
            new WorkspaceAuthorizationService.Prepared(
                List.of("sort.js"), List.of(), List.of(), List.of("sort.js")));
  }

  @Test
  void reportsNotTerminalBeforeTouchingThePlan() {
    when(records.runSnapshot(sourceId.toString())).thenReturn(snapshot(RunStatus.RUNNING));

    var eligibility = service.eligibility(sourceId.toString());

    assertFalse(eligibility.eligible());
    assertEquals(RunForkService.REASON_NOT_TERMINAL, eligibility.reasonCode());
    assertTrue(eligibility.reason().contains("只有已结束的运行才能分叉"));
    assertTrue(eligibility.nodes().isEmpty());
    assertTrue(eligibility.edges().isEmpty());
  }

  @Test
  void reportsMissingWorkspaceSeparatelyFromMissingFileScope() {
    when(records.taskDefinition(taskId.toString())).thenReturn(task(null, List.of("sort.js")));

    var noWorkspace = service.eligibility(sourceId.toString());

    assertFalse(noWorkspace.eligible());
    assertEquals(RunForkService.REASON_NO_WORKSPACE, noWorkspace.reasonCode());
    assertTrue(noWorkspace.reason().contains("没有工作区"));

    when(records.taskDefinition(taskId.toString())).thenReturn(task("ws-1", List.of()));

    var noFileScope = service.eligibility(sourceId.toString());

    assertFalse(noFileScope.eligible());
    assertEquals(RunForkService.REASON_NO_FILE_SCOPE, noFileScope.reasonCode());
    assertTrue(noFileScope.reason().contains("没有授权文件范围"));
  }

  @Test
  void reportsEveryNodeThatLacksTheRebuildableSpec() {
    var node = agentNode("edit", "workspace-edit", List.of());
    when(plans.find(sourceId.toString())).thenReturn(List.of(node));

    var eligibility = service.eligibility(sourceId.toString());

    assertFalse(eligibility.eligible());
    assertEquals(RunForkService.REASON_NODE_SPEC_MISSING, eligibility.reasonCode());
    assertEquals(1, eligibility.nodes().size());
    assertEquals("edit", eligibility.nodes().getFirst().nodeKey());
    assertEquals(node.id().toString(), eligibility.nodes().getFirst().nodeId());
    assertTrue(eligibility.nodes().getFirst().message().contains("缺少规格"));
    assertTrue(eligibility.reason().contains("edit"));
  }

  @Test
  void reportsSystemCheckNodesSeparatelyBecauseForkOnlyCopiesAgentNodes() {
    var check =
        new PlanNode(
            UUID.randomUUID(),
            sourceId,
            0,
            null,
            null,
            PlanNodeStatus.PENDING,
            null,
            null,
            null,
            null,
            List.of(),
            null,
            null,
            UUID.randomUUID(),
            "evidence-check",
            "核对读取证据",
            "verification",
            false,
            false,
            null,
            PlanNodeKind.SYSTEM_CHECK,
            new SystemCheckRef("authorized-read-evidence", 1));
    when(plans.find(sourceId.toString())).thenReturn(List.of(check));

    var eligibility = service.eligibility(sourceId.toString());

    assertFalse(eligibility.eligible());
    assertEquals(RunForkService.REASON_SYSTEM_CHECK_UNSUPPORTED, eligibility.reasonCode());
    assertEquals("evidence-check", eligibility.nodes().getFirst().nodeKey());
  }

  @Test
  void reportsLegacyAgentNodeWithoutDefinitionReference() {
    var legacy =
        new PlanNode(
            UUID.randomUUID(),
            sourceId,
            0,
            AgentRole.ANALYST,
            null,
            PlanNodeStatus.PENDING,
            null,
            null,
            null,
            null,
            List.of(),
            null,
            null,
            null,
            null,
            "历史分析",
            "analysis",
            false,
            false,
            null,
            PlanNodeKind.AGENT,
            null);
    when(plans.find(sourceId.toString())).thenReturn(List.of(legacy));
    when(plans.specsByNode(sourceId.toString()))
        .thenReturn(Map.of(legacy.id(), spec(legacy.id(), "analyze")));

    var eligibility = service.eligibility(sourceId.toString());

    assertFalse(eligibility.eligible());
    assertEquals(RunForkService.REASON_DEFINITION_REFERENCE_MISSING, eligibility.reasonCode());
    assertTrue(eligibility.nodes().getFirst().message().contains("缺少定义引用"));
  }

  @Test
  void reportsDependenciesOutsideTheSamePlanAsLocatableEdges() {
    UUID dangling = UUID.randomUUID();
    var node = agentNode("edit", "workspace-edit", List.of(dangling));
    when(plans.find(sourceId.toString())).thenReturn(List.of(node));
    when(plans.specsByNode(sourceId.toString()))
        .thenReturn(Map.of(node.id(), spec(node.id(), "edit")));

    var eligibility = service.eligibility(sourceId.toString());

    assertFalse(eligibility.eligible());
    assertEquals(RunForkService.REASON_DEPENDENCY_OUT_OF_PLAN, eligibility.reasonCode());
    assertEquals(1, eligibility.edges().size());
    assertEquals(dangling.toString(), eligibility.edges().getFirst().fromNodeId());
    assertEquals(node.id().toString(), eligibility.edges().getFirst().toNodeId());
  }

  @Test
  void reportsEligibleForAStandardTemplateRunWithFrozenSpecs() {
    var node = agentNode("edit", "workspace-edit", List.of());
    when(plans.find(sourceId.toString())).thenReturn(List.of(node));
    when(plans.specsByNode(sourceId.toString()))
        .thenReturn(Map.of(node.id(), spec(node.id(), "edit")));

    var eligibility = service.eligibility(sourceId.toString());

    assertTrue(eligibility.eligible());
    assertEquals(RunForkService.REASON_OK, eligibility.reasonCode());
    assertTrue(eligibility.reason().isEmpty());
    assertTrue(eligibility.nodes().isEmpty());
    assertTrue(eligibility.edges().isEmpty());
  }

  @Test
  void legacyRunWithoutNodeSpecsIsHonestlyDisabledAndForkStillRejects() {
    var node = agentNode("edit", "workspace-edit", List.of());
    when(plans.find(sourceId.toString())).thenReturn(List.of(node));

    var eligibility = service.eligibility(sourceId.toString());
    assertEquals(RunForkService.REASON_NODE_SPEC_MISSING, eligibility.reasonCode());
    assertFalse(eligibility.eligible());

    var error =
        assertThrows(
            IllegalStateException.class,
            () ->
                service.fork(
                    sourceId.toString(),
                    new RunForkService.Request(null, null, null, null, null)));
    assertTrue(error.getMessage().contains("缺少规格"));
    verify(creations, never())
        .persistFromCandidate(any(), any(), any(), anyString(), any(), any(), any());
  }

  @Test
  void forkListCarriesTheSameEligibilityInsteadOfOnlyTheBranchRows() {
    var node = agentNode("edit", "workspace-edit", List.of());
    when(plans.find(sourceId.toString())).thenReturn(List.of(node));

    var list = service.forks(sourceId.toString());

    assertEquals(sourceId.toString(), list.runId());
    assertTrue(list.forks().isEmpty());
    assertNotNull(list.eligibility());
    assertEquals(RunForkService.REASON_NODE_SPEC_MISSING, list.eligibility().reasonCode());
  }

  private PlanNode agentNode(String key, String definitionId, List<UUID> dependencies) {
    return new PlanNode(
        UUID.randomUUID(),
        sourceId,
        0,
        AgentRole.CODER,
        null,
        PlanNodeStatus.PENDING,
        null,
        null,
        null,
        null,
        dependencies,
        new AgentDefinitionRef(definitionId, 1),
        "c".repeat(64),
        UUID.randomUUID(),
        key,
        "按授权修改",
        "implementation",
        true,
        true,
        null,
        PlanNodeKind.AGENT,
        null);
  }

  private static PlanNodeSpec spec(UUID nodeId, String key) {
    return new PlanNodeSpec(
        nodeId,
        "d".repeat(64),
        key,
        List.of("sort.js"),
        List.of("sort.js"),
        List.of(),
        List.of(),
        "e".repeat(64));
  }

  private RunSnapshot snapshot(RunStatus status) {
    return new RunSnapshot(
        sourceId, taskId, null, status, 0, 0, 12, 12, 6, null, 3, 240, 0L, 10, 10);
  }

  private TaskDefinition task(String workspaceId, List<String> fileScopes) {
    return new TaskDefinition(
        taskId,
        "把排序网页做出来",
        Scenario.NORMAL,
        ModelMode.MOCK,
        workspaceId,
        fileScopes.isEmpty() ? null : fileScopes.getFirst(),
        true,
        null,
        false,
        List.of("不要引入新依赖"),
        List.of("页面能排序"),
        TaskEntryKind.CODE,
        fileScopes,
        Map.of(),
        Map.of(),
        null,
        "zh-CN");
  }
}
