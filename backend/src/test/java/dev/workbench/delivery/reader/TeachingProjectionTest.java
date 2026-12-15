package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import dev.workbench.domain.RunSnapshot;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.*;
import java.util.*;
import org.junit.jupiter.api.Test;

class TeachingProjectionTest {
  private static final String A = "a".repeat(64), B = "b".repeat(64);

  private GatewayCheck commit(String before, String after) {
    return new GatewayCheck(
        "ATOMIC_WRITE_COMMIT",
        "",
        "PASS",
        "",
        1L,
        Map.of("beforeSha256", before, "afterSha256", after, "atomicReplace", true));
  }

  private ToolCallTrace trace(GatewayCheck... checks) {
    return new ToolCallTrace("", List.of(checks), "", false);
  }

  @Test
  void changeNeedsTwoValidVersionsAndSuccessfulCommit() {
    assertEquals("SAME", TeachingProjection.writeFacts(trace(commit(A, A)), true).get("change"));
    assertEquals("CHANGED", TeachingProjection.writeFacts(trace(commit(A, B)), true).get("change"));
    assertNull(TeachingProjection.writeFacts(trace(commit("?", B)), true).get("change"));
    assertNull(TeachingProjection.writeFacts(trace(commit(A, B)), false).get("change"));
    assertNull(
        TeachingProjection.writeFacts(trace(commit(A, B), commit(B, A)), true).get("change"));
  }

  @Test
  void conflictedObservationCannotProveChange() {
    var cas =
        new GatewayCheck(
            "CAS_VERSION_GUARD",
            "",
            "PASS",
            "",
            1L,
            Map.of("expectedVersion", B, "actualVersion", B));
    assertEquals(
        Map.of("conflictingEvidence", true),
        TeachingProjection.writeFacts(trace(commit(A, B), cas), true));
    assertEquals("UNKNOWN", TeachingProjection.effect("plugin_write_authorized_file"));
  }

  @Test
  void onlyParseKnownUniqueMatchingReadResults() {
    String json =
        """
        {"schemaVersion":2,"toolId":"WORKSPACE_READ","toolCallId":"r1","status":"SUCCEEDED","data":{"content":"hello"}}
        """;
    assertEquals("hello", TeachingProjection.excerpt(json, "r1"));
    assertNull(TeachingProjection.excerpt(json, "r2"));
    assertNull(TeachingProjection.excerpt(json.replace("2", "3"), "r1"));
    assertNull(TeachingProjection.excerpt(json + json, "r1"));
    assertNull(TeachingProjection.excerpt(json.replace("2,", "2,\"schemaVersion\":2,"), "r1"));
  }

  @Test
  void consumptionUsesOnlyExactBlockAndRevisionAndPreservesPartialCoverage() {
    UUID runId = UUID.randomUUID();
    String id = runId.toString();
    var snapshot = mock(RunSnapshot.class);
    when(snapshot.id()).thenReturn(runId);
    var facts = mock(RunReaderFacts.class);
    when(facts.run()).thenReturn(snapshot);
    when(facts.toolTraces()).thenReturn(Map.of());
    var input =
        new RecordView(
            "in",
            2,
            id,
            "plan",
            "node",
            "attempt",
            "agent",
            "main",
            "MODEL_CALL",
            "m",
            0,
            "INPUT",
            "PARTIAL",
            "JSON",
            "RECONSTRUCTED",
            "v1",
            20L,
            40L,
            null,
            "");
    var result =
        new RecordView(
            "res",
            1,
            id,
            "plan",
            "node",
            "attempt",
            "agent",
            "main",
            "TOOL_CALL",
            "t",
            -1,
            "RESULT",
            "COMPLETE",
            "JSON",
            "RECONSTRUCTED",
            "v1",
            20L,
            20L,
            null,
            "");
    when(facts.records()).thenReturn(List.of(input, result));
    when(facts.tools())
        .thenReturn(
            List.of(
                new ToolData(
                    "other",
                    id,
                    "COMPLETED",
                    "",
                    "",
                    "agent",
                    "write_untrusted",
                    "已写入",
                    null,
                    1L,
                    1,
                    null),
                new ToolData(
                    "t",
                    id,
                    "COMPLETED",
                    "",
                    "",
                    "agent",
                    "read_authorized_file",
                    "ok",
                    null,
                    1L,
                    1,
                    null)));
    var blocks =
        Map.of(
            "in#2",
            List.of(
                new BlockView(
                    "in",
                    2,
                    "target",
                    8,
                    3,
                    "tool",
                    "TOOL_RESULT",
                    null,
                    null,
                    "t",
                    null,
                    0L,
                    20L,
                    "PARTIAL")),
            "res#1",
            List.of(
                new BlockView(
                    "res",
                    1,
                    "src",
                    0,
                    0,
                    "tool",
                    "TOOL_RESULT",
                    null,
                    null,
                    "t",
                    null,
                    0L,
                    20L,
                    "COMPLETE")));
    var good =
        new LinkView(
            "edge", id, "res", 1, "src", "in", 2, "target", "RESULT_INCLUDED", "ref", "v1");
    var old =
        new LinkView("old", id, "res", 1, "src", "in", 1, "target", "RESULT_INCLUDED", "ref", "v1");
    var derived =
        new LinkView(
            "derived", id, "res", 1, "src", "in", 2, "target", "DERIVED_FROM", "ref", "v1");
    for (var links :
        List.of(List.of(good, old), List.of(derived), List.of(good, derived), List.of(old))) {
      when(facts.links()).thenReturn(links);
      var args = new HashMap<String, Object>();
      new TeachingProjection(facts, blocks).model(List.of(input), args);
      if (links.contains(good) == links.contains(derived)) {
        assertFalse(args.containsKey("consumed"));
        continue;
      }
      var items = (List<?>) args.get("consumed");
      assertEquals(1, items.size());
      var item = (Map<?, ?>) items.getFirst();
      assertEquals("act_tc_t", item.get("actionId"));
      assertEquals("8.3", item.get("position"));
      assertEquals("PARTIAL", item.get("coverage"));
      assertEquals(links.getFirst().kind(), item.get("kind"));
    }
  }
}
