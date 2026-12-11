package dev.workbench.sample;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/**
 * 录制标本与现行执行内核的可复现一致性校核。
 *
 * <p>标本是在无模型密钥环境下落库的脱敏录制件，因此这里不重跑真实网络调用，而是把「标本里记录的门序与拒止分支」
 * 与仓内现行的 {@code ToolGateway} 源码逐项对齐：只要内核门序或路径拒止短路分支发生变化，本测试立即失败，
 * 提醒重新录制标本，而不是让标本悄悄变成过期文档。
 */
class RecordedSampleConsistencyTest {
  private static final Path GATEWAY =
      Path.of("backend/src/main/java/dev/workbench/framework/tool/ToolGateway.java");

  private final ObjectMapper json = new ObjectMapper();

  @Test
  void recordedSuccessGateOrderMatchesCurrentGatewaySourceOrder() throws Exception {
    List<String> sourceOrder = gatewayCheckOrder();
    assertTrue(sourceOrder.containsAll(List.of("OWNERSHIP_AND_SCOPE", "TOOL_REGISTRY_GRANT")));

    JsonNode sample = sample("sample_84f_bubble_sort");
    List<String> recorded = gateNames(sample.path("gatewayChecks").get(0));
    assertTrue(
        indexOf(sourceOrder, "PATH_WHITELIST") < indexOf(sourceOrder, "ARGUMENT_SCHEMA"),
        "M2 内核路径校验先于参数 Schema；标本必须按真实门序记录");
    assertTrue(
        indexOf(recorded, "PATH_WHITELIST") < indexOf(recorded, "ARGUMENT_SCHEMA"),
        "标本门序必须与现行内核一致");
    // 源码中 CANCEL_STATE 同时出现在「前置失败 SKIP」与「通过 PASS」两个分支，不能用首次出现位置做全序列比较；
    // 这里逐项确认标本记录的门都由现行内核真实产出，并单独锁定可证明的先后关系。
    for (String gate : recorded) {
      assertTrue(
          sourceOrder.contains(gate) || isFutureGate(gate),
          "标本记录了现行内核不存在的门：" + gate);
    }
    assertTrue(
        indexOf(sourceOrder, "RISK_ASSESSMENT") < indexOf(sourceOrder, "DYNAMIC_APPROVAL"),
        "风险分级必须先于动态审批");
    assertTrue(
        indexOf(recorded, "RISK_ASSESSMENT") < indexOf(recorded, "DYNAMIC_APPROVAL"),
        "标本同样保持风险分级先于动态审批");
    assertEquals("PASS", statusOf(sample.path("gatewayChecks").get(0), "PATH_WHITELIST"));
    assertTrue(sample.path("gatewayChecks").get(0).path("actionStarted").asBoolean());
  }

  @Test
  void recordedPathBlockedBranchMatchesCurrentGatewaySourceShortCircuit() throws Exception {
    JsonNode sample = sample("sample_79b_path_blocked");
    JsonNode check = sample.path("gatewayChecks").get(0);
    assertFalse(
        check.path("actionStarted").asBoolean(), "路径拒止必须发生在动作开始之前，零落盘");
    assertEquals("DENY", statusOf(check, "PATH_WHITELIST"));
    assertTrue(
        indexOf(gateNames(check), "CANCEL_STATE") < indexOf(gateNames(check), "PATH_WHITELIST"),
        "前置取消检查必须真实执行于 02 路径门之前，路径拒绝后仍保持 PASS");
    assertEquals("PASS", statusOf(check, "CANCEL_STATE"));
    // 现行内核在前置门失败后立即短路，不会为未到达的门补写记录；旧标本里的 NOT_RECORDED 是人工占位，
    // 真实录制允许该门缺席，但一旦出现就必须诚实标为未记录。
    String risk = statusOf(check, "RISK_ASSESSMENT");
    assertTrue(
        risk.isEmpty() || "NOT_RECORDED".equals(risk) || "SKIP".equals(risk),
        "路径拒止后风险分级必须未到达、显式未记录或短路跳过，实际：" + risk);
    // 现行源码在进入 01 之前先执行前置 CANCEL_STATE 并记录真实 PASS；路径拒绝分支不再伪造 SKIP。
    String source = gatewaySource();
    Matcher denyBranch =
        Pattern.compile("\"PATH_WHITELIST\"[\\s\\S]{0,400}?\"DENY\"", Pattern.DOTALL)
            .matcher(source);
    assertTrue(denyBranch.find(), "未找到 PATH_WHITELIST 的 DENY 分支，内核门序可能已变更");
    Matcher preCancel =
        Pattern.compile("\"CANCEL_STATE\", \"取消与暂停检查\", \"PASS\"", Pattern.DOTALL)
            .matcher(source);
    assertTrue(preCancel.find(), "前置 CANCEL_STATE 必须在 01 之前真实记录 PASS");
    assertTrue(preCancel.start() < denyBranch.start(), "CANCEL_STATE PASS 必须先于路径拒绝记录");
    assertEquals(
        "NOT_RECORDED",
        sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText(),
        "路径拒止在 02 短路：H1 虽已启用但根本没走到，必须如实记为未记录");
  }

