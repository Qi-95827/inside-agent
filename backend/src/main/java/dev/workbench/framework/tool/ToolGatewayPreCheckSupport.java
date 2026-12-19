package dev.workbench.framework.tool;

import static dev.workbench.framework.tool.ToolGatewayGateSupport.*;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

/** ToolGateway 前置门禁流水线：02 路径沙箱、H1 声明式安全 Hook、03 参数契约与 04 字节限额。 */
final class ToolGatewayPreCheckSupport {
  private ToolGatewayPreCheckSupport() {}

  record Result(String rejectedJson, boolean hookRequiresApproval) {
    static Result reject(String rejectedJson) {
      return new Result(rejectedJson, false);
    }
  }

  static Result runPreChecks(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      String toolName,
      int toolVersion,
      String argsJson,
      String traceArgs,
      ToolEffect effect,
      Instant started,
      long nanos,
      List<String> safeTargetPaths,
      Runnable scopeValidate,
      Runnable validate,
      List<GatewayCheck> checks,
      boolean hasRequestRef) throws Exception {
    boolean hookRequiresApproval = false;
    var requestRef = hasRequestRef ? Boolean.TRUE : null;
        // 02 路径沙箱必须位于 03 业务参数契约之前。
        if (scopeValidate == null) {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "PATH_WHITELIST",
                  "路径白名单与读写隔离",
                  "SKIP",
                  "该工具没有工作区路径参数，路径白名单不适用",
                  evidence("targetPaths", safeTargetPaths, "skipReason", "NO_PATH_PARAM")));
        } else {
          long pathStartedAt = System.nanoTime();
          try {
            scopeValidate.run();
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "PATH_WHITELIST",
                    "路径白名单与读写隔离",
                    "PASS",
                    effect == ToolEffect.WRITE
                        ? "目标路径命中写授权白名单"
                        : "目标路径命中只读授权范围",
                    elapsedMs(pathStartedAt),
                    evidence("targetPaths", safeTargetPaths)));
          } catch (IllegalArgumentException scopeError) {
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "PATH_WHITELIST",
                    "路径白名单与读写隔离",
                    "DENY",
                    scopeError.getMessage() == null
                        ? "路径不在授权范围内"
                        : scopeError.getMessage(),
                    elapsedMs(pathStartedAt),
                    evidence("targetPaths", safeTargetPaths)));
            skipGates(gw, toolName, checks, "DECLARATIVE_SECURITY_HOOK", "ARGUMENT_SCHEMA", "WRITE_BYTE_LIMIT", "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
            addCheck(gw, 
                toolName,
                checks,
                gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "前置路径校验拒绝，动作未开始", null));
            return Result.reject(rejected(gw, 
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.INVALID_ARGUMENT,
                "工具路径不在任务授权范围内，未执行动作；请改用已授权文件。",
                traceArgs,
                checks,
                requestRef != null));
          }
        }

        // H1：开关关闭时保持 M2/M3 的 NOT_ENABLED；开启时只执行声明式白名单规则。
        if (gw.securityHooks == null || !gw.securityHooks.enabled()) {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "DECLARATIVE_SECURITY_HOOK",
                  "声明式安全 Hook",
                  "NOT_ENABLED",
                  "M4 声明式 Hook 未启用",
                  evidence("stage", "pre_tool_call", "enabled", false)));
        } else {
          var hookRequest =
              new SecurityHookRequest(
                  toolName,
                  effect,
                  traceArgs,
                  safeTargetPaths,
                  SecurityHookRequest.Stage.PRE_TOOL_CALL);
          // 真实跨越拦截边界：before 必须在规则求值之前，after 必须在拒绝判定之后。
          String before = workspaceSnapshot(gw);
          var decision = gw.securityHooks.evaluate(hookRequest);
          if (decision.action() == SecurityHookDecision.Action.HARD_DENY) {
            String after = workspaceSnapshot(gw);
            Boolean unchanged =
                before == null || after == null ? null : before.equals(after);
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "DECLARATIVE_SECURITY_HOOK",
                    "声明式安全 Hook",
                    "DENY",
                    decision.reason() == null ? "命中声明式安全规则" : decision.reason(),
                    evidence(
                        "shortCircuitStage", "pre_tool_call",
                        "enabled", true,
                        "ruleId", decision.ruleId(),
                        "ruleSetSha256", decision.ruleSetSha256(),
                        "policyExcerpt", decision.policyExcerpt(),
                        "beforeWorkspaceSha256", before,
                        "afterWorkspaceSha256", after,
                        "snapshotSha256Match", unchanged,
                        "workspaceUnchanged", unchanged)));
            skipGates(gw, 
                toolName,
                checks,
                "ARGUMENT_SCHEMA",
                "WRITE_BYTE_LIMIT",
                "CAS_VERSION_GUARD",
                "RISK_ASSESSMENT",
                "DYNAMIC_APPROVAL",
                "ATOMIC_WRITE_COMMIT");
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    "NOT_EXECUTED",
                    "H1 前置拒绝，动作未开始",
                    null));
            return Result.reject(rejected(gw, 
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                "安全 Hook 拒绝执行（规则 "
                    + decision.ruleId()
                    + "）："
                    + (decision.reason() == null ? "命中声明式安全规则。" : decision.reason()),
                traceArgs,
                checks,
                requestRef != null));
          }
          hookRequiresApproval =
              decision.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL;
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "DECLARATIVE_SECURITY_HOOK",
                  "声明式安全 Hook",
                  hookRequiresApproval ? "REQUIRE_APPROVAL" : "PASS",
                  hookRequiresApproval
                      ? (decision.reason() == null ? "规则要求人工审批" : decision.reason())
                      : "未命中阻断规则",
                  evidence(
                      "stage", "pre_tool_call",
                      "enabled", true,
                      "ruleId", decision.ruleId(),
                      "ruleSetSha256", decision.ruleSetSha256(),
                      "policyExcerpt", decision.policyExcerpt(),
                      "matched", decision.matched())));
        }

        // 03 参数 Schema 在 02 与 H1 之后执行。
        long schemaStartedAt = System.nanoTime();
        try {
          validate.run();
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "ARGUMENT_SCHEMA",
                  "参数 Schema 校验",
                  "PASS",
                  "入参格式与约束校验通过",
                  elapsedMs(schemaStartedAt),
                  evidence(
                      "schemaVersion", toolVersion,
                      "writeSetMatched", effect != ToolEffect.WRITE || !safeTargetPaths.isEmpty())));
        } catch (IllegalArgumentException schemaError) {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "ARGUMENT_SCHEMA",
                  "参数 Schema 校验",
                  "DENY",
                  schemaError.getMessage() == null
                      ? "入参不符合工具声明"
                      : schemaError.getMessage(),
                  elapsedMs(schemaStartedAt),
                  evidence(
                      "schemaVersion", toolVersion,
                      "writeSetMatched", effect != ToolEffect.WRITE || !safeTargetPaths.isEmpty())));
          skipGates(gw, toolName, checks, "WRITE_BYTE_LIMIT", "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
          addCheck(gw, 
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "参数校验拒绝，动作未开始", null));
          return Result.reject(rejected(gw, 
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.INVALID_ARGUMENT,
              "工具输入不符合参数约束，请检查参数后再决定是否重试。",
              traceArgs,
              checks,
              requestRef != null));
        }

        // 04 单次写入字节限额：只针对真实工作区文件写入；只读/非文件写一律不适用。
        if (kind == ToolKind.WORKSPACE_WRITE) {
          long bytesStartedAt = System.nanoTime();
          int actualBytes = contentBytes(gw, argsJson);
          Long bytesMs = elapsedMs(bytesStartedAt);
          if (actualBytes > MAX_WRITE_BYTES) {
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "WRITE_BYTE_LIMIT",
                    "单次写入字节限额",
                    "DENY",
                    "单次写入超过 1,000,000 字节上限",
                    bytesMs,
                    evidence("maxBytes", MAX_WRITE_BYTES, "actualBytes", actualBytes)));
            skipGates(gw, toolName, checks, "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT");
            addCheck(gw, 
                toolName,
                checks,
                gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "写入限额拒绝，动作未开始", null));
            return Result.reject(rejected(gw, 
                callId,
                kind,
                toolVersion,
                effect,
                started,
                nanos,
                ToolResult.ErrorCode.INVALID_ARGUMENT,
                "单次写入超过 1,000,000 字节上限，工具未执行。",
                traceArgs,
                checks,
                requestRef != null));
          }
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "WRITE_BYTE_LIMIT",
                  "单次写入字节限额",
                  "PASS",
                  "单次写入在 1,000,000 字节上限内",
                  bytesMs,
                  evidence("maxBytes", MAX_WRITE_BYTES, "actualBytes", actualBytes)));
        } else {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "WRITE_BYTE_LIMIT",
                  "单次写入字节限额",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用单次写入字节限额",
                  evidence("maxBytes", MAX_WRITE_BYTES, "reason", "NON_WORKSPACE_WRITE")));
        }

        // 05 只发布唯一真实结论：写入动作成功后用回执里的写入前摘要，冲突时用异常携带的真实磁盘摘要。
        // 动作执行前绝不提前发 PASS，也绝不把期望版本复制成实际版本。
        if (kind != ToolKind.WORKSPACE_WRITE) {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用 CAS 版本守卫",
                  null,
                  evidence("reason", "NON_WORKSPACE_WRITE")));
        }
    return new Result(null, hookRequiresApproval);
  }
}