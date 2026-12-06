package dev.workbench.evaluation;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.LinkedHashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * 压缩四元证据的 JSON 契约与读取侧缺字段语义。
 *
 * <p>持久化后 trace 会从 record 变成普通 Map：缺字段只能判 UNKNOWN，绝不能补成 false，否则历史记录会被
 * 误算成「未生效」并污染 A/B 归因。
 */
class EvalCompactionEvidenceTest {
  private static final ObjectMapper JSON = new ObjectMapper();

  @Test
  void serializesToTheFixedFourFieldShapeAndRoundTrips() throws Exception {
    var trace = new LinkedHashMap<String, Object>();
    trace.put(
        EvalCompactionEvidence.TRACE_KEY,
        new EvalCompactionEvidence(false, true, false, true));
    String text = JSON.writeValueAsString(trace);

    assertEquals(
        "{\"compaction\":{\"requested\":false,\"applicable\":true,\"effective\":false,"
            + "\"triggered\":true}}",
        text);

    // 不适用能力时 triggered 必须显式序列化为 null（未知），不能被省略或被补成 false。
    var notApplicableTrace = new LinkedHashMap<String, Object>();
    notApplicableTrace.put(
        EvalCompactionEvidence.TRACE_KEY, EvalCompactionEvidence.notApplicable(true));
    assertEquals(
        "{\"compaction\":{\"requested\":true,\"applicable\":false,\"effective\":false,"
            + "\"triggered\":null}}",
        JSON.writeValueAsString(notApplicableTrace));

    Map<String, Object> read =
        JSON.readValue(text, new TypeReference<Map<String, Object>>() {});
    var evidence =
        EvalCompactionEvidence.fromTraceValue(
            read.get(EvalCompactionEvidence.TRACE_KEY));
    assertEquals(Boolean.FALSE, evidence.requested());
    assertEquals(Boolean.TRUE, evidence.applicable());
    assertEquals(Boolean.FALSE, evidence.effective());
    assertEquals(Boolean.TRUE, evidence.triggered());
    assertEquals(EvalCompactionEvidence.KNOWN, evidence.evidenceStatus());
  }

  @Test
  void missingOrWrongTypedFieldsStayUnknownInsteadOfFalse() {
    var legacy = new LinkedHashMap<String, Object>();
    legacy.put("requested", true);
    var evidence = EvalCompactionEvidence.fromTraceValue(legacy);

    assertEquals(Boolean.TRUE, evidence.requested());
    assertNull(evidence.applicable());
    assertNull(evidence.effective());
    assertNull(evidence.triggered());
    assertEquals(EvalCompactionEvidence.UNKNOWN, evidence.evidenceStatus());

    var wrongType = new LinkedHashMap<String, Object>();
    wrongType.put("requested", "true");
    wrongType.put("applicable", 1);
    var wrong = EvalCompactionEvidence.fromTraceValue(wrongType);
    assertNull(wrong.requested());
    assertNull(wrong.applicable());
    assertEquals(EvalCompactionEvidence.UNKNOWN, wrong.evidenceStatus());

    assertNull(EvalCompactionEvidence.fromTraceValue(null), "无 trace 只能返回 null（未知）");
  }

  @Test
  void distinguishesNotApplicableFromUnknown() {
    var notApplicable = EvalCompactionEvidence.notApplicable(true);
    assertEquals(Boolean.FALSE, notApplicable.applicable());
    assertEquals(EvalCompactionEvidence.NOT_APPLICABLE, notApplicable.evidenceStatus());
    assertEquals(false, notApplicable.countedInAttribution());

    var unknown = EvalCompactionEvidence.unknown();
    assertEquals(EvalCompactionEvidence.UNKNOWN, unknown.evidenceStatus());
    assertEquals(false, unknown.countedInAttribution());
  }
}
