package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.domain.ToolKind;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.workflow.check.SystemCheckStatus;
import dev.workbench.framework.workflow.plan.PlanNodeKind;
import dev.workbench.framework.workflow.plan.WorkflowHandoff.ToolEvidence;
import dev.workbench.task.WorkflowExecutionService.WorkflowInput;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * B 批来源增强的纯映射测试：带 toolEvidence 的依赖不再导致整组来源丢失；RESULT / EVIDENCE /
 * TOOL_EVIDENCE 各自携带类型化身份，但不修改模型可见文本，也不把引用说成下游执行。
 */
class WorkflowDependencyOriginMappingTest {
  private static final String RECV = "00000000-0000-0000-0000-000000000101";
  private static final UUID NODE = UUID.fromString("00000000-0000-0000-0000-000000000201");
  private static final UUID DEP_NODE = UUID.fromString("00000000-0000-0000-0000-000000000202");
  private static final UUID DEP_ATTEMPT = UUID.fromString("00000000-0000-0000-0000-000000000203");
  private static final UUID DEP_AGENT = UUID.fromString("00000000-0000-0000-0000-000000000204");
  private static final UUID SOURCE_RUN = UUID.fromString("00000000-0000-0000-0000-000000000205");
  private static final UUID TOOL_ONE = UUID.fromString("00000000-0000-0000-0000-000000000301");
  private static final UUID TOOL_TWO = UUID.fromString("00000000-0000-0000-0000-000000000302");

  private static WorkflowInput agentInput(
      UUID dependencyNode,
      UUID attempt,
      UUID agent,
      String result,
      String evidence,
      List<ToolEvidence> toolEvidence) {
    return new WorkflowInput(
        PlanNodeKind.AGENT,
        "node-key",
        NODE,
        dependencyNode,
        SOURCE_RUN,
        "上游节点",
        attempt,
        agent,
        null,
        null,
        result,
        evidence,
        toolEvidence);
  }

  @Test
  void dependencyWithToolEvidenceKeepsResultAndEmitsTypedToolReferenceOrigins() {
    var dependency =
        agentInput(
            DEP_NODE,
            DEP_ATTEMPT,
            DEP_AGENT,
            "上游整理后的结果",
            "上游给出的证据摘要",
            List.of(
                new ToolEvidence(TOOL_ONE, ToolKind.WORKSPACE_READ, 1),
                new ToolEvidence(TOOL_TWO, ToolKind.WORKSPACE_WRITE, 2, "v2")));
    var origins = WorkflowScheduler.originsForDependencies(RECV, List.of(dependency));
    assertEquals(4, origins.size(), "RESULT + EVIDENCE + 两条 TOOL_EVIDENCE 各自的来源行");
    var result = origins.get(0);
    assertEquals("RESULT", result.fieldKind());
    assertEquals("WORKFLOW_ATTEMPT", result.sourceKind());
    assertEquals(DEP_ATTEMPT.toString(), result.sourceExecutionId());
    assertEquals(DEP_NODE.toString(), result.dependencyNodeId());
    assertEquals(DEP_NODE.toString(), result.sourceNodeId());
    assertEquals(RECV, result.receiverAttemptId());
    assertEquals(0, result.inputOrdinal());
    assertEquals("DERIVED_FROM", result.relationKind());
    assertEquals(1, result.schemaVersion());
    var evidence = origins.get(1);
    assertEquals("EVIDENCE", evidence.fieldKind());
    assertEquals("WORKFLOW_ATTEMPT", evidence.sourceKind());
    assertEquals(DEP_ATTEMPT.toString(), evidence.sourceExecutionId());
    assertEquals(0, evidence.inputOrdinal());
    for (int i = 0; i < 2; i++) {
      var reference = origins.get(2 + i);
      assertEquals("TOOL_EVIDENCE", reference.fieldKind());
      assertEquals("TOOL_CALL", reference.sourceKind());
      assertEquals(DEP_NODE.toString(), reference.sourceNodeId());
      assertEquals(DEP_NODE.toString(), reference.dependencyNodeId());
      assertEquals(0, reference.inputOrdinal());
      assertEquals("DERIVED_FROM", reference.relationKind());
      assertEquals(1, reference.schemaVersion());
      assertEquals(i == 0 ? TOOL_ONE.toString() : TOOL_TWO.toString(), reference.sourceExecutionId());
    }
  }

