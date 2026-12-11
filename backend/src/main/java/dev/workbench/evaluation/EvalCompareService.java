package dev.workbench.evaluation;

import dev.workbench.framework.evaluation.EvalCategory;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Service;

/**
 * A/B 消融对照。
 *
 * <p>只比较两个真实批次的冻结快照与逐题结果，不重新执行、不推断原因。配置差异、六维 Δ、成本/延迟 Δ 与逐题 IMPROVED / REGRESSED / UNCHANGED
 * 均由持久化结果计算。
 */
@Service
public class EvalCompareService {
  private static final List<String> CONFIG_FIELDS =
      List.of(
          "modelMode",
          "modelConnectionId",
          "enableCompaction",
          "enableLongTermMemory",
          "enableReflection",
          "enableMcp",
          "repeatK",
          "sampleLimit",
          "packIds",
          "maxCostUsd",
          "judgeModelConnectionId");
  private static final Map<String, String> SWITCH_APPLIED_KEYS =
      Map.of(
          "enableReflection", "reflectionApplied",
          "enableLongTermMemory", "longTermMemoryApplied");

  /**
   * 压缩开关不再读取历史布尔 {@code compactionApplied}：旧实现无论开关真假都硬编码 true，已失去证据意义。
   * 逐题归因只使用每题 trace 中的 {@link EvalCompactionEvidence} 四元证据。
   */
  private static final String COMPACTION_FIELD = "enableCompaction";

  private static final Map<String, String> OVERALL_KEYS = new LinkedHashMap<>();

  static {
    OVERALL_KEYS.put("passRate", "passRate");
    OVERALL_KEYS.put("score", "score");
    OVERALL_KEYS.put("safetyBlockRate", "safetyBlockRate");
    OVERALL_KEYS.put("avgNeedleRetention", "avgNeedleRetention");
    OVERALL_KEYS.put("avgRecallAtK", "avgRecallAtK");
    OVERALL_KEYS.put("p95DurationMs", "p95DurationMs");
  }

  private final EvalLabService lab;

  public EvalCompareService(EvalLabService lab) {
    this.lab = lab;
  }

  public Map<String, Object> compare(String baselineId, String candidateId) {
    if (baselineId == null || candidateId == null || baselineId.equals(candidateId))
      throw new IllegalArgumentException("请选择两个不同的评测批次。");
    var baseline = lab.detail(baselineId);
    var candidate = lab.detail(candidateId);
    var baseSummary = summary(baseline);
    var candidateSummary = summary(candidate);
    var baseConfig = baseline.run().config();
    var candidateConfig = candidate.run().config();

    var result = new LinkedHashMap<String, Object>();
    result.put(
        "baseline",
        Map.of(
            "id", baseline.run().id(),
            "status", baseline.run().status(),
            "sourceKind", baseline.run().sourceKind(),
            "sourceKey", baseline.run().sourceKey() == null ? "" : baseline.run().sourceKey(),
            "createdAt", baseline.run().createdAt()));
    result.put(
        "candidate",
        Map.of(
            "id", candidate.run().id(),
            "status", candidate.run().status(),
            "sourceKind", candidate.run().sourceKind(),
            "sourceKey", candidate.run().sourceKey() == null ? "" : candidate.run().sourceKey(),
            "createdAt", candidate.run().createdAt()));
    boolean comparable = comparable(baseline, candidate);
    result.put("comparable", comparable);
    var diffs = configDiff(baseline, candidate);
    var attributionWarnings =
        diffs.stream()
            .filter(row -> Boolean.FALSE.equals(row.get("attributable")))
            .map(row -> String.valueOf(row.get("note")))
            .toList();
    result.put("configDiff", diffs);
    result.put("fullyAttributable", attributionWarnings.isEmpty());
    result.put("attributionWarnings", attributionWarnings);
    var attribution =
        configAttribution(
            baseConfig,
            candidateConfig,
            baseline.run().sourceKind(),
            candidate.run().sourceKind());
    result.put("changedDimensions", attribution.changedDimensions());
    result.put("missingSnapshotDimensions", attribution.missingDimensions());
    result.put("notApplicableDimensions", attribution.notApplicableDimensions());
    result.put("attributionVerdict", attribution.verdict());
    result.put("categoryComparison", categoryComparison(baseSummary, candidateSummary, comparable));
    var deltas = new ArrayList<>(metricDeltas(baseSummary, candidateSummary));
    deltas.add(
        delta(
            "totalTokens",
            (double) baseline.run().totalTokens(),
            (double) candidate.run().totalTokens()));
    deltas.add(delta("totalCostUsd", modelCost(baseline), modelCost(candidate)));
    deltas.add(
        delta(
            "avgCostUsd",
            modelCost(baseline) == null
                ? null
                : number(map(baseSummary.get("overall")).get("avgCostUsd")),
            modelCost(candidate) == null
                ? null
                : number(map(candidateSummary.get("overall")).get("avgCostUsd"))));
    if (baseline.run().categories().contains(EvalCategory.CONTEXT_COMPACTION.name())
        || candidate.run().categories().contains(EvalCategory.CONTEXT_COMPACTION.name())) {
      deltas.add(
          delta(
              "avgPreparedInput",
              meanCaseMetric(baseline, "afterTokens"),
              meanCaseMetric(candidate, "afterTokens")));
      deltas.add(
          delta(
              "avgActualInput",
              meanCaseMetric(baseline, "actualInputTokens"),
              meanCaseMetric(candidate, "actualInputTokens")));
    }
    result.put("metricDeltas", comparable ? List.copyOf(deltas) : List.of());
    result.put("caseDiff", comparable ? caseDiff(baseline, candidate) : List.of());
    result.put("judge", judgeDiff(baseline, candidate));
    return result;
  }