  /**
   * H1 拒止标本：工作区门先真实通过，再由声明式 Hook 短路，后续门如实跳过。
   *
   * <p>与 {@code sample_79b_path_blocked} 的分工必须一刀两断：那份的拒止来自 02 工作区范围，
   * 这份来自安全规则集；任何用范围拒止冒充 Hook 拒止的标本都会在这里失败。
   */
  @Test
  void recordedHookBlockedSampleSeparatesScopeFromSecurityRule() throws Exception {
    JsonNode sample = sample("sample_79b_hook_blocked");
    JsonNode check = null;
    for (JsonNode candidate : sample.path("gatewayChecks")) {
      if ("DENY".equals(statusOf(candidate, "DECLARATIVE_SECURITY_HOOK"))) check = candidate;
    }
    assertNotNull(check, "缺少真实的 H1 DENY 判定");
    assertEquals("PASS", statusOf(check, "PATH_WHITELIST"), "02 工作区门必须先真实通过");
    assertEquals("SECURITY_HOOK_DENIED", check.path("resultErrorCode").asText());
    assertFalse(check.path("actionStarted").asBoolean());
    assertTrue(
        indexOf(gateNames(check), "PATH_WHITELIST")
            < indexOf(gateNames(check), "DECLARATIVE_SECURITY_HOOK"),
        "H1 必须记录在 02 之后");
    assertTrue(
        indexOf(gateNames(check), "DECLARATIVE_SECURITY_HOOK")
            < indexOf(gateNames(check), "ARGUMENT_SCHEMA"),
        "H1 必须记录在 03 之前");
    // B3：before/after 快照必须真实跨越 evaluate（取快照 → 求值 → 再取快照）。
    JsonNode hookGate = null;
    for (JsonNode item : check.path("checks"))
      if ("DECLARATIVE_SECURITY_HOOK".equals(item.path("gate").asText())) hookGate = item;
    assertNotNull(hookGate);
    JsonNode evidence = hookGate.path("evidence");
    String before = evidence.path("beforeWorkspaceSha256").asText(null);
    String after = evidence.path("afterWorkspaceSha256").asText(null);
    assertNotNull(before, "B3 缺少 before 快照");
    assertNotNull(after, "B3 缺少 after 快照");
    assertEquals(before, after, "H1 拒止不落盘：前后快照必须一致");
    assertTrue(evidence.path("snapshotSha256Match").asBoolean());
    assertEquals("pre_tool_call", evidence.path("shortCircuitStage").asText());
    assertEquals("RECORDED", sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText());
    assertTrue(sample.path("artifacts").isEmpty(), "H1 拒止不得产生任何落盘产物");
  }

  @Test
  void recordedSuccessSampleContainsRealReadOnlySubagentDispatch() throws Exception {
    JsonNode sample = sample("sample_84f_bubble_sort");
    JsonNode delegate = null;
    for (JsonNode check : sample.path("gatewayChecks"))
      if ("delegate_readonly_explore".equals(check.path("toolName").asText())) delegate = check;
    assertNotNull(delegate, "成功标本必须包含一次经真实 ToolGateway 的只读子分队派发");
    assertEquals("READ", delegate.path("effect").asText(), "派发工具必须是只读效果");
    assertEquals("SUCCESS", delegate.path("resultStatus").asText());
    assertTrue(delegate.path("actionStarted").asBoolean());
    assertEquals("PASS", statusOf(delegate, "TOOL_REGISTRY_GRANT"), "派发必须命中节点授权工具集");
    assertEquals("SKIP", statusOf(delegate, "PATH_WHITELIST"), "派发工具没有路径参数，白名单不适用");

    JsonNode ledger = sample.path("subagentLedger");
    assertEquals(1, ledger.size());
    var row = ledger.get(0);
    assertEquals(1, row.path("depth").asInt(), "子分队深度必须封顶为 1");
    assertEquals("SUCCEEDED", row.path("status").asText());
    assertTrue(row.path("toolCalls").asInt() >= 1);
    assertTrue(row.path("parentSavedTokensEst").asInt() > 0);
    assertTrue(row.path("subagentInputTokens").asInt() > 0);
    assertTrue(row.path("subagentOutputTokens").asInt() > 0);
    assertTrue(row.path("subagentCostMicros").isNull(), "没有费用账本时费用保持 null");
    assertEquals(1, sample.path("capabilityStates").path("subagentLedgerEntries").asInt());
  }

  private JsonNode sample(String sampleId) throws Exception {
    return json.readTree(
        Path.of("backend/src/main/resources/samples/" + sampleId + ".json").toFile());
  }

  private static String statusOf(JsonNode check, String gate) {
    for (JsonNode item : check.path("checks")) {
      if (gate.equals(item.path("gate").asText())) return item.path("status").asText();
    }
    return "";
  }

  private static List<String> gateNames(JsonNode check) {
    List<String> names = new ArrayList<>();
    for (JsonNode item : check.path("checks")) names.add(item.path("gate").asText());
    return names;
  }

  private static int indexOf(List<String> values, String target) {
    int index = values.indexOf(target);
    assertTrue(index >= 0, "缺少门记录：" + target);
    return index;
  }

  private static boolean isFutureGate(String gate) {
    // M2 新增门已由现行内核真实产出；保留此白名单以兼容旧标本中的诚实占位。
    return gate.equals("DECLARATIVE_SECURITY_HOOK")
        || gate.equals("WRITE_BYTE_LIMIT")
        || gate.equals("CAS_VERSION_GUARD")
        || gate.equals("ATOMIC_WRITE_COMMIT")
        || gate.equals("POST_WRITE_VERIFY");
  }

  private static List<String> gatewayCheckOrder() throws Exception {
    String source = gatewaySource();
    Matcher matcher =
        Pattern.compile("(?:new GatewayCheck|gate)\\(\\s*\"([A-Z0-9_]+)\"").matcher(source);
    List<String> order = new ArrayList<>();
    while (matcher.find()) {
      if (!order.contains(matcher.group(1))) order.add(matcher.group(1));
    }
    return order;
  }

  private static String gatewaySource() throws Exception {
    assertTrue(Files.exists(GATEWAY), "请在仓库根目录运行测试：" + GATEWAY);
    return Files.readString(GATEWAY, StandardCharsets.UTF_8);
  }
}
