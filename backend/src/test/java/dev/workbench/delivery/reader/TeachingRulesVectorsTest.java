package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.delivery.reader.TeachingRules.CheckObservation;
import dev.workbench.delivery.reader.TeachingRules.WriteObservation;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 20 条合成判定向量与设计基线字节一致，并全部调用生产同一组纯规则函数。 */
class TeachingRulesVectorsTest {
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final String RESOURCE = "/teaching/教学判定向量.json";

  @Test
  void resourceMatchesDesignBaseline() throws Exception {
    byte[] design = Files.readAllBytes(Path.of("docs", "详细设计", "InsideAgent_2.2", "教学判定向量.json"));
    try (InputStream in = getClass().getResourceAsStream(RESOURCE)) {
      assertNotNull(in);
      assertArrayEquals(design, in.readAllBytes());
    }
  }

  @Test
  void allTwentyVectorsMatch() throws Exception {
    JsonNode root;
    try (InputStream in = getClass().getResourceAsStream(RESOURCE)) {
      assertNotNull(in);
      root = JSON.readTree(in);
    }
    assertEquals("ia.teaching.vectors/1", root.path("schema").asText());
    var cases = root.path("cases");
    assertEquals(20, cases.size());
    var seenKinds = new java.util.LinkedHashMap<String, Integer>();
    for (var testCase : cases) {
      String id = testCase.path("id").asText();
      String kind = testCase.path("kind").asText();
      seenKinds.merge(kind, 1, Integer::sum);
      JsonNode input = testCase.path("input");
      JsonNode expect = testCase.path("expect");
      switch (kind) {
        case "VERIFY" -> {
          var checks = new ArrayList<CheckObservation>();
          for (var row : input.path("checks")) {
            checks.add(new CheckObservation(row.get(0).asText(), row.get(1).asText(), row.get(2).asText()));
          }
          var result = TeachingRules.verify(input.path("target").asText(), checks);
          assertEquals(expect.path("truth").asText(), result.truth().name(), id);
          assertEquals(expect.path("why").asText(), result.why(), id);
          String expectedChoice = expect.path("choice").isNull() ? null : expect.path("choice").asText();
          assertEquals(expectedChoice, result.choice() == null ? null : result.choice().name(), id);
        }
        case "WRITE" -> {
          var writes = new ArrayList<WriteObservation>();
          for (var row : input.path("writes")) {
            String before = row.get(1).isNull() ? null : row.get(1).asText();
            String after = row.get(2).isNull() ? null : row.get(2).asText();
            writes.add(
                new WriteObservation(
                    row.get(0).asText(), true, true, before != null && after != null, before, after, false));
          }
          var result = TeachingRules.summarizeWrites(writes);
          var counts = expect.path("counts");
          assertEquals(counts.get(0).asInt(), result.successful(), id);
          assertEquals(counts.get(1).asInt(), result.changed(), id);
          assertEquals(counts.get(2).asInt(), result.same(), id);
          assertEquals(counts.get(3).asInt(), result.incomparable(), id);
          assertEquals(expect.path("canAskTotal").asBoolean(), result.canAskTotal(), id);
        }
        case "ORIGIN" -> {
          Integer inputOrdinal =
              input.path("inputOrdinal").isNull() ? null : input.path("inputOrdinal").asInt();
          Integer outputOrdinal =
              input.path("outputOrdinal").isNull() ? null : input.path("outputOrdinal").asInt();
          var result =
              TeachingRules.origin(
                  inputOrdinal, input.path("uniqueBinding").asBoolean(), outputOrdinal);
          assertEquals(expect.path("relation").asText(), result.relation().name(), id);
          assertEquals(expect.path("dispatch").asText(), result.dispatch().name(), id);
        }
        case "RANK" -> {
          var eligible = new ArrayList<String>();
          for (var key : input.path("eligible")) eligible.add(key.asText());
          assertEquals(expect.path("first").asText(), TeachingRules.rankFirst(eligible), id);
        }
        default -> fail("未知向量类别: " + kind);
      }
    }
    assertEquals(7, seenKinds.get("VERIFY"));
    assertEquals(4, seenKinds.get("WRITE"));
    assertEquals(5, seenKinds.get("ORIGIN"));
    assertEquals(4, seenKinds.get("RANK"));
  }
}