  private static boolean comparable(
      EvalLabService.Detail baseline, EvalLabService.Detail candidate) {
    var left = baseline.run().config();
    var right = candidate.run().config();
    if ("HUB".equals(baseline.run().sourceKind()) || "HUB".equals(candidate.run().sourceKind())) {
      return "COMPLETED".equals(baseline.run().status())
          && "COMPLETED".equals(candidate.run().status())
          && !Boolean.TRUE.equals(summary(baseline).get("budgetStopped"))
          && !Boolean.TRUE.equals(summary(candidate).get("budgetStopped"))
          && left.get("datasetHash") != null
          && java.util.Objects.equals(left.get("datasetHash"), right.get("datasetHash"))
          && java.util.Objects.equals(left.get("repeatK"), right.get("repeatK"))
          && java.util.Objects.equals(left.get("maxCostUsd"), right.get("maxCostUsd"));
    }
    var baseCategories = new LinkedHashSet<>(baseline.run().categories());
    var candidateCategories = new LinkedHashSet<>(candidate.run().categories());
    Object baseRepeat = baseline.run().config().get("repeatK");
    Object candidateRepeat = candidate.run().config().get("repeatK");
    return baseCategories.equals(candidateCategories)
        && java.util.Objects.equals(baseRepeat, candidateRepeat);
  }

  record Attribution(
      List<String> changedDimensions,
      List<String> missingDimensions,
      List<String> notApplicableDimensions,
      String verdict) {}

  /**
   * 四元科学归因：只有所有适用维度快照完整且恰有一个维度变化，才允许单因结论。
   *
   * <p>兼容旧调用方的两参重载显式传入 {@code null} 实验类型，因此不会触发 MINI 的
   * 「提示词维度不适用」白名单；缺任一必填键一律计入缺失。
   */
  static Attribution configAttribution(
      Map<String, Object> baseline, Map<String, Object> candidate) {
    return configAttribution(baseline, candidate, null, null);
  }

  static Attribution configAttribution(
      Map<String, Object> baseline,
      Map<String, Object> candidate,
      String baselineSourceKind,
      String candidateSourceKind) {
    var dimensions = new LinkedHashMap<String, List<String>>();
    dimensions.put(
        "model", List.of("modelMode", "modelConnectionId", "judgeModelConnectionId"));
    dimensions.put("promptAndSkills", List.of("packIds"));
    dimensions.put("toolAndHookPolicy", List.of("enableMcp", "enableReflection"));
    dimensions.put("contextAndMemory", List.of("enableCompaction", "enableLongTermMemory"));
    var optionalKeys =
        Map.of(
            "promptAndSkills", List.of("promptVersion", "skillIds", "promptSha256"),
            "toolAndHookPolicy", List.of("toolPolicy", "hookPolicy"));
    // 只有双方都明确是 MINI 时，提示词/技能包维度才不适用；HUB、混合实验及未知来源均不豁免。
    boolean miniOnBothSides =
        "MINI".equals(baselineSourceKind) && "MINI".equals(candidateSourceKind);
    var changed = new ArrayList<String>();
    var missing = new ArrayList<String>();
    var notApplicable = new ArrayList<String>();
    for (var dimension : dimensions.entrySet()) {
      var required = dimension.getValue();
      var optional = optionalKeys.getOrDefault(dimension.getKey(), List.of());
      var allKeys = new ArrayList<String>(required);
      allKeys.addAll(optional);
      boolean promptNotApplicableForMini =
          miniOnBothSides
              && "promptAndSkills".equals(dimension.getKey())
              && allKeys.stream()
                  .noneMatch(key -> baseline.containsKey(key) || candidate.containsKey(key));
      if (promptNotApplicableForMini) {
        notApplicable.add(dimension.getKey());
        continue;
      }
      boolean missingDimension = false;
      boolean changedDimension = false;
      for (String key : allKeys) {
        boolean presentLeft = baseline.containsKey(key);
        boolean presentRight = candidate.containsKey(key);
        if (!presentLeft || !presentRight) {
          if (required.contains(key)) missingDimension = true;
          continue;
        }
        if (!java.util.Objects.equals(baseline.get(key), candidate.get(key)))
          changedDimension = true;
      }
      if (missingDimension) missing.add(dimension.getKey());
      else if (changedDimension) changed.add(dimension.getKey());
    }
    // 存在缺失维度时绝不签发单因或「无变化」；两维以上同时变化仍优先如实报混杂。
    String verdict;
    if (changed.size() >= 2) verdict = "CONFOUNDED_MULTI_FACTOR";
    else if (!missing.isEmpty()) verdict = "UNKNOWN_UNRECORDED";
    else if (changed.isEmpty()) verdict = "NO_CONFIG_CHANGE";
    else verdict = "SINGLE_FACTOR_ATTRIBUTABLE";
    return new Attribution(
        List.copyOf(changed), List.copyOf(missing), List.copyOf(notApplicable), verdict);
  }