  @Test
  void withoutToolEvidenceTheMappingStillEmitsResultAndEvidenceOnly() {
    var dependency =
        agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "只读结论", null, List.of());
    var origins = WorkflowScheduler.originsForDependencies(RECV, List.of(dependency));
    assertEquals(1, origins.size());
    assertEquals("RESULT", origins.getFirst().fieldKind());
    assertEquals(DEP_ATTEMPT.toString(), origins.getFirst().sourceExecutionId());
  }

  @Test
  void multipleParentsKeepTheirOwnOrdinalAndSystemCheckUsesCheckIdentity() {
    var agent = agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "父结果", "", List.of());
    var checkId = UUID.fromString("00000000-0000-0000-0000-000000000401");
    var check =
        new WorkflowInput(
            PlanNodeKind.SYSTEM_CHECK,
            "check-key",
            NODE,
            UUID.fromString("00000000-0000-0000-0000-000000000402"),
            SOURCE_RUN,
            "系统检查",
            null,
            null,
            checkId,
            SystemCheckStatus.PASSED,
            "检查已通过",
            "覆盖 2 项条件",
            List.of());
    var origins = WorkflowScheduler.originsForDependencies(RECV, List.of(agent, check));
    assertEquals(3, origins.size(), "父结果 1 条 + 系统检查 RESULT/EVIDENCE 各 1 条");
    assertEquals(List.of(0, 1, 1), origins.stream().map(AgentInput.Origin::inputOrdinal).toList());
    var checkResult = origins.get(1);
    assertEquals("SYSTEM_CHECK", checkResult.sourceKind());
    assertEquals(checkId.toString(), checkResult.sourceExecutionId());
    assertEquals("RESULT", checkResult.fieldKind());
    assertEquals("EVIDENCE", origins.get(2).fieldKind());
    assertEquals("SYSTEM_CHECK", origins.get(2).sourceKind());
    assertEquals(1, origins.get(2).inputOrdinal());
  }

  @Test
  void malformedOrOversizedDependencySetsAreOmittedAsAWhole() {
    var good = agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "有效结果", "", List.of());
    var blankResult = agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "   ", "有证据", List.of());
    assertTrue(WorkflowScheduler.originsForDependencies(RECV, List.of(good, blankResult)).isEmpty());
    assertTrue(WorkflowScheduler.originsForDependencies(null, List.of(good)).isEmpty());
    assertTrue(WorkflowScheduler.originsForDependencies(" ", List.of(good)).isEmpty());
    assertTrue(WorkflowScheduler.originsForDependencies(RECV, List.of()).isEmpty());

    var invalidToolEvidence =
        agentInput(
            DEP_NODE,
            DEP_ATTEMPT,
            DEP_AGENT,
            "有效结果",
            "",
            List.of(new ToolEvidence(null, ToolKind.WORKSPACE_READ, 1)));
    assertTrue(
        WorkflowScheduler.originsForDependencies(RECV, List.of(good, invalidToolEvidence)).isEmpty(),
        "任一工具引用非法时整组省略，不保存一半来源");

    // 单依赖 64 条 TOOL_EVIDENCE + RESULT = 65 条，超过每块 64 配额，整组省略。
    var many = new ArrayList<ToolEvidence>();
    for (int i = 0; i < 64; i++) many.add(new ToolEvidence(new UUID(0, i + 1), ToolKind.WORKSPACE_READ, 1));
    var tooMany = agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "结果", "", many);
    assertTrue(WorkflowScheduler.originsForDependencies(RECV, List.of(tooMany)).isEmpty());
    var exact = new ArrayList<ToolEvidence>(many.subList(0, 63));
    var withinQuota = WorkflowScheduler.originsForDependencies(RECV, List.of(agentInput(DEP_NODE, DEP_ATTEMPT, DEP_AGENT, "结果", "", exact)));
    assertEquals(64, withinQuota.size());
    assertFalse(withinQuota.stream().anyMatch(o -> o.inputOrdinal() != 0), "同一次多父必须保留各自 ordinal");
  }
}
