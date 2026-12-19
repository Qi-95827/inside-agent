package dev.workbench.framework.tool;

import com.fasterxml.jackson.core.JsonProcessingException;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.framework.trace.SensitiveDataMasker;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

/** ToolGateway 安检门判定、轨迹记录、拒绝封装与参数/版本辅助协作者。 */
final class ToolGatewayGateSupport {
  private ToolGatewayGateSupport() {}

  /**
   * 记录单道安检门判定，并即时推送同一条事实。
   *
   * <p>持久化的 {@code ToolCallTrace} 仍是唯一真相；这里只让正在观看的用户不必等到下一次
   * 轮询才看到关卡点亮。推送失败不影响安全检查本身，因此不参与异常处理。
   *
   * @param toolName 工具逻辑名；风险策略与审计都以它为准。
   * @param checks 本次调用的判定累积表。
   * @param check 刚产生的判定。
   */
  static void addCheck(ToolGateway gw, String toolName, List<GatewayCheck> checks, GatewayCheck check) {
    checks.add(check);
    gw.runtime.toolGateProgress(toolName, check);
  }

  static final int MAX_WRITE_BYTES = 1_000_000;

  static GatewayCheck gate(
      String gate, String label, String status, String detail, java.util.Map<String, Object> evidence) {
    return new GatewayCheck(gate, label, status, detail, null, evidence);
  }

  /** 真实测量过耗时的门才写 durationMs；未测量/跳过/不适用一律 null。 */
  static GatewayCheck gate(
      String gate,
      String label,
      String status,
      String detail,
      Long durationMs,
      java.util.Map<String, Object> evidence) {
    return new GatewayCheck(gate, label, status, detail, durationMs, evidence);
  }