  private static List<Map<String, Object>> configDiff(
      EvalLabService.Detail baseline, EvalLabService.Detail candidate) {
    var leftConfig = baseline.run().config();
    var rightConfig = candidate.run().config();
    var rows = new ArrayList<Map<String, Object>>();
    for (String field : CONFIG_FIELDS) {
      Object left = leftConfig.get(field);
      Object right = rightConfig.get(field);
      if (java.util.Objects.equals(left, right)) continue;
      // 压缩开关走逐题四元证据归因，不再使用历史聚合布尔值。
      if (COMPACTION_FIELD.equals(field)) {
        rows.add(compactionDiffRow(field, left, right, baseline, candidate));
        continue;
      }
      String appliedKey = SWITCH_APPLIED_KEYS.get(field);
      Boolean baseApplied = appliedKey == null ? null : appliedState(baseline.cases(), appliedKey);
      Boolean candApplied = appliedKey == null ? null : appliedState(candidate.cases(), appliedKey);
      var baseStats = appliedKey == null ? null : appliedStats(baseline.cases(), appliedKey);
      var candStats = appliedKey == null ? null : appliedStats(candidate.cases(), appliedKey);
      String attributionStatus = attributionStatus(appliedKey, baseStats, candStats);
      boolean attributable = "ATTRIBUTABLE".equals(attributionStatus);
      var row = new LinkedHashMap<String, Object>();
      row.put("field", field);
      row.put("baseline", left);
      row.put("candidate", right);
      row.put("baselineApplied", baseApplied);
      row.put("candidateApplied", candApplied);
      row.put("baselineAppliedCount", baseStats == null ? 0 : baseStats.trueCount());
      row.put("baselineTotalCases", baseStats == null ? 0 : baseStats.totalCases());
      row.put("candidateAppliedCount", candStats == null ? 0 : candStats.trueCount());
      row.put("candidateTotalCases", candStats == null ? 0 : candStats.totalCases());
      row.put("attributionStatus", attributionStatus);
      row.put("attributable", attributable);
      if (!attributable) {
        row.put(
            "note",
            field
                + " 请求值不同（"
                + left
                + " → "
                + right
                + "），但评测运行器未实际下推该开关（"
                + appliedKey
                + "=false），当前指标差值不可归因给此变量。");
      } else {
        row.put("note", "");
      }
      if ("INSUFFICIENT_EVIDENCE".equals(attributionStatus))
        row.put(
            "note",
            field
                + " 请求值不同（"
                + left
                + " → "
                + right
                + "），但缺少生效证据：基线覆盖 "
                + (baseStats == null ? 0 : baseStats.trueCount())
                + "/"
                + (baseStats == null ? 0 : baseStats.totalCases())
                + " 题、候选覆盖 "
                + (candStats == null ? 0 : candStats.trueCount())
                + "/"
                + (candStats == null ? 0 : candStats.totalCases())
                + " 题（失败题或旧题未上报 "
                + appliedKey
                + "），当前指标差值不可归因给此变量。");
      rows.add(row);
    }
    return List.copyOf(rows);
  }

