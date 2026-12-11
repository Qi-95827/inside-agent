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
import java.util.List;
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
    assertEquals(3, list.size());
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
    assertEquals(
        "RECORDED",
        sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText(),
        "H1 在录制时真实开启：每次调用都有真实判定");
    assertTrue(sample.path("capabilityStates").path("vendorCacheHitTokens").isNull());
    // B7：分析节点经真实 ToolGateway 派发一次只读子分队，账本必须如实落一行。
    assertEquals(1, sample.path("capabilityStates").path("subagentLedgerEntries").asInt());
    assertTrue(sample.path("subagentLedger").isArray());
    assertEquals(1, sample.path("subagentLedger").size(), "本次运行必须恰好派发一次只读子分队");
    JsonNode ledgerRow = sample.path("subagentLedger").get(0);
    assertEquals(1, ledgerRow.path("depth").asInt());
    assertEquals("SUCCEEDED", ledgerRow.path("status").asText());
    assertTrue(ledgerRow.path("toolCalls").asInt() >= 1, "子分队必须真实调用过只读工具");
    assertTrue(ledgerRow.path("parentSavedTokensEst").asInt() > 0, "主窗估算减负必须来自真实工具正文");
    assertTrue(ledgerRow.path("subagentInputTokens").asInt() > 0);
    assertTrue(ledgerRow.path("subagentOutputTokens").asInt() > 0);
    assertTrue(ledgerRow.path("subagentCallId").asText().startsWith("sub_"), "子实例标识必须脱敏");
    assertTrue(ledgerRow.path("subagentCostMicros").isNull(), "未绑定费用账本时费用必须为 null，不得补 0");
    assertEquals(
        "UNREPORTED",
        sample.path("capabilityStates").path("cacheBillingSource").asText(),
        "模型没上报厂商缓存时账单来源必须诚实标未上报");
    String jitState = sample.path("capabilityStates").path("jitSkillIndex").asText();
    assertTrue(
        jitState.startsWith("RECORDED"),
        "有装配快照就不能标未记录，实际：" + jitState);
    assertTrue(sample.path("jit").path("cards").isArray());
    // 空索引必须与「有索引卡」区分：这些运行的定义未声明技能，采到的就是空索引。
    assertEquals(
        "RECORDED_EMPTY",
        jitState,
        "当前标本的定义没有声明技能，JIT 只能是「已记录但为空」");
    assertEquals(
        "RECORDED",
        sample.path("capabilityStates").path("prefixAnalysis").asText(),
        "账单 B 的前缀诊断必须来自真实 model_invocations 列");
    assertTrue(
        sample.path("prefix").path("prefixSha256").asText().matches("[0-9a-f]{64}"),
        "前缀摘要必须是真实 SHA-256，而不是占位串");
    assertTrue(sample.path("prefix").path("localPrefixHitRatio").isNumber());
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
  void hookBlockedSampleProvesWorkspaceScopePassedBeforeH1Denied() throws Exception {
    var body =
        mvc.perform(get("/api/samples/sample_79b_hook_blocked"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    JsonNode sample = json.readTree(body);
    JsonNode check = null;
    for (JsonNode candidate : sample.path("gatewayChecks")) {
      if ("DENY".equals(statusOf(candidate, "DECLARATIVE_SECURITY_HOOK"))) check = candidate;
    }
    assertNotNull(check, "标本必须含一次真实的 H1 DENY：" + sample.path("gatewayChecks"));
    assertEquals("PASS", statusOf(check, "PATH_WHITELIST"), "02 必须先真实通过，拒止不是范围问题");
    assertEquals("DENY", statusOf(check, "DECLARATIVE_SECURITY_HOOK"));
    assertFalse(check.path("actionStarted").asBoolean());
    assertEquals("SECURITY_HOOK_DENIED", check.path("resultErrorCode").asText());
    for (String skipped :
        List.of(
            "ARGUMENT_SCHEMA",
            "WRITE_BYTE_LIMIT",
            "CAS_VERSION_GUARD",
            "RISK_ASSESSMENT",
            "DYNAMIC_APPROVAL",
            "ATOMIC_WRITE_COMMIT")) {
      assertEquals("SKIP", statusOf(check, skipped), skipped + " 必须是上游拒止跳过");
    }
    assertEquals("NOT_EXECUTED", statusOf(check, "POST_WRITE_VERIFY"));
    // B3：before 快照在规则求值之前、after 在拒绝判定之后，两者必须真实跨过 evaluate。
    JsonNode hookGate = null;
    for (JsonNode item : check.path("checks"))
      if ("DECLARATIVE_SECURITY_HOOK".equals(item.path("gate").asText())) hookGate = item;
    assertNotNull(hookGate);
    JsonNode hookEvidence = hookGate.path("evidence");
    String before = hookEvidence.path("beforeWorkspaceSha256").asText(null);
    String after = hookEvidence.path("afterWorkspaceSha256").asText(null);
    assertNotNull(before, "B3 必须先取 before 工作区快照");
    assertNotNull(after, "B3 必须在拒绝判定之后取 after 工作区快照");
    assertTrue(before.matches("[0-9a-f]{64}"));
    assertTrue(after.matches("[0-9a-f]{64}"));
    assertEquals(before, after, "H1 拒止不落盘：前后快照必须一致");
    assertTrue(hookEvidence.path("snapshotSha256Match").asBoolean());
    assertEquals("pre_tool_call", hookEvidence.path("shortCircuitStage").asText());
    assertEquals("block-sensitive-env", hookEvidence.path("ruleId").asText());
    assertEquals("RECORDED", sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText());
    assertTrue(sample.path("artifacts").isEmpty(), "H1 拒止不得产生落盘产物");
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

  /** 逐门取状态；缺门返回空串，绝不默认成 PASS。 */
  private static String statusOf(JsonNode check, String gate) {
    for (JsonNode item : check.path("checks")) {
      if (gate.equals(item.path("gate").asText())) return item.path("status").asText();
    }
    return "";
  }

  private static String sha256(String value) throws Exception {
    return HexFormat.of()
        .formatHex(
            MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(StandardCharsets.UTF_8)));
  }
}
