package dev.workbench.sample;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;

/**
 * B6：0-Key 可追溯只读标本。
 *
 * <p>断言三件事：① 标本带完整 {@code provenance} 且 M4 未上线字段诚实置空/未启用；
 * ② 三个只读端点不写库、不创建任务、不产生模型调用；③ 文件柜原文与声明的 SHA-256 一致。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:recorded_samples;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-recorded-samples",
      "workbench.retention.enabled=false"
    })
class RecordedSampleIntegrationTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired JdbcTemplate db;

  @Test
  void listReturnsTwoReadOnlySamplesWithProvenance() throws Exception {
    var body =
        mvc.perform(get("/api/samples"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    JsonNode list = json.readTree(body);
    assertEquals(2, list.size());
    for (JsonNode item : list) {
      assertTrue(item.path("readOnlySample").asBoolean());
      JsonNode provenance = item.path("provenance");
      assertFalse(provenance.path("recordedAt").asText().isBlank());
      assertTrue(provenance.path("appGitSha").asText().matches("[0-9a-f]{7,40}"));
      assertEquals("REAL_ENGINE_CAPTURE", provenance.path("captureMode").asText());
      assertTrue(provenance.path("enabledCapabilities").size() > 0);
    }
  }

  @Test
  void detailHonestlyDeclaresM4CapabilitiesAndIsZeroWrite() throws Exception {
    long tasksBefore = count("tasks");
    long runsBefore = count("runs");
    long invocationsBefore = count("model_invocations");

    var body =
        mvc.perform(get("/api/samples/sample_84f_bubble_sort"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    JsonNode sample = json.readTree(body);
    assertTrue(sample.path("readOnlySample").asBoolean());
    assertEquals("NOT_ENABLED", sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText());
    assertTrue(sample.path("capabilityStates").path("vendorCacheHitTokens").isNull());
    assertTrue(sample.path("capabilityStates").path("subagentLedgerEntries").isNull());
    assertEquals(4, sample.path("plan").path("nodes").size());
    assertTrue(sample.path("gatewayChecks").size() > 0);

    // 只读标本：不写库、不创建任务、不产生任何模型调用。
    assertEquals(tasksBefore, count("tasks"));
    assertEquals(runsBefore, count("runs"));
    assertEquals(invocationsBefore, count("model_invocations"));
  }

  @Test
  void pathBlockedSampleRecordsRealDenyWithoutSideEffect() throws Exception {
    var body =
        mvc.perform(get("/api/samples/sample_79b_path_blocked"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    JsonNode sample = json.readTree(body);
    JsonNode check = sample.path("gatewayChecks").get(0);
    assertFalse(check.path("actionStarted").asBoolean());
    JsonNode pathGate = null;
    for (JsonNode item : check.path("checks")) {
      if ("PATH_WHITELIST".equals(item.path("gate").asText())) pathGate = item;
    }
    assertNotNull(pathGate);
    assertEquals("DENY", pathGate.path("status").asText());
    // 现行内核的拒绝文案是通用「文件不在授权范围内」，不含具体路径；目标路径在真实入参里单独记录。
    assertEquals(".env.secret", check.path("targetPaths").get(0).asText());
    assertFalse(pathGate.path("detail").asText().isBlank());
    assertTrue(sample.path("permissionFunnel").size() >= 4);
  }

  @Test
  void artifactContentMatchesDeclaredSha256() throws Exception {
    var sample =
        json.readTree(
            mvc.perform(get("/api/samples/sample_84f_bubble_sort"))
                .andReturn()
                .getResponse()
                .getContentAsString(StandardCharsets.UTF_8));
    String declared = sample.path("artifacts").path("demo/sort.js").path("sha256").asText();
    var response =
        mvc.perform(get("/api/samples/sample_84f_bubble_sort/artifacts/demo/sort.js"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse();
    String content = response.getContentAsString(StandardCharsets.UTF_8);
    assertTrue(content.contains("function bubbleSort"));
    assertEquals(declared, sha256(content));
    assertEquals("text/javascript", response.getContentType());
  }

  @Test
  void unknownSampleAndArtifactReturn404() throws Exception {
    mvc.perform(get("/api/samples/sample_unknown")).andExpect(status().isNotFound());
    mvc.perform(get("/api/samples/sample_84f_bubble_sort/artifacts/not-there.txt"))
        .andExpect(status().isNotFound());
  }

  private long count(String table) {
    Long value = db.queryForObject("select count(*) from " + table, Long.class);
    return value == null ? 0 : value;
  }

  private static String sha256(String value) throws Exception {
    return HexFormat.of()
        .formatHex(
            MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8)));
  }
}