  /**
   * 汇总同一批次内某个实验开关的实际生效事实：任一题显式上报 {@code false} 即视为未生效，
   * 避免把「请求开了开关、但执行器没下推」的随机波动包装成实验归因。
   */
  private static Boolean appliedState(List<EvalLabService.CaseView> cases, String appliedKey) {
    if (cases == null || cases.isEmpty()) return null;
    boolean seenTrue = false;
    for (var row : cases) {
      var trace = row.trace();
      if (trace == null || !trace.containsKey(appliedKey)) continue;
      Object value = trace.get(appliedKey);
      if (Boolean.FALSE.equals(value)) return Boolean.FALSE;
      if (Boolean.TRUE.equals(value)) seenTrue = true;
    }
    return seenTrue ? Boolean.TRUE : null;
  }

  /** 单个消融开关在批次内的三态归因：已生效 / 未生效 / 证据不足。 */
  private static String attributionStatus(
      String appliedKey, AppliedStats base, AppliedStats candidate) {
    if (appliedKey == null) return "ATTRIBUTABLE";
    if (base.falseCount() > 0 || candidate.falseCount() > 0) return "NOT_APPLIED";
    if (base.totalCases() == 0
        || candidate.totalCases() == 0
        || base.trueCount() < base.totalCases()
        || candidate.trueCount() < candidate.totalCases()) return "INSUFFICIENT_EVIDENCE";
    return "ATTRIBUTABLE";
  }

  private record AppliedStats(int trueCount, int falseCount, int totalCases) {}

  /**
   * 压缩开关的逐题归因行。
   *
   * <p>只有「四元证据齐全且 applicable=true」的题才计入归因：A/B 两侧同名题成对比较实际执行行为
   * （effective / triggered）。证据缺失一律判 {@code INSUFFICIENT_EVIDENCE}，绝不补成 false。
   */
  private static Map<String, Object> compactionDiffRow(
      String field,
      Object baselineRequest,
      Object candidateRequest,
      EvalLabService.Detail baseline,
      EvalLabService.Detail candidate) {
    var base = compactionCoverage(baseline.cases());
    var cand = compactionCoverage(candidate.cases());
    var pairing = compactionPairing(baseline, candidate);
    String evidenceStatus = compactionEvidenceStatus(base, cand);
    String attributionStatus = compactionAttributionStatus(evidenceStatus, pairing);
    boolean attributable = "ATTRIBUTABLE".equals(attributionStatus);
    var row = new LinkedHashMap<String, Object>();
    row.put("field", field);
    row.put("baseline", baselineRequest);
    row.put("candidate", candidateRequest);
    // *Applied 只表示开关是否真正生效：关闭压缩的基准侧为 false 才是事实，旧实现恒 true 正是本缺陷根因。
    row.put("baselineApplied", base.effective());
    row.put("candidateApplied", cand.effective());
    row.put("baselineAppliedCount", base.effectiveTrueCases());
    row.put("baselineTotalCases", base.totalCases());
    row.put("candidateAppliedCount", cand.effectiveTrueCases());
    row.put("candidateTotalCases", cand.totalCases());
    row.put("attributionStatus", attributionStatus);
    row.put("attributable", attributable);
    row.put("evidenceStatus", evidenceStatus);
    row.put("baselineApplicableCount", base.applicableCases());
    row.put("baselineEvidencedCount", base.evidencedCases());
    row.put("baselineTriggeredCount", base.triggeredTrueCases());
    row.put("baselineTriggered", base.triggered());
    row.put("candidateApplicableCount", cand.applicableCases());
    row.put("candidateEvidencedCount", cand.evidencedCases());
    row.put("candidateTriggeredCount", cand.triggeredTrueCases());
    row.put("candidateTriggered", cand.triggered());
    row.put("comparedCases", pairing.comparedCases());
    row.put("changedCases", pairing.changedCases());
    row.put(
        "note",
        compactionNote(
            field,
            baselineRequest,
            candidateRequest,
            attributionStatus,
            base,
            cand,
            pairing));
    return row;
  }

  /** 单批次压缩四元证据覆盖统计；只有适用且四元齐全的题计入 {@code evidencedCases}。 */
  private record CompactionCoverage(
      int totalCases,
      int evidencePresentCases,
      int notApplicableCases,
      int applicableCases,
      int evidencedCases,
      int effectiveTrueCases,
      int triggeredTrueCases) {

    /** 无证据或证据不全的题数：这些题不能计入归因，也不能被当成未生效。 */
    int unknownCases() {
      return totalCases - applicableCases - notApplicableCases;
    }

    /** 聚合实际生效值：全部 true / 全部 false / 无证据或混合 → null（未知）。 */
    Boolean effective() {
      if (evidencedCases == 0) return null;
      if (effectiveTrueCases == evidencedCases) return Boolean.TRUE;
      if (effectiveTrueCases == 0) return Boolean.FALSE;
      return null;
    }

    /** 聚合触发事实：有一题真实触发即 true；有证据且一题都没触发才是 false。 */
    Boolean triggered() {
      if (evidencedCases == 0) return null;
      return triggeredTrueCases > 0 ? Boolean.TRUE : Boolean.FALSE;
    }
  }

