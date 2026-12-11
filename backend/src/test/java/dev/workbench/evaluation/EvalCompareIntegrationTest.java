package dev.workbench.evaluation;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/** A/B 消融：配置差异、六维 Δ 与逐题 Diff 均来自两个真实批次。 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:eval_compare;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-eval-compare"
    })
class EvalCompareIntegrationTest {
  @Autowired EvalLabService lab;
  @Autowired EvalCompareService compare;

  @Test
  void comparesRealRunsAndReportsConfigAndPerCaseDiffs() {
    String baseline =
        lab.start(
            new EvalLabService.StartRequest(
                "MINI", "mini", List.of("CONTEXT_COMPACTION"), "mock", null, true, true, false, false,
                1, 1, null, null),
            "zh-CN");
    String candidate =
        lab.start(
            new EvalLabService.StartRequest(
                "MINI", "mini", List.of("CONTEXT_COMPACTION"), "mock", null, false, true, true, true,
                1, 1, null, null),
            "zh-CN");
    wait(baseline);
    wait(candidate);

    Map<String, Object> result = compare.compare(baseline, candidate);
    assertEquals(Boolean.TRUE, result.get("comparable"));
    // 压缩 + 反思 + MCP 同时变化：绝不允许把差异归因给任一单变量。
    assertEquals("CONFOUNDED_MULTI_FACTOR", result.get("attributionVerdict"), result.toString());
    @SuppressWarnings("unchecked")
    var changedDimensions = (List<String>) result.get("changedDimensions");
    assertTrue(changedDimensions.contains("contextAndMemory"), changedDimensions.toString());
    assertTrue(changedDimensions.contains("toolAndHookPolicy"), changedDimensions.toString());
    assertTrue(changedDimensions.size() >= 2, changedDimensions.toString());
    @SuppressWarnings("unchecked")
    var deltas = (List<Map<String, Object>>) result.get("metricDeltas");
    assertTrue(
        deltas.stream()
            .anyMatch(
                row ->
                    "passRate".equals(row.get("metric")) && "pp".equals(row.get("unit"))),
        "通过率差值必须明确标注百分点单位：" + deltas);
    @SuppressWarnings("unchecked")
    var configDiff = (List<Map<String, Object>>) result.get("configDiff");
    assertTrue(configDiff.stream().anyMatch(row -> "enableCompaction".equals(row.get("field"))));
    assertTrue(configDiff.stream().anyMatch(row -> "enableReflection".equals(row.get("field"))));

    @SuppressWarnings("unchecked")
    var categories = (List<Map<String, Object>>) result.get("categoryComparison");
    assertEquals(6, categories.size());
    assertTrue(categories.stream().anyMatch(row -> "CONTEXT_COMPACTION".equals(row.get("category"))));

    @SuppressWarnings("unchecked")
    var caseDiff = (List<Map<String, Object>>) result.get("caseDiff");
    assertEquals(1, caseDiff.size());
    assertTrue(
        List.of("IMPROVED", "REGRESSED", "UNCHANGED").contains(caseDiff.getFirst().get("status")));

    assertThrows(IllegalArgumentException.class, () -> compare.compare(baseline, baseline));
  }

  /**
   * 只差 {@code enableCompaction} 的两个真实批次必须完全可归因。
   *
   * <p>回归：压缩 Runner 此前无论开关真假都写死 {@code compactionApplied=true}，关闭压缩的基准侧也被当成
   * 已生效，逐题压缩效果无法归因。现在逐题四元证据里基准侧 effective=false、候选侧 effective=true，
   * 且两题都必须在 caseDiff 中带出真实证据。
   */
  @Test
  void compactionOnlyComparisonIsFullyAttributable() {
    String baseline =
        lab.start(
            new EvalLabService.StartRequest(
                "MINI", "mini", List.of("CONTEXT_COMPACTION"), "mock", null, false, false, false,
                false, 1, 1, null, null),
            "zh-CN");
    String candidate =
        lab.start(
            new EvalLabService.StartRequest(
                "MINI", "mini", List.of("CONTEXT_COMPACTION"), "mock", null, true, false, false,
                false, 1, 1, null, null),
            "zh-CN");
    wait(baseline);
    wait(candidate);

    Map<String, Object> result = compare.compare(baseline, candidate);
    assertEquals("SINGLE_FACTOR_ATTRIBUTABLE", result.get("attributionVerdict"), result.toString());
    assertEquals(List.of("contextAndMemory"), result.get("changedDimensions"));
    assertTrue(((List<?>) result.get("missingSnapshotDimensions")).isEmpty());

    assertEquals(Boolean.TRUE, result.get("fullyAttributable"), "仅差压缩开关时必须完全可归因：" + result);
    @SuppressWarnings("unchecked")
    var warnings = (List<Object>) result.get("attributionWarnings");
    assertTrue(warnings.isEmpty(), "不应再出现证据不足告警：" + warnings);

    @SuppressWarnings("unchecked")
    var configDiff = (List<Map<String, Object>>) result.get("configDiff");
    var row =
        configDiff.stream()
            .filter(item -> "enableCompaction".equals(item.get("field")))
            .findFirst()
            .orElseThrow(() -> new AssertionError("缺少 enableCompaction 差异行：" + configDiff));
    assertEquals("ATTRIBUTABLE", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.TRUE, row.get("attributable"), row.toString());
    assertEquals("COMPLETE", row.get("evidenceStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("baselineApplied"), "关闭压缩的基准侧不得上报已生效：" + row);
    assertEquals(Boolean.TRUE, row.get("candidateApplied"), row.toString());
    assertEquals(row.get("baselineTotalCases"), row.get("baselineEvidencedCount"), row.toString());
    assertEquals(row.get("candidateTotalCases"), row.get("candidateEvidencedCount"), row.toString());
    assertEquals(row.get("candidateTotalCases"), row.get("comparedCases"), row.toString());
    assertEquals(row.get("comparedCases"), row.get("changedCases"), row.toString());

    @SuppressWarnings("unchecked")
    var caseDiff = (List<Map<String, Object>>) result.get("caseDiff");
    assertEquals(1, caseDiff.size(), caseDiff.toString());
    var caseRow = caseDiff.getFirst();
    assertEquals("KNOWN", caseRow.get("baselineEvidence"), caseRow.toString());
    assertEquals("KNOWN", caseRow.get("candidateEvidence"), caseRow.toString());
    assertEquals(Boolean.TRUE, caseRow.get("countedInAttribution"), caseRow.toString());
    assertEquals("CHANGED", caseRow.get("executionDiff"), caseRow.toString());
    assertEquals(
        Boolean.FALSE,
        ((dev.workbench.evaluation.EvalCompactionEvidence) caseRow.get("baselineCompaction"))
            .triggered(),
        caseRow.toString());
  }

  @Test
  void missingSnapshotDimensionsAreUnknownRatherThanGuessed() {
    Map<String, Object> baseline =
        Map.of(
            "modelMode", "mock",
            "modelConnectionId", "",
            "judgeModelConnectionId", "",
            "packIds", List.of("mini"),
            "enableMcp", false,
            "enableReflection", false,
            "enableCompaction", true,
            "enableLongTermMemory", true);
    var missingJudge = new java.util.LinkedHashMap<String, Object>(baseline);
    missingJudge.remove("judgeModelConnectionId");
    var candidate = new java.util.LinkedHashMap<String, Object>(baseline);
    candidate.put("enableCompaction", false);

    var attribution = EvalCompareService.configAttribution(missingJudge, candidate);
    assertEquals("UNKNOWN_UNRECORDED", attribution.verdict());
    assertTrue(attribution.missingDimensions().contains("model"));
  }

  @Test
  void wholeDimensionMissingOnBothSidesStillBlocksSingleFactor() {
    var baseline = fullSnapshot();
    var candidate = fullSnapshot();
    baseline.remove("enableMcp");
    baseline.remove("enableReflection");
    candidate.remove("enableMcp");
    candidate.remove("enableReflection");
    candidate.put("modelMode", "user");

    var hub =
        EvalCompareService.configAttribution(baseline, candidate, "HUB", "HUB");
    assertEquals("UNKNOWN_UNRECORDED", hub.verdict());
    assertTrue(hub.missingDimensions().contains("toolAndHookPolicy"));
    assertFalse(hub.changedDimensions().contains("toolAndHookPolicy"));
  }

  @Test
  void miniPromptDimensionIsTheOnlyWhitelistedNotApplicableDimension() {
    var baseline = fullSnapshot();
    var candidate = fullSnapshot();
    baseline.remove("packIds");
    candidate.remove("packIds");
    candidate.put("modelMode", "user");

    var mini = EvalCompareService.configAttribution(baseline, candidate, "MINI", "MINI");
    assertEquals("SINGLE_FACTOR_ATTRIBUTABLE", mini.verdict(), mini.toString());
    assertEquals(List.of("model"), mini.changedDimensions());
    assertTrue(mini.missingDimensions().isEmpty());
    assertEquals(List.of("promptAndSkills"), mini.notApplicableDimensions());

    var miniMissingModel = new java.util.LinkedHashMap<String, Object>(candidate);
    miniMissingModel.remove("modelMode");
    var unknown =
        EvalCompareService.configAttribution(baseline, miniMissingModel, "MINI", "MINI");
    assertEquals("UNKNOWN_UNRECORDED", unknown.verdict());
    assertTrue(unknown.missingDimensions().contains("model"));

    // 两参旧入口不携带实验类型：MINI 白名单不得被隐式触发。
    var legacy = EvalCompareService.configAttribution(baseline, candidate);
    assertEquals("UNKNOWN_UNRECORDED", legacy.verdict());
    assertTrue(legacy.missingDimensions().contains("promptAndSkills"));
  }

  @Test
  void completeSnapshotOnlyAllowsSingleFactorWhenExactlyOneDimensionChanges() {
    var baseline = fullSnapshot();
    var single = fullSnapshot();
    single.put("enableCompaction", false);
    assertEquals(
        "SINGLE_FACTOR_ATTRIBUTABLE",
        EvalCompareService.configAttribution(baseline, single, "HUB", "HUB").verdict());

    var confounded = new java.util.LinkedHashMap<String, Object>(single);
    confounded.put("enableMcp", true);
    assertEquals(
        "CONFOUNDED_MULTI_FACTOR",
        EvalCompareService.configAttribution(baseline, confounded, "HUB", "HUB").verdict());
  }

  private Map<String, Object> fullSnapshot() {
    var snapshot = new java.util.LinkedHashMap<String, Object>();
    snapshot.put("modelMode", "mock");
    snapshot.put("modelConnectionId", "");
    snapshot.put("judgeModelConnectionId", "");
    snapshot.put("packIds", List.of("mini"));
    snapshot.put("enableMcp", false);
    snapshot.put("enableReflection", false);
    snapshot.put("enableCompaction", true);
    snapshot.put("enableLongTermMemory", true);
    return snapshot;
  }

  private void wait(String id) {
    long deadline = System.nanoTime() + Duration.ofSeconds(60).toNanos();
    while (true) {
      String status = lab.detail(id).run().status();
      if (!status.equals("RUNNING") && !status.equals("QUEUED") && !status.equals("CANCELLING"))
        return;
      if (System.nanoTime() > deadline) fail("批次未结束：" + status);
      try {
        Thread.sleep(100);
      } catch (InterruptedException e) {
        Thread.currentThread().interrupt();
        fail("等待被中断");
      }
    }
  }
}