  static Long elapsedMs(long startedAtNanos) {
    return TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAtNanos);
  }

  static String textValue(Object value) {
    return value == null ? null : String.valueOf(value);
  }

  static java.util.Map<String, Object> evidence(Object... pairs) {
    var values = new java.util.LinkedHashMap<String, Object>();
    for (int index = 0; index + 1 < pairs.length; index += 2)
      values.put(String.valueOf(pairs[index]), pairs[index + 1]);
    return values;
  }

  static String workspaceSnapshot(ToolGateway gw) {
    if (gw.workspaceSnapshots == null || gw.workspaceId == null || gw.workspaceId.isBlank()) return null;
    try {
      return gw.workspaceSnapshots.snapshot(gw.workspaceId);
    } catch (RuntimeException ignored) {
      return null;
    }
  }

  static SecurityHookDecision evaluateHook(ToolGateway gw, 
      String toolName,
      String argsJson,
      ToolEffect effect,
      List<String> paths,
      SecurityHookRequest.Stage stage) {
    if (gw.securityHooks == null || !gw.securityHooks.enabled()) return null;
    return gw.securityHooks.evaluate(new SecurityHookRequest(toolName, effect, argsJson, paths, stage));
  }

  static boolean hookDigestMatches(ToolGateway gw, 
      ToolApprovalDecision approval, SecurityHookDecision currentDecision) {
    String approved = approval.hookRuleSetSha256();
    String current = currentDecision == null ? null : currentDecision.ruleSetSha256();
    return approved != null && current != null && approved.equals(current);
  }

  static List<String> targetPathsOf(ToolGateway gw, String argsJson, List<String> fallback) {
    if (gw.json == null || argsJson == null || argsJson.isBlank()) return fallback;
    try {
      var root = gw.json.readTree(argsJson);
      if (root == null || !root.isObject()) return fallback;
      var paths = new ArrayList<String>();
      if (root.path("path").isTextual()) paths.add(root.path("path").asText());
      if (root.path("paths").isArray()) {
        root.path("paths").forEach(item -> {
          if (item.isTextual()) paths.add(item.asText());
        });
      }
      return paths.isEmpty() ? fallback : List.copyOf(paths);
    } catch (JsonProcessingException ignored) {
      return fallback;
    }
  }

  /** 02 拒绝后：H1 与 03–07 显式 SKIP，绝不伪造已执行。 */
  static void skipGates(ToolGateway gw, String toolName, List<GatewayCheck> checks, String... gates) {
    for (String gate : gates)
      addCheck(
          gw,
          toolName,
          checks,
          gate(
              gate,
              gateLabel(gate),
              "SKIP",
              "上游安全门拒绝，本门未执行",
              evidence("skipReason", "UPSTREAM_DENIED")));
  }

  static String gateLabel(String gate) {
    return switch (gate) {
      case "DECLARATIVE_SECURITY_HOOK" -> "声明式安全 Hook";
      case "ARGUMENT_SCHEMA" -> "参数 Schema 校验";
      case "WRITE_BYTE_LIMIT" -> "单次写入字节限额";
      case "CAS_VERSION_GUARD" -> "CAS 版本守卫";
      case "RISK_ASSESSMENT" -> "风险分级";
      case "DYNAMIC_APPROVAL" -> "Gate 5.5 动态审批";
      case "ATOMIC_WRITE_COMMIT" -> "原子落盘写入";
      default -> gate;
    };
  }

  static int contentBytes(ToolGateway gw, String argsJson) {
    try {
      var node = gw.json.readTree(argsJson == null ? "{}" : argsJson);
      var content = node.path("content");
      return content.isTextual() ? content.asText().getBytes(java.nio.charset.StandardCharsets.UTF_8).length : 0;
    } catch (JsonProcessingException invalid) {
      return 0;
    }
  }

  static String argValue(ToolGateway gw, String argsJson, String name) {
    try {
      var node = gw.json.readTree(argsJson == null ? "{}" : argsJson);
      return node.path(name).isTextual() ? node.path(name).asText() : null;
    } catch (JsonProcessingException invalid) {
      return null;
    }
  }

  static String encodeVersion(String path, String sha) {
    if (path == null || sha == null || !sha.matches("[0-9a-fA-F]{64}")) return null;
    try {
      return ResourceVersion.encode(java.util.Map.of(path, sha.toLowerCase(java.util.Locale.ROOT)));
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  static String versionSha(String encoded) {
    if (encoded == null || encoded.isBlank()) return null;
    try {
      return ResourceVersion.decode(encoded).values().stream().findFirst().orElse(null);
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  static RuntimeException recordFailure(ToolGateway gw, 
      ToolEffect effect, boolean actionStarted, RuntimeException error) {
    // 凭据在发送前被撤销属于「确定未发送」：不能包装成写入结果未知，否则真实错误码被吞掉。
    boolean credentialBlocked = false;
    Throwable cursor = error;
    for (int depth = 0; cursor != null && depth < 8; depth++, cursor = cursor.getCause()) {
      if (cursor
          .getClass()
          .getName()
          .equals("dev.workbench.privateagent.PrivateToolSecretService$CredentialVersionRevoked")) {
        credentialBlocked = true;
        break;
      }
      String message = cursor.getMessage();
      if (message != null
          && (message.contains("凭据版本") || message.contains("未发送") || message.contains("已撤销"))) {
        credentialBlocked = true;
        break;
      }
    }
    RuntimeException recorded =
        effect == ToolEffect.WRITE
                && actionStarted
                && !credentialBlocked
                && !(error instanceof UncertainToolEffectException)
            ? new UncertainToolEffectException(error)
            : error;
    gw.failure.set(recorded);
    return recorded;
  }

  static String rejected(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      int toolVersion,
      ToolEffect effect,
      Instant started,
      long nanos,
      ToolResult.ErrorCode code,
      String safeMessage,
      String fingerprint,
      List<GatewayCheck> checks,
      boolean byCallId)
      throws JsonProcessingException {
    var error = new ToolResult.Error(code, safeMessage, true);
    String value =
        gw.json.writeValueAsString(
            new ToolResult<>(
                2,
                callId,
                kind,
                toolVersion,
                ToolResult.Status.REJECTED,
                effect,
                started,
                Instant.now(),
                TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanos),
                null,
                error));
    gw.runtime.event(EventType.TOOL_REJECTED, safeMessage);
    if (byCallId) gw.runtime.toolRejected(callId, safeMessage);
    else gw.runtime.toolRejected(safeMessage);
    recordTrace(gw, callId, fingerprint, checks, value);
    return value;
  }

  static void recordTrace(ToolGateway gw, 
      UUID callId, String inputArgs, List<GatewayCheck> checks, String fullResult) {
    String rawArgs = inputArgs == null ? "{}" : inputArgs;
    var safeArgs =
        dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(
            gw.json, rawArgs, SensitiveDataMasker.DEFAULT_MAX_CHARS);
    var safeResult = SensitiveDataMasker.maskAndTruncate(fullResult);
    String fullMaskedArgs =
        dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(gw.json, rawArgs, 8 * 1024 * 1024)
            .text();
    String fullMaskedResult = SensitiveDataMasker.mask(fullResult == null ? "" : fullResult);
    // 05 依赖动作后的真实回执，物理上晚于 06/07 生成；落库前按权威门序重排，保证轨迹顺序不失真。
    var ordered = new java.util.ArrayList<>(checks);
    ordered.sort(java.util.Comparator.comparingInt(item -> canonicalOrder(item.gate())));
    gw.runtime.toolTrace(
        callId,
        new ToolCallTrace(
            safeArgs.text(),
            ordered,
            safeResult.text(),
            safeArgs.truncated() || safeResult.truncated()),
        fullMaskedArgs,
        fullMaskedResult);
  }

  static int canonicalOrder(String gate) {
    return switch (gate) {
      case "BUDGET_AND_LOOP" -> 0;
      case "CANCEL_STATE" -> 1;
      case "OWNERSHIP_AND_SCOPE" -> 2;
      case "TOOL_REGISTRY_GRANT" -> 3;
      case "PATH_WHITELIST" -> 4;
      case "DECLARATIVE_SECURITY_HOOK" -> 5;
      case "ARGUMENT_SCHEMA" -> 6;
      case "WRITE_BYTE_LIMIT" -> 7;
      case "CAS_VERSION_GUARD" -> 8;
      case "RISK_ASSESSMENT" -> 9;
      case "DYNAMIC_APPROVAL" -> 10;
      case "EDITED_ARGS_REVALIDATION" -> 11;
      case "ATOMIC_WRITE_COMMIT" -> 12;
      case "POST_WRITE_VERIFY" -> 13;
      default -> 14;
    };
  }
}