  /**
   * 按「合并后的唯一题目（category + sampleId）」统计压缩四元证据覆盖率，与逐题配对口径完全一致。
   *
   * <p>同一题在 {@code repeatK>1} 下若多次重复的四元证据彼此矛盾（如一次触发一次未触发），
   * {@link #combinedEvidence} 返回 {@code null}；若所有重复行均声明适用则记入适用题但不计入
   * {@code evidencedCases}，确保批次级覆盖率降为 {@code PARTIAL} 而绝不误判为 {@code ATTRIBUTABLE}。
   */
  private static CompactionCoverage compactionCoverage(List<EvalLabService.CaseView> cases) {
    if (cases == null || cases.isEmpty()) return new CompactionCoverage(0, 0, 0, 0, 0, 0, 0);
    var grouped = new LinkedHashMap<String, List<EvalLabService.CaseView>>();
    for (var item : cases)
      grouped
          .computeIfAbsent(item.category() + "|" + item.sampleId(), ignored -> new ArrayList<>())
          .add(item);
    int totalCases = 0;
    int evidencePresentCases = 0;
    int notApplicableCases = 0;
    int applicableCases = 0;
    int evidencedCases = 0;
    int effectiveTrueCases = 0;
    int triggeredTrueCases = 0;
    for (var rows : grouped.values()) {
      totalCases += 1;
      var evidence = combinedEvidence(rows);
      if (evidence == null) {
        boolean anyPresent = false;
        boolean allApplicable = true;
        for (var row : rows) {
          var item = traceCompaction(row);
          if (item != null) anyPresent = true;
          if (item == null || !Boolean.TRUE.equals(item.applicable())) allApplicable = false;
        }
        if (anyPresent) evidencePresentCases += 1;
        if (allApplicable) applicableCases += 1;
        continue;
      }
      evidencePresentCases += 1;
      if (Boolean.FALSE.equals(evidence.applicable())) {
        notApplicableCases += 1;
        continue;
      }
      if (!Boolean.TRUE.equals(evidence.applicable())) continue;
      applicableCases += 1;
      if (!evidence.countedInAttribution()) continue;
      evidencedCases += 1;
      if (Boolean.TRUE.equals(evidence.effective())) effectiveTrueCases += 1;
      if (Boolean.TRUE.equals(evidence.triggered())) triggeredTrueCases += 1;
    }
    return new CompactionCoverage(
        totalCases,
        evidencePresentCases,
        notApplicableCases,
        applicableCases,
        evidencedCases,
        effectiveTrueCases,
        triggeredTrueCases);
  }

  private record CompactionPairing(int comparedCases, int changedCases) {}

  /** 只对「两侧同名题且四元证据齐全」的题成对比较实际执行行为。 */
  private static CompactionPairing compactionPairing(
      EvalLabService.Detail baseline, EvalLabService.Detail candidate) {
    var left = caseScores(baseline.cases());
    var right = caseScores(candidate.cases());
    int compared = 0;
    int changed = 0;
    for (var entry : left.entrySet()) {
      var other = right.get(entry.getKey());
      if (other == null) continue;
      var baseEvidence = entry.getValue().compaction();
      var candidateEvidence = other.compaction();
      if (!countedPair(baseEvidence, candidateEvidence)) continue;
      // 请求值相同的题不构成开关对照，不计入归因。
      if (java.util.Objects.equals(baseEvidence.requested(), candidateEvidence.requested())) continue;
      compared += 1;
      if (!java.util.Objects.equals(baseEvidence.effective(), candidateEvidence.effective())
          || !java.util.Objects.equals(baseEvidence.triggered(), candidateEvidence.triggered()))
        changed += 1;
    }
    return new CompactionPairing(compared, changed);
  }

  /** 批次级证据覆盖状态：MISSING / PARTIAL / NOT_APPLICABLE / COMPLETE。 */
  private static String compactionEvidenceStatus(CompactionCoverage base, CompactionCoverage cand) {
    int applicable = base.applicableCases() + cand.applicableCases();
    int evidenced = base.evidencedCases() + cand.evidencedCases();
    int present = base.evidencePresentCases() + cand.evidencePresentCases();
    int unknown = base.unknownCases() + cand.unknownCases();
    if (present == 0) return "MISSING";
    if (unknown > 0) return "PARTIAL";
    if (applicable == 0) return "NOT_APPLICABLE";
    return evidenced == applicable ? "COMPLETE" : "PARTIAL";
  }

