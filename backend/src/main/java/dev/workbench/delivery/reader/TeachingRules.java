package dev.workbench.delivery.reader;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;

/**
 * 2.2 确定性求证与排序的纯规则层。
 *
 * <p>本类不读取任务文字、课名、模型回答、文件名、步骤号或时间相近关系，不访问 Spring、数据库与模型。
 * 所有结论只由类型化事实、明确身份与覆盖范围决定。产品规则与合成判定向量共用这里的同一组函数。
 */
public final class TeachingRules {
  private TeachingRules() {}

  public static final String RULE_SET_VERSION = "2.2.0";

  public enum Truth {
    SUPPORTED,
    REFUTED,
    UNKNOWN,
    CONFLICT
  }

  public enum SufficiencyChoice {
    ENOUGH,
    INSUFFICIENT
  }

  public enum Relation {
    EXACT,
    DERIVED_FROM,
    UNBOUND,
    CONFLICT,
    NOT_APPLICABLE
  }

  public enum Dispatch {
    PREPARED,
    ATTEMPTED,
    RESPONDED,
    FAILED,
    CANCELLED,
    UNKNOWN
  }

  public enum Coverage {
    COMPLETE,
    PARTIAL,
    MASKED,
    UNKNOWN
  }

  /** 一次同版本检查的真实终态；只接受 PASS/FAIL，其他取值不参与正反投票。 */
  public record CheckObservation(String executionId, String version, String outcome) {}

  /**
   * 验证结论。
   *
   * @param truth 四值结论；UNKNOWN 与 REFUTED 是不同事实，不得合并
   * @param why 机器原因码（PASS/FAIL/NO_CHECK/OTHER_VERSION/CONFLICT/MULTIPLE_EXECUTIONS）
   * @param choice “是否足以证明目标版本通过”的唯一可选结论；多解或冲突时为 null
   * @param distinctChecks 按执行 ID 去重并保留执行身份后的逐次检查
   */
  public record VerifyResult(
      Truth truth,
      String why,
      SufficiencyChoice choice,
      List<CheckObservation> distinctChecks) {}

  /**
   * 一次被授权且成功原子提交的写入观察。不可比较的观察用可比标志显式表达，不用空字符串冒充缺失。
   */
  public record WriteObservation(
      String executionId,
      boolean successful,
      boolean atomicCommit,
      boolean comparable,
      String before,
      String after,
      boolean conflicted) {}

  public record WriteSummary(
      int successful,
      int changed,
      int same,
      int incomparable,
      boolean canAskTotal,
      List<WriteObservation> distinctWrites) {}

  public record OriginResult(Relation relation, Dispatch dispatch) {}

  /** 稳定默认顺位仅用于已完成适用性判断的候选规则键；具体候选可带自己的 priority。 */
  private static final Map<String, Integer> RULE_PRIORITY =
      Map.ofEntries(
          Map.entry("T01", 0),
          Map.entry("V01", 1),
          Map.entry("S03", 2),
          Map.entry("W01", 3),
          Map.entry("S01", 4),
          Map.entry("S02", 4),
          Map.entry("S05", 4),
          Map.entry("S06", 4),
          Map.entry("S07", 4),
          Map.entry("S08", 4),
          Map.entry("S09", 4),
          Map.entry("S04", 5),
          Map.entry("B01", 6));

  /**
   * 对固定目标版本与一组检查执行记录求证“目标版本通过”。同 ID 相反终态停判；不同 ID 有成有败没有声明聚合政策时
   * 只返回多次执行并列，UNKNOWN 针对未声明的总体谓词，不抹掉逐项真值。
   */
  public static VerifyResult verify(String targetVersion, List<CheckObservation> checks) {
    String target = targetVersion == null ? "" : targetVersion;
    var all = new LinkedHashSet<CheckObservation>();
    if (checks != null) {
      for (CheckObservation check : checks) {
        if (check == null) continue;
        if (blank(check.executionId()) || blank(check.version()) || blank(check.outcome())) continue;
        all.add(
            new CheckObservation(
                check.executionId(), check.version(), check.outcome().strip().toUpperCase()));
      }
    }
    var distinct = List.copyOf(all);
    if (distinct.isEmpty()) {
      return new VerifyResult(Truth.UNKNOWN, "NO_CHECK", SufficiencyChoice.INSUFFICIENT, List.of());
    }
    var targetChecks = new ArrayList<CheckObservation>();
    boolean hasOtherVersion = false;
    for (var check : distinct) {
      if (target.equals(check.version())) targetChecks.add(check);
      else hasOtherVersion = true;
    }
    if (targetChecks.isEmpty()) {
      return new VerifyResult(
          Truth.UNKNOWN,
          hasOtherVersion ? "OTHER_VERSION" : "NO_CHECK",
          SufficiencyChoice.INSUFFICIENT,
          distinct);
    }
    // 同一执行身份被记录为相互排斥的终态：不选边，也不判分。
    var outcomesByExecution = new TreeMap<String, Set<String>>();
    for (var check : distinct) {
      if (!"PASS".equals(check.outcome()) && !"FAIL".equals(check.outcome())) continue;
      outcomesByExecution.computeIfAbsent(check.executionId(), key -> new LinkedHashSet<>()).add(check.outcome());
    }
    boolean conflict =
        outcomesByExecution.values().stream().anyMatch(values -> values.size() > 1);
    if (conflict) {
      return new VerifyResult(Truth.CONFLICT, "CONFLICT", null, distinct);
    }
    boolean anyPass = targetChecks.stream().anyMatch(c -> "PASS".equals(c.outcome()));
    boolean anyFail = targetChecks.stream().anyMatch(c -> "FAIL".equals(c.outcome()));
    if (!anyPass && !anyFail) {
      return new VerifyResult(Truth.UNKNOWN, "NO_CHECK", SufficiencyChoice.INSUFFICIENT, distinct);
    }
    if (anyPass && anyFail) {
      // 不同执行身份各自真实：不发生“最后一次覆盖”，也不宣称目标总体通过/失败。
      return new VerifyResult(Truth.UNKNOWN, "MULTIPLE_EXECUTIONS", null, distinct);
    }
    if (anyFail) {
      return new VerifyResult(Truth.REFUTED, "FAIL", SufficiencyChoice.INSUFFICIENT, distinct);
    }
    return new VerifyResult(Truth.SUPPORTED, "PASS", SufficiencyChoice.ENOUGH, distinct);
  }

