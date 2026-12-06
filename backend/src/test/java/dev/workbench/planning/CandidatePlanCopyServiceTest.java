package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.workbench.domain.AgentRole;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.PlanNodeKind;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanNodeStatus;
import dev.workbench.framework.workflow.plan.WorkflowPlan;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * 同任务迭代的计划来源选择。
 *
 * <p>候选计划按键复制并重算验收条件；标准模板计划必须由 {@code PlanService#templateOf} 重建，才能保留模板标识、
 * 版本、范围与节点预算。模板节点现在同样有规格，因此不能只凭「规格齐全」判断可复制。
 */
class CandidatePlanCopyServiceTest {
  private final PlanService plans = mock(PlanService.class);
  private final CandidatePlanCopyService service = new CandidatePlanCopyService(plans);

  @Test
  void templatePlanStaysOnTemplateIterationPathEvenWithCompleteSpecs() {
    PlanNode node = node();
    when(plans.workflowPlan("run-1")).thenReturn(plan("workspace-change"));
    when(plans.find("run-1")).thenReturn(List.of(node));
    when(plans.specsByNode("run-1")).thenReturn(Map.of(node.id(), spec(node)));

    assertFalse(service.copyable("run-1"), "模板计划不能被候选复制路径吞掉");
  }

  @Test
  void candidatePlanWithCompleteSpecsRemainsCopyable() {
    PlanNode node = node();
    when(plans.workflowPlan("run-2")).thenReturn(plan("plan-candidate"));
    when(plans.find("run-2")).thenReturn(List.of(node));
    when(plans.specsByNode("run-2")).thenReturn(Map.of(node.id(), spec(node)));

    assertTrue(service.copyable("run-2"));
  }

  private static WorkflowPlan plan(String templateId) {
    return new WorkflowPlan(
        UUID.randomUUID(),
        1,
        templateId,
        1,
        false,
        null,
        "a".repeat(64),
        null,
        WorkflowTemplate.Scope.WORKSPACE_WRITE_AUTHORIZED,
        "b".repeat(64),
        2);
  }

  private static PlanNode node() {
    return new PlanNode(
        UUID.randomUUID(),
        UUID.randomUUID(),
        0,
        AgentRole.CODER,
        null,
        PlanNodeStatus.PENDING,
        null,
        null,
        null,
        null,
        List.of(),
        new AgentDefinitionRef("workspace-edit", 1),
        "c".repeat(64),
        UUID.randomUUID(),
        "edit",
        "按授权修改",
        "implementation",
        true,
        true,
        null,
        PlanNodeKind.AGENT,
        null);
  }

  private static PlanNodeSpec spec(PlanNode node) {
    return new PlanNodeSpec(
        node.id(),
        "d".repeat(64),
        "edit",
        List.of("sort.js"),
        List.of("sort.js"),
        List.of(),
        List.of(),
        "e".repeat(64));
  }
}