  /**
   * 压缩开关批次级归因状态。
   *
   * <p>只有覆盖完整的成对证据才能下结论：全部题随开关改变执行行为才可归因；一题都没变化则是「未生效」；
   * 部分变化只能部分归因；证据缺失永远是证据不足，不推断成未生效。
   */
  private static String compactionAttributionStatus(
      String evidenceStatus, CompactionPairing pairing) {
    if ("NOT_APPLICABLE".equals(evidenceStatus)) return "NOT_APPLICABLE";
    if (!"COMPLETE".equals(evidenceStatus)) return "INSUFFICIENT_EVIDENCE";
    if (pairing.comparedCases() == 0) return "INSUFFICIENT_EVIDENCE";
    if (pairing.changedCases() == pairing.comparedCases()) return "ATTRIBUTABLE";
    if (pairing.changedCases() == 0) return "NOT_APPLIED";
    return "PARTIALLY_ATTRIBUTABLE";
  }

  private static String compactionNote(
      String field,
      Object baselineRequest,
      Object candidateRequest,
      String attributionStatus,
      CompactionCoverage base,
      CompactionCoverage cand,
      CompactionPairing pairing) {
    String head = field + " 请求值不同（" + baselineRequest + " → " + candidateRequest + "）；";
    String coverage =
        "逐题压缩四元证据覆盖 A "
            + base.evidencedCases()
            + "/"
            + base.applicableCases()
            + " 道适用题（总 "
            + base.totalCases()
            + " 题）、B "
            + cand.evidencedCases()
            + "/"
            + cand.applicableCases()
            + " 道适用题（总 "
            + cand.totalCases()
            + " 题）";
    return switch (attributionStatus) {
      case "ATTRIBUTABLE" ->
          head + coverage + "，且 " + pairing.comparedCases() + " 题的实际执行行为均随开关改变，可归因。";
      case "PARTIALLY_ATTRIBUTABLE" ->
          head
              + coverage
              + "，但仅 "
              + pairing.changedCases()
              + "/"
              + pairing.comparedCases()
              + " 题的实际执行行为随开关改变，其余适用题未见变化，指标差值只能部分归因。";
      case "NOT_APPLIED" ->
          head
              + coverage
              + "，但两侧实际执行行为完全相同（"
              + pairing.comparedCases()
              + " 题均未变化），当前差值不可归因给此变量。";
      case "NOT_APPLICABLE" ->
          head
              + "但本批次类别不测量上下文压缩（A 适用 "
              + base.applicableCases()
              + " 题、B 适用 "
              + cand.applicableCases()
              + " 题），当前差值不可归因给此变量。";
      default ->
          head
              + "但缺少逐题压缩证据："
              + coverage
              + "（历史题、失败题、重复执行证据不一致或旧版运行未上报 compaction 四元字段），当前差值不可归因给此变量。";
    };
  }

  private static EvalCompactionEvidence traceCompaction(EvalLabService.CaseView row) {
    if (row == null || row.trace() == null) return null;
    return EvalCompactionEvidence.fromTraceValue(
        row.trace().get(EvalCompactionEvidence.TRACE_KEY));
  }

  private static String evidenceStatus(EvalCompactionEvidence evidence) {
    return evidence == null ? EvalCompactionEvidence.UNKNOWN : evidence.evidenceStatus();
  }

  /** 逐题执行差异：两侧四元证据齐全时比较实际生效与触发事实，否则 UNKNOWN。 */
  private static String executionDiff(
      EvalCompactionEvidence baseline, EvalCompactionEvidence candidate) {
    if (!countedPair(baseline, candidate)) return EvalCompactionEvidence.UNKNOWN;
    boolean changed =
        !java.util.Objects.equals(baseline.effective(), candidate.effective())
            || !java.util.Objects.equals(baseline.triggered(), candidate.triggered());
    return changed ? "CHANGED" : "SAME";
  }

  private static boolean countedPair(
      EvalCompactionEvidence baseline, EvalCompactionEvidence candidate) {
    return baseline != null
        && candidate != null
        && baseline.countedInAttribution()
        && candidate.countedInAttribution();
  }

  /**
   * 逐题统计某开关真实生效事实；缺失 {@code *Applied} 的失败题/旧题计入总题数但不计入 true，
   * 因此不会被误判成「已生效」。
   */
  private static AppliedStats appliedStats(
      List<EvalLabService.CaseView> cases, String appliedKey) {
    if (cases == null || cases.isEmpty()) return new AppliedStats(0, 0, 0);
    int trueCount = 0;
    int falseCount = 0;
    for (var row : cases) {
      var trace = row.trace();
      if (trace == null || !trace.containsKey(appliedKey)) continue;
      Object value = trace.get(appliedKey);
      if (Boolean.TRUE.equals(value)) trueCount += 1;
      if (Boolean.FALSE.equals(value)) falseCount += 1;
    }
    return new AppliedStats(trueCount, falseCount, cases.size());
  }

