package dev.workbench.planning;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;

/**
 * 计划生成三道防线的结构化结论（M4 · V11 必选 3）。
 *
 * <p>三道防线各自回答一个可反驳的问题：模型原文能不能解析成单个 JSON 对象、普通依赖有没有环、 并行写集有没有重叠。任一 {@link Status#FAIL} 都必须阻断
 * READY；结论只描述本次真实发生的事： 本地规则规划不经过模型文本记为 {@link Status#NOT_APPLICABLE}，进程重启后没有留存解析细节时记为 {@link
 * Status#NOT_RECORDED}，绝不把「不知道」补写成「通过」。
 *
 * <p>该记录只承载结论，不承载候选内容，也不参与候选摘要计算。
 */
public record PlanDefenseCheck(
    String code, Status status, String detail, int repairAttempts, List<String> evidence) {
  public static final String JSON_FENCE_STRIP = "JSON_FENCE_STRIP";
  public static final String DAG_ACYCLIC_CHECK = "DAG_ACYCLIC_CHECK";
  public static final String WRITESET_DISJOINT_CHECK = "WRITESET_DISJOINT_CHECK";

  /** 有界格式修复最多一次：任何情况下都不允许第三次模型调用。 */
  public static final int MAX_REPAIR_ATTEMPTS = 1;

  private static final int MAX_DETAIL = 600;
  private static final int MAX_EVIDENCE_ITEMS = 24;
  private static final int MAX_EVIDENCE_LENGTH = 300;

  /** 防线状态；只有 FAIL 阻断 READY，其余状态表示放行或本次没有适用事实。 */
  public enum Status {
    /** 本次真实检查通过（围栏剥离与有界修复的真实发生情况记在 evidence 里）。 */
    PASS,
    /** 检查不通过，必须阻断 READY。 */
    FAIL,
    /** 本次流程不经过该防线（例如本地规则规划没有模型文本）。 */
    NOT_APPLICABLE,
    /** 没有留存该防线的证据（进程重启或历史候选），不能当作通过。 */
    NOT_RECORDED
  }

  public PlanDefenseCheck {
    if (code == null || code.isBlank()) throw new IllegalArgumentException("防线标识不能为空。");
    Objects.requireNonNull(status, "防线状态不能为空。");
    detail = detail == null ? "" : boundDetail(detail.strip());
    if (repairAttempts < 0 || repairAttempts > MAX_REPAIR_ATTEMPTS)
      throw new IllegalArgumentException("有界修复次数必须在 0 至 " + MAX_REPAIR_ATTEMPTS + " 之间。");
    evidence = boundEvidence(evidence);
  }

  public static PlanDefenseCheck pass(String code, String detail, List<String> evidence) {
    return new PlanDefenseCheck(code, Status.PASS, detail, 0, evidence);
  }

  /** 通过，但确实发生过有界修复：次数如实记录，状态仍是 PASS（facts 不升级成另一种状态）。 */
  public static PlanDefenseCheck pass(
      String code, String detail, int repairAttempts, List<String> evidence) {
    return new PlanDefenseCheck(code, Status.PASS, detail, repairAttempts, evidence);
  }

  public static PlanDefenseCheck fail(
      String code, String detail, int repairAttempts, List<String> evidence) {
    return new PlanDefenseCheck(code, Status.FAIL, detail, repairAttempts, evidence);
  }

  public static PlanDefenseCheck notApplicable(String code, String detail) {
    return new PlanDefenseCheck(code, Status.NOT_APPLICABLE, detail, 0, List.of());
  }

  public static PlanDefenseCheck notRecorded(String code, String detail) {
    return new PlanDefenseCheck(code, Status.NOT_RECORDED, detail, 0, List.of());
  }

  /** 只有 FAIL 阻断 READY；未记录不是通过，但也不伪造一次失败。 */
  public boolean blocksReady() {
    return status == Status.FAIL;
  }

  private static String boundDetail(String value) {
    if (value.length() <= MAX_DETAIL) return value;
    return value.substring(0, MAX_DETAIL - 1) + "…";
  }

  private static List<String> boundEvidence(List<String> values) {
    if (values == null || values.isEmpty()) return List.of();
    var bounded = new ArrayList<String>(Math.min(values.size(), MAX_EVIDENCE_ITEMS));
    for (String value : values) {
      if (value == null || value.isBlank()) continue;
      String item = value.strip();
      if (item.length() > MAX_EVIDENCE_LENGTH)
        item = item.substring(0, MAX_EVIDENCE_LENGTH - 1) + "…";
      bounded.add(item);
      if (bounded.size() >= MAX_EVIDENCE_ITEMS) break;
    }
    return List.copyOf(bounded);
  }
}
