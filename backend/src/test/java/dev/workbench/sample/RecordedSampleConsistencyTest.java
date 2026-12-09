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
        indexOf(sourceOrder, "ARGUMENT_SCHEMA") < indexOf(sourceOrder, "PATH_WHITELIST"),
        "现行内核参数校验先于路径校验；标本必须按真实门序记录");
    assertTrue(
        indexOf(recorded, "ARGUMENT_SCHEMA") < indexOf(recorded, "PATH_WHITELIST"),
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
    assertEquals("SKIP", statusOf(check, "CANCEL_STATE"));
    // 现行内核在前置门失败后立即短路，不会为未到达的门补写记录；旧标本里的 NOT_RECORDED 是人工占位，
    // 真实录制允许该门缺席，但一旦出现就必须诚实标为未记录。
    String risk = statusOf(check, "RISK_ASSESSMENT");
    assertTrue(
        risk.isEmpty() || "NOT_RECORDED".equals(risk),
        "路径拒止后风险分级要么未到达，要么显式标为 NOT_RECORDED，实际：" + risk);
    // 现行源码在 PATH_WHITELIST 拒绝后立即写入 CANCEL_STATE SKIP 并返回。
    String source = gatewaySource();
    Matcher denyBranch =
        Pattern.compile("\"PATH_WHITELIST\"[\\s\\S]{0,160}?\"DENY\"", Pattern.DOTALL)
            .matcher(source);
    assertTrue(denyBranch.find(), "未找到 PATH_WHITELIST 的 DENY 分支，内核门序可能已变更");
    Matcher skipBranch =
        Pattern.compile("\"CANCEL_STATE\"[\\s\\S]{0,160}?\"SKIP\"", Pattern.DOTALL).matcher(source);
    assertTrue(skipBranch.find(denyBranch.end()), "路径拒止后必须紧跟 CANCEL_STATE SKIP");
    assertEquals(
        "NOT_ENABLED",
        sample.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText(),
        "M4 未上线的声明式 Hook 必须诚实标注未启用");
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
    // H1 与 M2 之后的门在现行源码中尚不存在，只允许标本显式标注未启用/未记录。
    return gate.equals("DECLARATIVE_SECURITY_HOOK")
        || gate.equals("WRITE_BYTE_LIMIT")
        || gate.equals("CAS_VERSION_GUARD")
        || gate.equals("ATOMIC_WRITE_COMMIT")
        || gate.equals("POST_WRITE_VERIFY");
  }

  private static List<String> gatewayCheckOrder() throws Exception {
    String source = gatewaySource();
    Matcher matcher =
        Pattern.compile("new GatewayCheck\\(\\s*\"([A-Z_]+)\"").matcher(source);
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