  /** 写入汇总只统计成功且原子提交的执行；按执行身份去重，缺前后完整摘要时不计为改变或相同。 */
  public static WriteSummary summarizeWrites(List<WriteObservation> observations) {
    var grouped = new LinkedHashMap<String, List<WriteObservation>>();
    if (observations != null) {
      for (var item : observations) {
        if (item == null || blank(item.executionId())) continue;
        grouped.computeIfAbsent(item.executionId(), key -> new ArrayList<>()).add(item);
      }
    }
    var distinct = new ArrayList<WriteObservation>();
    for (var entry : grouped.entrySet()) {
      var items = entry.getValue();
      var first = items.getFirst();
      boolean conflicted = first.conflicted() || items.stream().anyMatch(WriteObservation::conflicted);
      boolean consistent =
          items.stream()
              .allMatch(
                  other ->
                      other.successful() == first.successful()
                          && other.atomicCommit() == first.atomicCommit()
                          && other.comparable() == first.comparable()
                          && Objects.equals(other.before(), first.before())
                          && Objects.equals(other.after(), first.after()));
      if (!consistent) conflicted = true;
      distinct.add(
          new WriteObservation(
              entry.getKey(),
              first.successful(),
              first.atomicCommit(),
              first.comparable() && !conflicted,
              first.before(),
              first.after(),
              conflicted && first.successful() && first.atomicCommit()));
    }
    int successful = 0;
    int changed = 0;
    int same = 0;
    int incomparable = 0;
    for (var write : distinct) {
      if (!write.successful() || !write.atomicCommit()) continue;
      successful++;
      if (write.conflicted() || !write.comparable() || blank(write.before()) || blank(write.after())) {
        incomparable++;
      } else if (write.before().equals(write.after())) {
        same++;
      } else {
        changed++;
      }
    }
    return new WriteSummary(
        successful, changed, same, incomparable, successful > 0 && incomparable == 0, List.copyOf(distinct));
  }

  /**
   * 分离来源绑定与派发证据：只有唯一来源映射才为 EXACT；只有同一次派发序号存在可验证输出才算 RESPONDED。
   * 没有输入记录时只有送达，不能推断模型收到；另一派发的输出不借给本次输入。
   */
  public static OriginResult origin(
      Integer inputOrdinal, boolean uniqueBinding, Integer outputOrdinal) {
    Relation relation =
        inputOrdinal == null ? Relation.UNBOUND : uniqueBinding ? Relation.EXACT : Relation.UNBOUND;
    Dispatch dispatch;
    if (inputOrdinal == null) {
      dispatch = Dispatch.UNKNOWN;
    } else if (outputOrdinal != null && outputOrdinal.equals(inputOrdinal)) {
      dispatch = Dispatch.RESPONDED;
    } else {
      dispatch = Dispatch.PREPARED;
    }
    return new OriginResult(relation, dispatch);
  }

  public static int defaultPriority(String ruleKey) {
    return RULE_PRIORITY.getOrDefault(ruleKey, 0);
  }

  /** 对已完成适用性判断的规则键按默认顺位稳定排序；规则键冲突时使用 UTF-8 字节序。 */
  public static List<String> rankKeys(Collection<String> eligible) {
    var distinct = new LinkedHashSet<String>();
    if (eligible != null) {
      for (String key : eligible) if (!blank(key)) distinct.add(key);
    }
    var sorted = new ArrayList<>(distinct);
    sorted.sort(
        Comparator.comparingInt(TeachingRules::defaultPriority)
            .thenComparing(TeachingRules::compareUtf8));
    return List.copyOf(sorted);
  }

  public static String rankFirst(Collection<String> eligible) {
    var ordered = rankKeys(eligible);
    return ordered.isEmpty() ? null : ordered.getFirst();
  }

  public static int compareUtf8(String left, String right) {
    byte[] a = Objects.toString(left, "").getBytes(StandardCharsets.UTF_8);
    byte[] b = Objects.toString(right, "").getBytes(StandardCharsets.UTF_8);
    int common = Math.min(a.length, b.length);
    for (int i = 0; i < common; i++) {
      int diff = (a[i] & 0xff) - (b[i] & 0xff);
      if (diff != 0) return diff;
    }
    return a.length - b.length;
  }

  private static boolean blank(String value) {
    return value == null || value.isBlank();
  }
}
