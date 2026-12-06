package dev.workbench.evaluation;

import java.util.Map;

/**
 * 单题上下文压缩四元证据，冻结在每题 {@code trace.compaction} 中。
 *
 * <p>四个字段各自独立、不得互相补值：
 *
 * <ul>
 *   <li>{@code requested}：本题请求值，来自用例或批次配置；
 *   <li>{@code applicable}：本题是否适用压缩能力，不适用 Runner 必须显式 {@code false}；
 *   <li>{@code effective}：运行时实际生效值（请求是否真正下推，不表示发生过压缩动作）；
 *   <li>{@code triggered}：本题是否真实触发压缩动作（如 {@code compactionTier != L0_OBSERVE_ONLY}）。
 * </ul>
 *
 * <p>历史记录缺失字段时由读取侧统一呈现为 {@code UNKNOWN}，绝不补成 {@code false}。该类是 trace 的
 * 结构化值，JSON 形态固定为 {@code {"requested":bool|null,"applicable":bool|null,"effective":bool|null,
 * "triggered":bool|null}}。
 */
public record EvalCompactionEvidence(
    Boolean requested, Boolean applicable, Boolean effective, Boolean triggered) {

  /** trace 中的稳定键名；不得与其他既有字段重名。 */
  public static final String TRACE_KEY = "compaction";

  /** 四元齐全且能力适用的证据状态。 */
  public static final String KNOWN = "KNOWN";

  /** 缺字段、旧记录或无法判定；读取侧只能显示为 UNKNOWN。 */
  public static final String UNKNOWN = "UNKNOWN";

  /** 该 Runner/类别不测量压缩能力，未强行实现压缩。 */
  public static final String NOT_APPLICABLE = "NOT_APPLICABLE";

  /** 能力适用的 Runner：请求值与实际生效值都已知。 */
  public static EvalCompactionEvidence applied(
      Boolean requested, Boolean effective, Boolean triggered) {
    return new EvalCompactionEvidence(requested, Boolean.TRUE, effective, triggered);
  }

  /** 不适用该能力的 Runner：显式声明不适用，且不声称触发过压缩动作。 */
  public static EvalCompactionEvidence notApplicable(Boolean requested) {
    return new EvalCompactionEvidence(requested, Boolean.FALSE, Boolean.FALSE, null);
  }

  /** 读取侧用于缺证据时的稳定形态，所有字段为 null。 */
  public static EvalCompactionEvidence unknown() {
    return new EvalCompactionEvidence(null, null, null, null);
  }

  /** 四元证据状态：KNOWN / UNKNOWN / NOT_APPLICABLE。 */
  public String evidenceStatus() {
    if (Boolean.FALSE.equals(applicable)) return NOT_APPLICABLE;
    if (Boolean.TRUE.equals(applicable)
        && requested != null
        && effective != null
        && triggered != null) return KNOWN;
    return UNKNOWN;
  }

  /** 只有有证据的适用题才允许计入归因汇总。 */
  public boolean countedInAttribution() {
    return KNOWN.equals(evidenceStatus());
  }

  /**
   * 从持久化或内存中的 trace 值解析证据；缺字段与类型不符都返回 null（未知），绝不补成 false。
   *
   * <p>同时接受 record 与 JSON 反序列化后的 Map：前者来自直接执行，后者来自数据库快照。
   */
  public static EvalCompactionEvidence fromTraceValue(Object value) {
    if (value instanceof EvalCompactionEvidence evidence) return evidence;
    if (value instanceof Map<?, ?> map) {
      return new EvalCompactionEvidence(
          flag(map.get("requested")),
          flag(map.get("applicable")),
          flag(map.get("effective")),
          flag(map.get("triggered")));
    }
    return null;
  }

  private static Boolean flag(Object value) {
    return value instanceof Boolean flag ? flag : null;
  }
}
