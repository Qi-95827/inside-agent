package dev.workbench.framework.tool;

import static dev.workbench.framework.tool.ToolGatewayGateSupport.*;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;

/** ToolGateway 05 风险分级、人工审批、改参二次复验与动作调用协作者。 */
final class ToolGatewayApprovalSupport {
  private ToolGatewayApprovalSupport() {}

  static final class InvocationState {
    ToolApprovalDecision approval;
    String traceArgs;
    long actionStartedAt;
    boolean actionStarted;

    InvocationState(String traceArgs) {
      this.traceArgs = traceArgs;
    }
  }

  record Result<T>(String rejectedJson, T data) {
    static <T> Result<T> reject(String rejectedJson) {
      return new Result<>(rejectedJson, null);
    }
  }

  static <T> Result<T> assessAndInvoke(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      String toolName,
      int toolVersion,
      String argsJson,
      InvocationState state,
      ToolEffect effect,
      Instant started,
      long nanos,
      List<String> targetPaths,
      List<String> safeTargetPaths,
      ToolRiskLevel minimumRiskLevel,
      String specSha256,
      boolean hookRequiresApproval,
      java.util.function.Consumer<String> editedValidate,
      java.util.function.Function<String, T> editedAction,
      Callable<T> action,
      List<GatewayCheck> checks,
      boolean hasRequestRef) throws Exception {
    var requestRef = hasRequestRef ? Boolean.TRUE : null;
    T data = null;
        ToolRiskAssessment risk =
            gw.riskPolicy.assess(
                new ToolRiskContext(
                    toolName, effect, argsJson, targetPaths, minimumRiskLevel, specSha256));
        addCheck(gw, 
            toolName,
            checks,
            gate(
                "RISK_ASSESSMENT",
                "风险分级",
                risk.level().name(),
                risk.reason(),
                evidence("riskLevel", risk.level().name(), "requiresApproval", risk.requiresApproval())));
        ToolApprovalDecision approval;
        long approvalStartedAt = System.nanoTime();
        boolean approvalRequired = risk.requiresApproval() || hookRequiresApproval;
        if (approvalRequired) {
          String sha = specSha256 == null ? "" : specSha256;
          // 优先透传本次真实 effect 与安全目标路径；旧 Mockito 桩未覆写八参 default 时返回 null，
          // 再回落到四/五/六参分发链，历史测试桩与旧调用方无需同步改造。
          approval =
              gw.runtime.approvalDecision(
                  toolName,
                  toolVersion,
                  argsJson,
                  risk,
                  sha,
                  effect,
                  safeTargetPaths,
                  editedValidate);
          if (approval == null) {
            if (editedValidate == null) {
              approval =
                  sha.isBlank()
                      ? gw.runtime.approvalDecision(toolName, toolVersion, argsJson, risk)
                      : gw.runtime.approvalDecision(toolName, toolVersion, argsJson, risk, sha);
            } else if (sha.isBlank()) {
              approval =
                  gw.runtime.approvalDecision(toolName, toolVersion, argsJson, risk, "", editedValidate);
            } else {
              approval =
                  gw.runtime.approvalDecision(toolName, toolVersion, argsJson, risk, sha, editedValidate);
            }
          }
        } else {
          approval = ToolApprovalDecision.approve();
        }
        state.approval = approval;
        Long approvalMs = elapsedMs(approvalStartedAt);
        var approvalEvidence =
            evidence("required", approvalRequired, "edited", approval.edited());
        if (approval.approvalId() != null) {
          approvalEvidence.put("approvalId", approval.approvalId());
          approvalEvidence.put("callId", callId.toString());
        }
        addCheck(gw, 
            toolName,
            checks,
            gate(
                "DYNAMIC_APPROVAL",
                "Gate 5.5 动态审批",
                approval.rejected() ? "DENY" : "PASS",
                approval.rejected()
                    ? (approval.reason() == null ? "用户拒绝执行该工具" : approval.reason())
                    : approvalRequired ? "用户已批准高危工具调用" : "风险低于审批阈值",
                approvalMs,
                approvalEvidence));
        if (approval.rejected()) {
          state.actionStarted = false;
          addCheck(gw, 
              toolName,
              checks,
              gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "人工审批拒绝，动作未开始", null));
          addCheck(gw, 
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "人工审批拒绝，动作未开始", null));
          return Result.reject(rejected(gw, 
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.APPROVAL_REJECTED,
              approval.reason() == null ? "用户拒绝执行该工具，请调整方案后继续。" : "用户拒绝执行该工具：" + approval.reason(),
              state.traceArgs,
              checks,
              requestRef != null));
        }
        gw.runtime.check();
          if (approval.edited()) {
            if (approval.editedArgsJson() != null && !approval.editedArgsJson().isBlank()) {
              state.traceArgs = approval.editedArgsJson();
            }
            if (editedValidate == null || editedAction == null) {
              addCheck(gw, 
                  toolName,
                  checks,
                  gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "工具不支持改参放行", null));
              addCheck(gw, 
                  toolName,
                  checks,
                  gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "工具不支持改参放行", null));
              return Result.reject(rejected(gw, 
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.INVALID_ARGUMENT,
                  "当前工具不支持改参放行，请按原参数重新审批。",
                  state.traceArgs,
                  checks,
                  requestRef != null));
            }
            long editedStartedAt = System.nanoTime();
            try {
              // 执行期 H1 复验：对最终生效参数再跑一次规则，并核对批准时刻的规则集摘要。
              var editedHook =
                  evaluateHook(gw, 
                      toolName,
                      approval.editedArgsJson(),
                      effect,
                      targetPathsOf(gw, approval.editedArgsJson(), safeTargetPaths),
                      SecurityHookRequest.Stage.PRE_ACTION);
              if (editedHook != null
                  && editedHook.action() == SecurityHookDecision.Action.HARD_DENY) {
                state.actionStarted = false;
                var deniedEvidence =
                    evidence(
                        "stage",
                        "pre_action",
                        "ruleId",
                        editedHook.ruleId(),
                        "ruleSetSha256",
                        editedHook.ruleSetSha256(),
                        "shortCircuitStage",
                        "pre_action");
                if (approval.approvalId() != null) {
                  deniedEvidence.put("approvalId", approval.approvalId());
                  deniedEvidence.put("callId", callId.toString());
                }
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "EDITED_ARGS_REVALIDATION",
                        "改参后二次 Gate 5 复验",
                        "DENY",
                        "执行期 H1 命中硬拒绝，动作未开始",
                        elapsedMs(editedStartedAt),
                        deniedEvidence));
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "ATOMIC_WRITE_COMMIT",
                        "原子落盘写入",
                        "NOT_EXECUTED",
                        "执行期 H1 拒绝，动作未开始",
                        null));
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "POST_WRITE_VERIFY",
                        "落盘后校验",
                        "NOT_EXECUTED",
                        "执行期 H1 拒绝，动作未开始",
                        null));
                return Result.reject(rejected(gw, 
                    callId,
                    kind,
                    toolVersion,
                    effect,
                    started,
                    nanos,
                    ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                    "修改后的参数命中安全 Hook 硬拒绝，工具未执行。",
                    state.traceArgs,
                    checks,
                    requestRef != null));
              }
              if (editedHook != null
                  && editedHook.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL
                  && !hookDigestMatches(gw, approval, editedHook)) {
                state.actionStarted = false;
                var mismatchEvidence =
                    evidence(
                        "stage",
                        "pre_action",
                        "ruleId",
                        editedHook.ruleId(),
                        "ruleSetSha256",
                        editedHook.ruleSetSha256(),
                        "approvedHookRuleSetSha256",
                        approval.hookRuleSetSha256(),
                        "hookDigestMatched",
                        false);
                if (approval.approvalId() != null) {
                  mismatchEvidence.put("approvalId", approval.approvalId());
                  mismatchEvidence.put("callId", callId.toString());
                }
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "EDITED_ARGS_REVALIDATION",
                        "改参后二次 Gate 5 复验",
                        "DENY",
                        "审批规则集缺失或已热更新，必须重新审批",
                        elapsedMs(editedStartedAt),
                        mismatchEvidence));
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "ATOMIC_WRITE_COMMIT",
                        "原子落盘写入",
                        "NOT_EXECUTED",
                        "规则集摘要失配，动作未开始",
                        null));
                addCheck(gw, 
                    toolName,
                    checks,
                    gate(
                        "POST_WRITE_VERIFY",
                        "落盘后校验",
                        "NOT_EXECUTED",
                        "规则集摘要失配，动作未开始",
                        null));
                return Result.reject(rejected(gw, 
                    callId,
                    kind,
                    toolVersion,
                    effect,
                    started,
                    nanos,
                    ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                    "审批时的安全规则集与当前不一致，已拒绝执行；请重新审批。",
                    state.traceArgs,
                    checks,
                    requestRef != null));
              }
              // 改参放行必须重新经过 Gate 5 的文件/作用域授权交集复验，防止绕过。
              editedValidate.accept(approval.editedArgsJson());
              var editedEvidence = evidence("stage", "pre_action");
              if (editedHook != null) {
                editedEvidence.put("ruleId", editedHook.ruleId());
                editedEvidence.put("ruleSetSha256", editedHook.ruleSetSha256());
              }
              if (approval.approvalId() != null) {
                editedEvidence.put("approvalId", approval.approvalId());
                editedEvidence.put("callId", callId.toString());
              }
              addCheck(gw, 
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "改参后二次 Gate 5 复验",
                      "PASS",
                      "修改后的参数仍属于节点授权范围",
                      elapsedMs(editedStartedAt),
                      editedEvidence));
            } catch (IllegalArgumentException invalid) {
              state.actionStarted = false;
              var editedEvidence = evidence("stage", "pre_action");
              if (approval.approvalId() != null) {
                editedEvidence.put("approvalId", approval.approvalId());
                editedEvidence.put("callId", callId.toString());
              }
              addCheck(gw, 
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "改参后二次 Gate 5 复验",
                      "DENY",
                      invalid.getMessage() == null
                          ? "修改后的参数超出授权范围"
                          : invalid.getMessage(),
                      elapsedMs(editedStartedAt),
                      editedEvidence));
              addCheck(gw, 
                  toolName,
                  checks,
                  gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "改参复验拒绝，动作未开始", null));
              addCheck(gw, 
                  toolName,
                  checks,
                  gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "改参复验拒绝，动作未开始", null));
              return Result.reject(rejected(gw, 
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.INVALID_ARGUMENT,
                  "修改后的参数未通过授权复验，工具未执行。",
                  state.traceArgs,
                  checks,
                  requestRef != null));
            }
            // 只有复验通过后才允许置位 actionStarted，再进入真实动作。
            state.actionStartedAt = System.nanoTime();
            state.actionStarted = true;
            data = editedAction.apply(approval.editedArgsJson());
          } else {
            // 审批唤醒后的执行期 H1 复验：只消费本次 evaluate 返回的决定摘要，绝不回读引擎全局摘要。
            var postApprovalHook =
                evaluateHook(gw, 
                    toolName,
                    state.traceArgs,
                    effect,
                    safeTargetPaths,
                    SecurityHookRequest.Stage.PRE_ACTION);
            if (postApprovalHook != null
                && (postApprovalHook.action() == SecurityHookDecision.Action.HARD_DENY
                    || (postApprovalHook.action() == SecurityHookDecision.Action.REQUIRE_APPROVAL
                        && !hookDigestMatches(gw, approval, postApprovalHook)))) {
              state.actionStarted = false;
              var postEvidence =
                  evidence(
                      "stage",
                      "pre_action",
                      "ruleId",
                      postApprovalHook.ruleId(),
                      "ruleSetSha256",
                      postApprovalHook.ruleSetSha256(),
                      "approvedHookRuleSetSha256",
                      approval.hookRuleSetSha256(),
                      "hookDigestMatched",
                      hookDigestMatches(gw, approval, postApprovalHook));
              if (approval.approvalId() != null) {
                postEvidence.put("approvalId", approval.approvalId());
                postEvidence.put("callId", callId.toString());
              }
              addCheck(gw, 
                  toolName,
                  checks,
                  gate(
                      "EDITED_ARGS_REVALIDATION",
                      "审批后安全复验",
                      "DENY",
                      postApprovalHook.action() == SecurityHookDecision.Action.HARD_DENY
                          ? "审批后规则已变为硬拒绝，动作未开始"
                          : "审批规则集缺失或已热更新，必须重新审批",
                      null,
                      postEvidence));
              addCheck(gw, 
                  toolName,
                  checks,
                  gate(
                      "ATOMIC_WRITE_COMMIT",
                      "原子落盘写入",
                      "NOT_EXECUTED",
                      "执行期安全复验拒绝，动作未开始",
                      null));
              addCheck(gw, 
                  toolName,
                  checks,
                  gate(
                      "POST_WRITE_VERIFY",
                      "落盘后校验",
                      "NOT_EXECUTED",
                      "执行期安全复验拒绝，动作未开始",
                      null));
              return Result.reject(rejected(gw, 
                  callId,
                  kind,
                  toolVersion,
                  effect,
                  started,
                  nanos,
                  ToolResult.ErrorCode.SECURITY_HOOK_DENIED,
                  "审批后的安全规则集已变化，工具未执行；请重新审批。",
                  state.traceArgs,
                  checks,
                  requestRef != null));
            }
            state.actionStartedAt = System.nanoTime();
            state.actionStarted = true;
            return new Result<>(null, action.call());
          }
    return new Result<>(null, data);
  }
}