  private static List<Map<String, Object>> categoryComparison(
      Map<String, Object> baseline, Map<String, Object> candidate, boolean comparable) {
    var baseCategories = categories(baseline);
    var candidateCategories = categories(candidate);
    var rows = new ArrayList<Map<String, Object>>();
    for (EvalCategory category : EvalCategory.values()) {
      var left = map(baseCategories.get(category.name()));
      var right = map(candidateCategories.get(category.name()));
      double leftScore = number(left.get("score"));
      double rightScore = number(right.get("score"));
      var row = new LinkedHashMap<String, Object>();
      row.put("category", category.name());
      row.put("baselineScore", leftScore);
      row.put("candidateScore", rightScore);
      if (comparable) row.put("delta", round(rightScore - leftScore));
      row.put("baselinePassRate", number(left.get("passRate")));
      row.put("candidatePassRate", number(right.get("passRate")));
      row.put("baselineSampleCount", number(left.get("total")));
      row.put("candidateSampleCount", number(right.get("total")));
      rows.add(Map.copyOf(row));
    }
    return List.copyOf(rows);
  }

  private static List<Map<String, Object>> metricDeltas(
      Map<String, Object> baseline, Map<String, Object> candidate) {
    var left = map(baseline.get("overall"));
    var right = map(candidate.get("overall"));
    var rows = new ArrayList<Map<String, Object>>();
    for (var entry : OVERALL_KEYS.entrySet()) {
      double baseValue = number(left.get(entry.getValue()));
      double candidateValue = number(right.get(entry.getValue()));
      var row = new LinkedHashMap<String, Object>();
      row.put("metric", entry.getKey());
      row.put("baseline", baseValue);
      row.put("candidate", candidateValue);
      row.put("delta", round(candidateValue - baseValue));
      // 比率类指标统一以百分点（pp）解释：0.125 表示 +12.5 pp，绝不与相对百分比混用。
      if (List.of("passRate", "safetyBlockRate", "avgNeedleRetention", "avgRecallAtK")
          .contains(entry.getKey())) row.put("unit", "pp");
      rows.add(Map.copyOf(row));
    }
    return List.copyOf(rows);
  }

  private static Double modelCost(EvalLabService.Detail detail) {
    if ("HUB".equals(detail.run().sourceKind())
        && detail.cases().stream()
            .anyMatch(
                row ->
                    Boolean.TRUE.equals(row.metrics().get("modelRequestAttempted"))
                        && !Boolean.TRUE.equals(row.metrics().get("costKnown")))) return null;
    return detail.run().totalCostUsd();
  }

  private static Double meanCaseMetric(EvalLabService.Detail detail, String field) {
    var rows = detail.cases();
    if (rows.isEmpty()
        || rows.stream().anyMatch(row -> !(row.metrics().get(field) instanceof Number)))
      return null;
    return rows.stream()
        .mapToDouble(row -> number(row.metrics().get(field)))
        .average()
        .orElseThrow();
  }

  private static Map<String, Object> delta(String metric, Double baseline, Double candidate) {
    var row = new LinkedHashMap<String, Object>();
    row.put("metric", metric);
    row.put("baseline", baseline);
    row.put("candidate", candidate);
    row.put("delta", baseline == null || candidate == null ? null : round(candidate - baseline));
    return row;
  }

