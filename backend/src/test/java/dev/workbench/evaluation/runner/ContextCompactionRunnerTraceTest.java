package dev.workbench.evaluation.runner;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;

import dev.workbench.control.MultiTierContextCompactor;
import dev.workbench.evaluation.EvalCompactionEvidence;
import dev.workbench.framework.evaluation.EvalAnswerModel;
import dev.workbench.framework.evaluation.EvalCategory;
import dev.workbench.framework.evaluation.EvalExperimentConfig;
import dev.workbench.framework.evaluation.EvalSample;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 压缩评测 Runner 必须逐题冻结 {@code trace.compaction} 四元证据（requested / applicable / effective /
 * triggered），而不是像旧实现那样无论 {@code enableCompaction} 真假都硬编码 {@code compactionApplied=true}。
 *
 * <p>回归：硬编码 true 会让压缩 A/B 对照把「压缩关闭」的基准侧也当成已应用，无法逐题归因压缩效果。
 */
class ContextCompactionRunnerTraceTest {
  private final ContextCompactionRunner runner =
      new ContextCompactionRunner(
          new MultiTierContextCompactor(), mock(EvalAnswerModel.class));

  @Test
  void miniCaseFreezesFourElementEvidenceAndTriggeredFollowsTheSwitch() {
    var enabled = runner.run(caseSample(), config(true), "LOCAL");
    var enabledEvidence = evidence(enabled.trace());
    assertEquals(Boolean.TRUE, enabledEvidence.requested(), enabled.trace().toString());
    assertEquals(Boolean.TRUE, enabledEvidence.applicable(), enabled.trace().toString());
    assertEquals(Boolean.TRUE, enabledEvidence.effective(), enabled.trace().toString());
    assertEquals(
        Boolean.TRUE, enabledEvidence.triggered(), "开启压缩必须真实触发压缩动作：" + enabled.trace());
    assertNotEquals(
        "L0_OBSERVE_ONLY",
        String.valueOf(enabled.trace().get("compactionTier")),
        "triggered=true 必须对应非 L0 的压缩等级：" + enabled.trace());
    assertEquals(Boolean.TRUE, enabled.trace().get("compactionApplied"));
    assertEquals(Boolean.TRUE, enabled.trace().get("compactionEnabled"));

    var disabled = runner.run(caseSample(), config(false), "LOCAL");
    var disabledEvidence = evidence(disabled.trace());
    assertEquals(Boolean.FALSE, disabledEvidence.requested(), disabled.trace().toString());
    assertEquals(Boolean.TRUE, disabledEvidence.applicable(), "压缩类别必须显式适用：" + disabled.trace());
    assertEquals(Boolean.FALSE, disabledEvidence.effective(), disabled.trace().toString());
    assertEquals(Boolean.FALSE, disabledEvidence.triggered(), "关闭开关不得声称触发过压缩：" + disabled.trace());
    assertEquals(
        Boolean.FALSE,
        disabled.trace().get("compactionApplied"),
        "关闭压缩时 compactionApplied 必须是 false，不能沿用旧的硬编码 true：" + disabled.trace());
    assertEquals(Boolean.FALSE, disabled.trace().get("compactionEnabled"));

    assertEquals(
        Boolean.FALSE,
        enabledEvidence.triggered() && disabledEvidence.triggered(),
        "真假开关下 triggered 必须不同");
  }

  /**
   * 反例：问题正文本身就超过供应商预留窗口，压缩后仍触发 {@code CONTEXT_LIMIT} 提前返回。
   * 提前返回之前必须先写入四元证据，否则失败题会因缺少生效证据被判成「证据不足」。
   */
  @Test
  void agentCaseKeepsFourElementEvidenceEvenWhenContextLimitAbortsEarly() {
    var execution = runner.run(oversizedAgentSample(), config(false), "LOCAL");

    assertEquals(
        "CONTEXT_LIMIT",
        execution.metrics().get("errorCode"),
        "夹具必须真实触发 CONTEXT_LIMIT 提前返回：" + execution.metrics());
    var evidence = evidence(execution.trace());
    assertEquals(Boolean.FALSE, evidence.requested(), execution.trace().toString());
    assertEquals(Boolean.TRUE, evidence.applicable(), execution.trace().toString());
    assertEquals(Boolean.FALSE, evidence.effective(), execution.trace().toString());
    assertEquals(Boolean.FALSE, evidence.triggered(), execution.trace().toString());
    assertEquals(Boolean.FALSE, execution.trace().get("compactionApplied"));
    assertTrue(
        execution.trace().containsKey("compactionTier"), "既有口径不得因新增字段而丢失");
  }

  private static EvalCompactionEvidence evidence(Map<String, Object> trace) {
    var evidence = EvalCompactionEvidence.fromTraceValue(trace.get(EvalCompactionEvidence.TRACE_KEY));
    assertNotNull(evidence, "每题 trace 必须冻结 compression 四元证据：" + trace);
    return evidence;
  }

  private static EvalSample caseSample() {
    return new EvalSample(
        "compaction-mini-1",
        EvalCategory.CONTEXT_COMPACTION,
        "mini",
        "长上下文埋针",
        "Needle in a long context",
        "请在长上下文中找回全部关键约束。",
        Map.of(
            // 0.95 目标水位让压缩请求越过 L2 水位，夹具才能真实发生压缩动作而不是只做 L0 观测。
            "targetUtilization", 0.95,
            "haystackRounds", 6,
            "toolBlobChars", 1_200,
            "needles", List.of("针-甲", "针-乙"),
            "needlePlacement", "checkpoint"),
        List.of(),
        List.of());
  }

  private static EvalSample oversizedAgentSample() {
    String hugeQuestion = "请依据文档回答最终选择题，并复述全部约束。".repeat(6_000);
    return new EvalSample(
        "compaction-agent-1",
        EvalCategory.CONTEXT_COMPACTION,
        "agent",
        "超窗问题",
        "Oversized question",
        hugeQuestion,
        Map.of(
            "hubPackMode", "agent_eval_v2",
            "documentContext", "文档正文",
            "choices", List.of("选项一", "选项二"),
            "referenceAnswer", "A",
            "targetUtilization", 0.68),
        List.of(),
        List.of());
  }

  private static EvalExperimentConfig config(boolean enableCompaction) {
    return new EvalExperimentConfig(
        "mock", null, enableCompaction, false, false, false, 1, 5, null, null);
  }
}
