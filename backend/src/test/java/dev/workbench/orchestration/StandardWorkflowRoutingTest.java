package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

/** 标准工作流的授权分岔：Bug 任务只读时不得被硬送进需要写入权限的修复图。 */
class StandardWorkflowRoutingTest {
  @Test
  void boundBugIsReadOnlyAnalysisWithoutWriteAuthorizationAndFixOnlyWithIt() {
    assertEquals(
        StandardWorkflowRouting.BUG_ANALYSIS,
        StandardWorkflowRouting.templateFor("MOCK-PY-001", "workspace-1", false));
    assertEquals(
        StandardWorkflowRouting.BUG_FIX,
        StandardWorkflowRouting.templateFor("MOCK-PY-001", "workspace-1", true));
  }

  @Test
  void nonBugRoutesUnchangedAndBlankBugIsNotTreatedAsBound() {
    assertEquals(
        StandardWorkflowRouting.WORKSPACE_ANALYSIS,
        StandardWorkflowRouting.templateFor(null, "workspace-1", false));
    assertEquals(
        StandardWorkflowRouting.WORKSPACE_CHANGE,
        StandardWorkflowRouting.templateFor(" ", "workspace-1", true));
    assertEquals(
        StandardWorkflowRouting.GENERAL_ANALYSIS_REVIEW,
        StandardWorkflowRouting.templateFor(null, null, false));
  }
}
