package dev.workbench.evaluation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 压缩 A/B 逐题归因。
 *
 * <p>回归：旧实现里 Runner 无论 {@code enableCompaction} 真假都写死 {@code compactionApplied=true}，主对照只能做
 * 整批汇总，无法回答「哪些题真的被压缩影响」。现在归因只吃每题 trace 的
 * {@code compaction={requested,applicable,effective,triggered}} 四元证据：只有「有证据的适用题」才计入归因，
 * 证据缺失呈现 {@code UNKNOWN}，绝不补成 false。
 */
class EvalCompareCompactionEvidenceTest {
  private final EvalLabService lab = mock(EvalLabService.class);
  private final EvalCompareService service = new EvalCompareService(lab);

  @Test
  void attributesWhenSwitchActuallyChangesPerCaseExecution() {
    stub("run-a", false, List.of(trace(new EvalCompactionEvidence(false, true, false, false))));
    stub("run-b", true, List.of(trace(new EvalCompactionEvidence(true, true, true, true))));

    var compared = service.compare("run-a", "run-b");

    assertEquals(Boolean.TRUE, compared.get("fullyAttributable"), compared.toString());
    var row = configRow(compared);
    assertEquals("ATTRIBUTABLE", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.TRUE, row.get("attributable"), row.toString());
    assertEquals("COMPLETE", row.get("evidenceStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("baselineApplied"), row.toString());
    assertEquals(Boolean.TRUE, row.get("candidateApplied"), row.toString());
    assertEquals(0, row.get("baselineAppliedCount"), row.toString());
    assertEquals(1, row.get("baselineApplicableCount"), row.toString());
    assertEquals(1, row.get("baselineEvidencedCount"), row.toString());
    assertEquals(1, row.get("candidateTriggeredCount"), row.toString());
    assertEquals(1, row.get("comparedCases"), row.toString());
    assertEquals(1, row.get("changedCases"), row.toString());

    var caseRow = caseRow(compared);
    assertEquals("CHANGED", caseRow.get("executionDiff"), caseRow.toString());
    assertEquals(Boolean.TRUE, caseRow.get("countedInAttribution"), caseRow.toString());
    assertEquals("KNOWN", caseRow.get("baselineEvidence"), caseRow.toString());
    assertEquals("KNOWN", caseRow.get("candidateEvidence"), caseRow.toString());
    var baseline = (EvalCompactionEvidence) caseRow.get("baselineCompaction");
    assertEquals(Boolean.FALSE, baseline.requested(), caseRow.toString());
    assertEquals(Boolean.TRUE, baseline.applicable(), caseRow.toString());
    assertEquals(Boolean.FALSE, baseline.effective(), caseRow.toString());
    assertEquals(Boolean.FALSE, baseline.triggered(), caseRow.toString());
    var candidate = (EvalCompactionEvidence) caseRow.get("candidateCompaction");
    assertEquals(Boolean.TRUE, candidate.requested(), caseRow.toString());
    assertEquals(Boolean.TRUE, candidate.triggered(), caseRow.toString());
    // 历史原始分对比必须保留。
    assertEquals(100.0, ((Number) caseRow.get("baselineScore")).doubleValue(), 0.0001);
    assertEquals(100.0, ((Number) caseRow.get("candidateScore")).doubleValue(), 0.0001);
  }

  @Test
  void marksNotAppliedWhenBothSidesExecuteIdentically() {
    // 候选侧请求 true 但执行器没有真正下推：effective 仍为 false，两侧行为完全相同。
    stub("run-a", false, List.of(trace(new EvalCompactionEvidence(false, true, false, false))));
    stub("run-b", true, List.of(trace(new EvalCompactionEvidence(true, true, false, false))));

    var compared = service.compare("run-a", "run-b");

    assertEquals(Boolean.FALSE, compared.get("fullyAttributable"), compared.toString());
    var row = configRow(compared);
    assertEquals("NOT_APPLIED", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("attributable"), row.toString());
    assertEquals(0, row.get("changedCases"), row.toString());
    assertTrue(String.valueOf(row.get("note")).contains("实际执行行为完全相同"), row.toString());
    assertEquals("SAME", caseRow(compared).get("executionDiff"), compared.toString());
  }

  @Test
  void keepsUnknownWhenOneSideHasNoPerCaseEvidence() {
    stub("run-a", false, List.of(trace(new EvalCompactionEvidence(false, true, false, false))));
    // 候选侧只有历史痕迹：没有 compaction 四元字段，只能判 UNKNOWN。
    stub(
        "run-b",
        true,
        List.of(Map.of("category", "CONTEXT_COMPACTION", "sampleId", "s1")));

    var compared = service.compare("run-a", "run-b");

    assertEquals(Boolean.FALSE, compared.get("fullyAttributable"), compared.toString());
    var row = configRow(compared);
    assertEquals("INSUFFICIENT_EVIDENCE", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("attributable"), row.toString());
    assertEquals("PARTIAL", row.get("evidenceStatus"), row.toString());
    assertEquals(0, row.get("candidateEvidencedCount"), row.toString());
    assertTrue(String.valueOf(row.get("note")).contains("缺少逐题压缩证据"), row.toString());

    var caseRow = caseRow(compared);
    assertEquals("UNKNOWN", caseRow.get("candidateEvidence"), caseRow.toString());
    assertEquals(Boolean.FALSE, caseRow.get("countedInAttribution"), caseRow.toString());
    assertEquals("UNKNOWN", caseRow.get("executionDiff"), caseRow.toString());
    var candidate = (EvalCompactionEvidence) caseRow.get("candidateCompaction");
    assertNotNull(candidate, caseRow.toString());
    assertNull(candidate.requested(), caseRow.toString());
    assertNull(candidate.applicable(), caseRow.toString());
    assertNull(candidate.effective(), caseRow.toString());
    assertNull(candidate.triggered(), caseRow.toString());
    assertEquals("KNOWN", caseRow.get("baselineEvidence"), caseRow.toString());

    @SuppressWarnings("unchecked")
    var warnings = (List<String>) compared.get("attributionWarnings");
    assertEquals(1, warnings.size(), warnings.toString());
    assertTrue(warnings.getFirst().contains("缺少逐题压缩证据"), warnings.toString());
  }

  @Test
  void excludesCategoriesThatDoNotApplyCompaction() {
    stub("run-a", false, List.of(trace(new EvalCompactionEvidence(false, false, false, null))));
    stub("run-b", true, List.of(trace(new EvalCompactionEvidence(true, false, false, null))));

    var compared = service.compare("run-a", "run-b");

    assertEquals(Boolean.FALSE, compared.get("fullyAttributable"), compared.toString());
    var row = configRow(compared);
    assertEquals("NOT_APPLICABLE", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("attributable"), row.toString());
    assertEquals("NOT_APPLICABLE", row.get("evidenceStatus"), row.toString());
    assertEquals(0, row.get("baselineApplicableCount"), row.toString());
    assertEquals(0, row.get("comparedCases"), row.toString());
    assertTrue(String.valueOf(row.get("note")).contains("不测量上下文压缩"), row.toString());

    var caseRow = caseRow(compared);
    assertEquals("NOT_APPLICABLE", caseRow.get("baselineEvidence"), caseRow.toString());
    assertEquals("NOT_APPLICABLE", caseRow.get("candidateEvidence"), caseRow.toString());
    assertEquals(Boolean.FALSE, caseRow.get("countedInAttribution"), caseRow.toString());
  }

  @Test
  void countsOnlyEvidencedApplicableCasesWhenCoverageIsPartial() {
    stub(
        "run-a",
        false,
        List.of(
            trace(new EvalCompactionEvidence(false, true, false, false)),
            Map.of("compaction", new EvalCompactionEvidence(false, true, false, false))));
    stub(
        "run-b",
        true,
        List.of(
            trace(new EvalCompactionEvidence(true, true, true, true)),
            Map.of("compaction", new EvalCompactionEvidence(true, true, null, null))));

    var compared = service.compare("run-a", "run-b");

    var row = configRow(compared);
    assertEquals("PARTIAL", row.get("evidenceStatus"), row.toString());
    assertEquals("INSUFFICIENT_EVIDENCE", row.get("attributionStatus"), row.toString());
    assertEquals(2, row.get("candidateApplicableCount"), row.toString());
    assertEquals(1, row.get("candidateEvidencedCount"), row.toString());
    // 只有唯一成对且四元齐全的题参与比较，证据不全的题不得计入归因。
    assertEquals(1, row.get("comparedCases"), row.toString());
    assertEquals(1, row.get("changedCases"), row.toString());

    var rows = caseRows(compared);
    assertEquals(2, rows.size(), rows.toString());
    long counted =
        rows.stream().filter(item -> Boolean.TRUE.equals(item.get("countedInAttribution"))).count();
    assertEquals(1, counted, rows.toString());
  }

  @Test
  void showsUnknownForOneSidedSamplesWithoutEvidence() {
    stub("run-a", false, List.of(trace(new EvalCompactionEvidence(false, true, false, false))));
    stub("run-b", true, List.of());

    var compared = service.compare("run-a", "run-b");
    var rows = caseRows(compared);

    assertEquals(1, rows.size(), rows.toString());
    var row = rows.getFirst();
    assertEquals("UNKNOWN", row.get("candidateEvidence"), row.toString());
    assertEquals("KNOWN", row.get("baselineEvidence"), row.toString());
    assertEquals(Boolean.FALSE, row.get("countedInAttribution"), row.toString());
    assertNull(
        ((EvalCompactionEvidence) row.get("candidateCompaction")).effective(), row.toString());
  }

  @Test
  void readsPersistedJsonTraceMapsAsEvidence() throws Exception {
    // 数据库快照里 compaction 已从 record 变成普通 Map：比较侧必须仍能还原四元证据。
    var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
    var baselineTrace =
        mapper.readValue(
            "{\"compaction\":{\"requested\":false,\"applicable\":true,\"effective\":false,"
                + "\"triggered\":false}}",
            new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
    var candidateTrace =
        mapper.readValue(
            "{\"compaction\":{\"requested\":true,\"applicable\":true,\"effective\":true,"
                + "\"triggered\":true}}",
            new com.fasterxml.jackson.core.type.TypeReference<Map<String, Object>>() {});
    stub("run-a", false, List.of(baselineTrace));
    stub("run-b", true, List.of(candidateTrace));

    var compared = service.compare("run-a", "run-b");

    var row = configRow(compared);
    assertEquals("COMPLETE", row.get("evidenceStatus"), row.toString());
    assertEquals("ATTRIBUTABLE", row.get("attributionStatus"), row.toString());
    var caseRow = caseRow(compared);
    assertEquals(Boolean.TRUE, caseRow.get("countedInAttribution"), caseRow.toString());
    assertEquals("CHANGED", caseRow.get("executionDiff"), caseRow.toString());
  }

  @Test
  void contradictoryRepeatBlocksFullAttributionWhileKeepingConsistentCaseDiff() {
    // repeatK=2：题 X 在候选侧两次重复的四元证据各自完整但 triggered 矛盾（false vs true）；
    // 题 Y 两侧两次重复各自一致且随开关改变。批次级绝不能在报告 X=UNKNOWN 的同时宣称 ATTRIBUTABLE。
    stubRepeat(
        "run-a",
        false,
        2,
        List.of(
            traceOf("case-x", new EvalCompactionEvidence(false, true, false, false)),
            traceOf("case-x", new EvalCompactionEvidence(false, true, false, false)),
            traceOf("case-y", new EvalCompactionEvidence(false, true, false, false)),
            traceOf("case-y", new EvalCompactionEvidence(false, true, false, false))));
    stubRepeat(
        "run-b",
        true,
        2,
        List.of(
            traceOf("case-x", new EvalCompactionEvidence(true, true, true, false)),
            traceOf("case-x", new EvalCompactionEvidence(true, true, true, true)),
            traceOf("case-y", new EvalCompactionEvidence(true, true, true, true)),
            traceOf("case-y", new EvalCompactionEvidence(true, true, true, true))));

    var compared = service.compare("run-a", "run-b");

    assertEquals(Boolean.FALSE, compared.get("fullyAttributable"), compared.toString());
    var row = configRow(compared);
    assertEquals("PARTIAL", row.get("evidenceStatus"), row.toString());
    assertEquals("INSUFFICIENT_EVIDENCE", row.get("attributionStatus"), row.toString());
    assertEquals(Boolean.FALSE, row.get("attributable"), row.toString());
    assertEquals(2, row.get("baselineTotalCases"), row.toString());
    assertEquals(2, row.get("baselineEvidencedCount"), row.toString());
    assertEquals(2, row.get("candidateTotalCases"), row.toString());
    assertEquals(2, row.get("candidateApplicableCount"), row.toString());
    assertEquals(1, row.get("candidateEvidencedCount"), row.toString());
    assertEquals(1, row.get("comparedCases"), row.toString());
    assertEquals(1, row.get("changedCases"), row.toString());

    var rows = caseRows(compared);
    assertEquals(2, rows.size(), rows.toString());
    var rowX =
        rows.stream()
            .filter(item -> "case-x".equals(item.get("sampleId")))
            .findFirst()
            .orElseThrow();
    var rowY =
        rows.stream()
            .filter(item -> "case-y".equals(item.get("sampleId")))
            .findFirst()
            .orElseThrow();
    assertEquals("KNOWN", rowX.get("baselineEvidence"), rowX.toString());
    assertEquals("UNKNOWN", rowX.get("candidateEvidence"), rowX.toString());
    assertEquals("UNKNOWN", rowX.get("executionDiff"), rowX.toString());
    assertEquals(Boolean.FALSE, rowX.get("countedInAttribution"), rowX.toString());

    assertEquals("KNOWN", rowY.get("baselineEvidence"), rowY.toString());
    assertEquals("KNOWN", rowY.get("candidateEvidence"), rowY.toString());
    assertEquals("CHANGED", rowY.get("executionDiff"), rowY.toString());
    assertEquals(Boolean.TRUE, rowY.get("countedInAttribution"), rowY.toString());
  }

  // ───────────────────────────── 夹具 ─────────────────────────────

  /** 带稳定题目主键的 trace，便于两侧同名题配对。 */
  private static Map<String, Object> trace(EvalCompactionEvidence evidence) {
    return traceOf("s1", evidence);
  }

  private static Map<String, Object> traceOf(String sampleId, EvalCompactionEvidence evidence) {
    var trace = new LinkedHashMap<String, Object>();
    trace.put(EvalCompactionEvidence.TRACE_KEY, evidence);
    trace.put("category", "CONTEXT_COMPACTION");
    trace.put("sampleId", sampleId);
    return trace;
  }

  private void stub(String id, boolean compaction, List<Map<String, Object>> traces) {
    stubRepeat(id, compaction, 1, traces);
  }

  private void stubRepeat(
      String id, boolean compaction, int repeatK, List<Map<String, Object>> traces) {
    var cfg = config(compaction);
    cfg.put("repeatK", repeatK);
    when(lab.detail(id)).thenReturn(detail(id, cfg, traces));
  }

  private static Map<String, Object> config(boolean compaction) {
    var config = new LinkedHashMap<String, Object>();
    config.put("enableCompaction", compaction);
    config.put("repeatK", 1);
    return config;
  }

  private static Map<String, Object> configRow(Map<String, Object> compared) {
    @SuppressWarnings("unchecked")
    var diffs = (List<Map<String, Object>>) compared.get("configDiff");
    return diffs.stream()
        .filter(row -> "enableCompaction".equals(row.get("field")))
        .findFirst()
        .orElseThrow(() -> new AssertionError("缺少 enableCompaction 差异行：" + diffs));
  }

  private static Map<String, Object> caseRow(Map<String, Object> compared) {
    return caseRows(compared).getFirst();
  }

  private static List<Map<String, Object>> caseRows(Map<String, Object> compared) {
    @SuppressWarnings("unchecked")
    var rows = (List<Map<String, Object>>) compared.get("caseDiff");
    return rows;
  }

  private static EvalLabService.Detail detail(
      String id, Map<String, Object> config, List<Map<String, Object>> traces) {
    var run =
        new EvalLabService.RunView(
            id,
            "COMPLETED",
            "MINI",
            "mini",
            List.of("CONTEXT_COMPACTION"),
            config,
            Map.of(
                "overall",
                Map.of("passRate", 1.0, "score", 100.0, "total", 1, "passed", 1, "avgCostUsd", 0.0),
                "categories",
                Map.of(
                    "CONTEXT_COMPACTION",
                    Map.of("score", 100.0, "passRate", 1.0, "total", 1))),
            false,
            0.0,
            100,
            50L,
            null,
            "zh-CN",
            "2026-01-01T00:00:00Z",
            "2026-01-01T00:00:00Z",
            "2026-01-01T00:00:01Z");
    var samples = new ArrayList<EvalLabService.CaseView>();
    for (int index = 0; index < traces.size(); index += 1) {
      var trace = traces.get(index);
      samples.add(
          new EvalLabService.CaseView(
              id + "-c" + (index + 1),
              "CONTEXT_COMPACTION",
              String.valueOf(trace.getOrDefault("sampleId", "s" + (index + 1))),
              "样例",
              "Sample",
              "mini",
              1,
              null,
              true,
              1.0,
              null,
              Map.of(),
              List.of(),
              Map.of(),
              trace,
              "",
              50L,
              50,
              50,
              0.0,
              "2026-01-01T00:00:01Z"));
    }
    return new EvalLabService.Detail(run, List.copyOf(samples));
  }
}
