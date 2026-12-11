package dev.workbench.delivery;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.delivery.ExecutionViewService.AttemptView;
import dev.workbench.delivery.ExecutionViewService.ToolCallView;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * 节点详情里的「已按需翻书」只能来自真实调用记录与入参。
 *
 * <p>空清单表示本节点没翻过书；入参缺失（历史载荷已清理）时无法解析标识，同样不得补造一次翻阅。
 */
class NodeJitSkillProjectionTest {
  private static ToolCallView manualCall(String id, String name, String skillId) {
    var trace =
        new ToolCallTrace(
            skillId == null ? null : "{\"skillId\":\"" + skillId + "\"}", List.of(), "ok", false);
    return new ToolCallView(
        id, name, 1, "COMPLETED", 12L, "t0", "t1", "ok", null, "sha", trace);
  }

  private static AttemptView attempt(int number, ToolCallView... tools) {
    return new AttemptView(
        "attempt-" + number,
        number,
        "agent-1",
        "COMPLETED",
        "start",
        "end",
        null,
        List.of(),
        List.of(tools),
        "result",
        null);
  }

  @Test
  void openedSkillIdsComeFromRealManualCallsInFirstOpenOrder() {
    var attempts =
        List.of(
            attempt(1, manualCall("call-1", "read_skill_manual", "ANALYZE_EVIDENCE")),
            attempt(
                2,
                manualCall("call-2", "SKILL_MANUAL_READ", "priv-manual-1"),
                // 重复翻开同一本只记一次。
                manualCall("call-3", "read_skill_manual", "ANALYZE_EVIDENCE")));

    assertEquals(
        List.of("ANALYZE_EVIDENCE", "priv-manual-1"),
        ExecutionNodeDetailProjector.openedSkillIds(attempts));
  }

  @Test
  void otherToolsNeverCountEvenIfTheirArgsMentionSkillId() {
    var attempts =
        List.of(
            attempt(
                1,
                new ToolCallView(
                    "call-1",
                    "WORKSPACE_READ",
                    1,
                    "COMPLETED",
                    5L,
                    "t0",
                    "t1",
                    "ok",
                    null,
                    null,
                    new ToolCallTrace("{\"skillId\":\"ANALYZE_EVIDENCE\"}", List.of(), "ok", false))));

    assertTrue(ExecutionNodeDetailProjector.openedSkillIds(attempts).isEmpty());
  }

  @Test
  void missingTraceOrArgsIsReportedAsNothingInsteadOfAFabricatedOpen() {
    var attempts =
        List.of(
            attempt(1, new ToolCallView("call-1", "read_skill_manual", 1, "COMPLETED", 5L, "t0", "t1", "ok", null, null)),
            attempt(2, manualCall("call-2", "read_skill_manual", null)));

    assertTrue(ExecutionNodeDetailProjector.openedSkillIds(attempts).isEmpty());
    assertTrue(ExecutionNodeDetailProjector.openedSkillIds(null).isEmpty());
  }

  @Test
  void failedRejectedOrErroredManualCallsNeverCountAsOpened() {
    var trace =
        new ToolCallTrace("{\"skillId\":\"ANALYZE_EVIDENCE\"}", List.of(), "denied", false);
    var failed =
        new ToolCallView(
            "call-failed", "read_skill_manual", 1, "FAILED", 5L, "t0", "t1", null, "工具调用失败", "sha", trace);
    var rejected =
        new ToolCallView(
            "call-rejected", "read_skill_manual", 1, "COMPLETED", 5L, "t0", "t1", "denied", "未授权", "sha", trace);
    var interrupted =
        new ToolCallView(
            "call-interrupted", "read_skill_manual", 1, "INTERRUPTED", 5L, "t0", "t1", null, null, "sha", trace);

    var attempts = List.of(attempt(1, failed, rejected, interrupted));

    assertTrue(
        ExecutionNodeDetailProjector.openedSkillIds(attempts).isEmpty(),
        "只有 COMPLETED 且无失败摘要的真实调用才算翻开过手册");
  }
}