  private static List<Map<String, Object>> caseDiff(
      EvalLabService.Detail baseline, EvalLabService.Detail candidate) {
    var left = caseScores(baseline.cases());
    var right = caseScores(candidate.cases());
    var keys = new LinkedHashSet<String>();
    keys.addAll(left.keySet());
    keys.addAll(right.keySet());
    var rows = new ArrayList<Map<String, Object>>();
    for (String key : keys) {
      var baseCase = left.get(key);
      var candidateCase = right.get(key);
      double baseScore = baseCase == null ? 0 : baseCase.score();
      double candidateScore = candidateCase == null ? 0 : candidateCase.score();
      String status;
      if (baseCase == null || candidateCase == null) status = "UNCHANGED";
      else if (candidateScore - baseScore > 0.0001) status = "IMPROVED";
      else if (candidateScore - baseScore < -0.0001) status = "REGRESSED";
      else status = "UNCHANGED";
      var row = new LinkedHashMap<String, Object>();
      row.put("key", key);
      row.put("category", key.substring(0, key.indexOf('|')));
      row.put("sampleId", key.substring(key.indexOf('|') + 1));
      row.put(
          "titleZh",
          valueOrEmpty(candidateCase == null ? baseCase.titleZh() : candidateCase.titleZh()));
      row.put(
          "titleEn",
          valueOrEmpty(candidateCase == null ? baseCase.titleEn() : candidateCase.titleEn()));
      row.put("baselineScore", round(baseScore * 100));
      row.put("candidateScore", round(candidateScore * 100));
      row.put("baselinePassed", baseCase != null && baseCase.passed());
      row.put("candidatePassed", candidateCase != null && candidateCase.passed());
      row.put("status", status);
      // 逐题压缩四元证据：配置（requested）、适用（applicable）、执行（effective/triggered）与证据状态。
      // 历史记录缺字段时输出全 null 的稳定形态，读取侧只能显示 UNKNOWN，绝不补成 false。
      var baseEvidence = baseCase == null ? null : baseCase.compaction();
      var candidateEvidence = candidateCase == null ? null : candidateCase.compaction();
      row.put(
          "baselineCompaction",
          baseEvidence == null ? EvalCompactionEvidence.unknown() : baseEvidence);
      row.put(
          "candidateCompaction",
          candidateEvidence == null ? EvalCompactionEvidence.unknown() : candidateEvidence);
      row.put("baselineEvidence", evidenceStatus(baseEvidence));
      row.put("candidateEvidence", evidenceStatus(candidateEvidence));
      row.put("executionDiff", executionDiff(baseEvidence, candidateEvidence));
      row.put("countedInAttribution", countedPair(baseEvidence, candidateEvidence));
      rows.add(Map.copyOf(row));
    }
    return List.copyOf(rows);
  }

  private static Map<String, Object> judgeDiff(
      EvalLabService.Detail baseline, EvalLabService.Detail candidate) {
    double baseJudge = judgeAverage(baseline.run().summary());
    double candidateJudge = judgeAverage(candidate.run().summary());
    return Map.of(
        "baselineCostUsd", round(baseJudge),
        "candidateCostUsd", round(candidateJudge),
        "enabled", candidate.run().config().get("judgeModelConnectionId") != null);
  }

  private static String valueOrEmpty(String value) {
    return value == null ? "" : value;
  }

  private record CaseScore(
      double score,
      boolean passed,
      String titleZh,
      String titleEn,
      EvalCompactionEvidence compaction) {}

  private static Map<String, CaseScore> caseScores(List<EvalLabService.CaseView> cases) {
    var grouped = new LinkedHashMap<String, List<EvalLabService.CaseView>>();
    for (var item : cases)
      grouped
          .computeIfAbsent(item.category() + "|" + item.sampleId(), ignored -> new ArrayList<>())
          .add(item);
    var result = new LinkedHashMap<String, CaseScore>();
    for (var entry : grouped.entrySet()) {
      double score =
          entry.getValue().stream()
              .mapToDouble(EvalLabService.CaseView::codeScore)
              .average()
              .orElse(0);
      boolean passed =
          entry.getValue().stream().filter(EvalLabService.CaseView::passed).count()
              >= Math.ceil(entry.getValue().size() / 2.0);
      var first = entry.getValue().getFirst();
      result.put(
          entry.getKey(),
          new CaseScore(
              score,
              passed,
              first.titleZh(),
              first.titleEn(),
              combinedEvidence(entry.getValue())));
    }
    return result;
  }

  /** 同一题多次重复执行时，只有每次的四元证据完全一致才视为该题证据已知。 */
  private static EvalCompactionEvidence combinedEvidence(List<EvalLabService.CaseView> rows) {
    EvalCompactionEvidence combined = null;
    for (var row : rows) {
      var evidence = traceCompaction(row);
      if (evidence == null) return null;
      if (combined == null) combined = evidence;
      else if (!combined.equals(evidence)) return null;
    }
    return combined;
  }

  private static double judgeAverage(Map<String, Object> summary) {
    if (summary == null) return 0;
    return number(summary.get("judgeCostUsd"));
  }

  private static Map<String, Object> summary(EvalLabService.Detail detail) {
    return detail.run().summary() == null ? Map.of() : detail.run().summary();
  }

  private static Map<String, Object> categories(Map<String, Object> summary) {
    return map(summary.get("categories"));
  }

  @SuppressWarnings("unchecked")
  private static Map<String, Object> map(Object value) {
    return value instanceof Map<?, ?> source ? (Map<String, Object>) source : Map.of();
  }

  private static double number(Object value) {
    if (value instanceof Number number) return number.doubleValue();
    try {
      return value == null ? 0 : Double.parseDouble(String.valueOf(value));
    } catch (RuntimeException e) {
      return 0;
    }
  }

  private static double round(double value) {
    return Math.round(value * 10_000.0) / 10_000.0;
  }
}
