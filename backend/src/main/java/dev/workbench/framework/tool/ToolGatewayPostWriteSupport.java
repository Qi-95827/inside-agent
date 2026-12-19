package dev.workbench.framework.tool;

import static dev.workbench.framework.tool.ToolGatewayGateSupport.*;
import com.fasterxml.jackson.core.JsonProcessingException;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ToolKind;
import dev.workbench.domain.WorkspaceVersionConflict;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/** ToolGateway 执行期异常映射、写后 CAS/原子落盘/回读校验与轨迹落库协作者。 */
final class ToolGatewayPostWriteSupport {
  private ToolGatewayPostWriteSupport() {}

  static String handleVersionConflict(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      String toolName,
      int toolVersion,
      ToolEffect effect,
      Instant started,
      long nanos,
      String traceArgs,
      List<GatewayCheck> checks,
      ToolApprovalDecision approval,
      long actionStartedAt,
      boolean hasRequestRef,
      WorkspaceVersionConflict e) throws JsonProcessingException {
    var requestRef = hasRequestRef ? Boolean.TRUE : null;
          // 此异常的契约要求在文件替换之前报告版本冲突。
          if (approval != null && approval.edited()) {
            var editedEvidence = evidence("stage", "execution");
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
                    "执行期目标文件版本已变化，改参放行被拒绝",
                    actionStartedAt == 0 ? null : elapsedMs(actionStartedAt),
                    editedEvidence));
          }
          addCheck(gw, 
              toolName,
              checks,
              new GatewayCheck(
                  "VERSION_GUARD", "文件版本冲突检查", "DENY", "目标文件版本已变化，拒绝覆盖写入"));
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  "DENY",
                  "目标文件版本已变化，拒绝覆盖写入",
                  null,
                  evidence(
                      "expectedVersion", argValue(gw, traceArgs, "expectedSha256"),
                      "actualVersion", e.actualSha256())));
          addCheck(gw, 
              toolName,
              checks,
              gate("ATOMIC_WRITE_COMMIT", "原子落盘写入", "NOT_EXECUTED", "版本冲突，动作未执行", null));
          addCheck(gw, 
              toolName,
              checks,
              gate("POST_WRITE_VERIFY", "落盘后校验", "NOT_EXECUTED", "版本冲突，动作未执行", null));
          return rejected(gw, 
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.STALE_VERSION,
              "文件版本已变化，请重新读取授权文件后再决定是否修改。",
              traceArgs,
              checks,
              requestRef != null);
        
  }

  static String handleIllegalArgument(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      String toolName,
      int toolVersion,
      ToolEffect effect,
      Instant started,
      long nanos,
      String traceArgs,
      List<GatewayCheck> checks,
      boolean hasRequestRef,
      IllegalArgumentException e) throws JsonProcessingException {
    var requestRef = hasRequestRef ? Boolean.TRUE : null;

          if (effect == ToolEffect.WRITE) throw e;
          addCheck(gw, toolName, checks, 
              new GatewayCheck(
                  "EXECUTION_GUARD",
                  "执行期参数边界校验",
                  "DENY",
                  e.getMessage() == null ? "执行期参数校验未通过" : e.getMessage()));
          return rejected(gw, 
              callId,
              kind,
              toolVersion,
              effect,
              started,
              nanos,
              ToolResult.ErrorCode.INVALID_ARGUMENT,
              "工具输入不符合约束，请检查参数和授权范围后再决定是否重试。",
              traceArgs,
              checks,
              requestRef != null);
  }

  static <T> String finishSuccess(
      ToolGateway gw,
      UUID callId,
      ToolKind kind,
      String toolName,
      int toolVersion,
      ToolEffect effect,
      Instant started,
      long nanos,
      String traceArgs,
      List<GatewayCheck> checks,
      T data,
      long actionStartedAt,
      Function<T, String> summary,
      Function<T, String> resourceVersion,
      java.util.function.Function<T, java.util.Map<String, Object>> writeEvidence,
      dev.workbench.framework.trace.RequestRef requestRef) throws JsonProcessingException {
        Instant finished = Instant.now();
        String value =
            gw.json.writeValueAsString(
                new ToolResult<>(
                    2,
                    callId,
                    kind,
                    toolVersion,
                    ToolResult.Status.SUCCEEDED,
                    effect,
                    started,
                    finished,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - nanos),
                    data,
                    null));
        String safeSummary = summary.apply(data);
        String observedVersion = resourceVersion == null ? null : resourceVersion.apply(data);
        Long actionMs = actionStartedAt == 0 ? null : elapsedMs(actionStartedAt);
        if (kind == ToolKind.WORKSPACE_WRITE) {
          var receipt = writeEvidence == null ? null : writeEvidence.apply(data);
          String targetPath =
              receipt != null && receipt.get("targetPath") != null
                  ? String.valueOf(receipt.get("targetPath"))
                  : argValue(gw, traceArgs, "path");
          String beforeSha = receipt == null ? null : textValue(receipt.get("beforeSha256"));
          String afterSha = receipt == null ? null : textValue(receipt.get("afterSha256"));
          String beforeVersion =
              receipt != null && receipt.get("beforeResourceVersion") != null
                  ? String.valueOf(receipt.get("beforeResourceVersion"))
                  : encodeVersion(targetPath, beforeSha);
          String afterVersion =
              receipt != null && receipt.get("afterResourceVersion") != null
                  ? String.valueOf(receipt.get("afterResourceVersion"))
                  : encodeVersion(targetPath, afterSha);
          boolean atomicReplace =
              receipt != null && Boolean.TRUE.equals(receipt.get("atomicReplace"));
          boolean postWriteSampled =
              receipt != null && Boolean.TRUE.equals(receipt.get("postWriteSampled"));
          boolean matchesWrittenContent =
              receipt != null && Boolean.TRUE.equals(receipt.get("matchesWrittenContent"));
          String expectedWrittenSha256 =
              receipt == null ? null : textValue(receipt.get("expectedWrittenSha256"));
          String postWriteSampleError =
              receipt == null ? null : textValue(receipt.get("postWriteSampleError"));
          // 05：只有动作成功后回执里的真实写入前摘要才是 actualVersion；缺回执绝不复制期望版本。
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "CAS_VERSION_GUARD",
                  "CAS 版本守卫",
                  beforeSha != null ? "PASS" : "NOT_RECORDED",
                  beforeSha != null
                      ? "写入动作已按真实写入前摘要完成 CAS 复核"
                      : "写入回执未提供真实写入前摘要，CAS 无法记录",
                  null,
                  evidence(
                      "expectedVersion", argValue(gw, traceArgs, "expectedSha256"),
                      "actualVersion", beforeSha)));
          if (receipt != null && atomicReplace && targetPath != null) {
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "ATOMIC_WRITE_COMMIT",
                    "原子落盘写入",
                    "PASS",
                    "工作区文件已通过原子替换落盘",
                    actionMs,
                    evidence(
                        "targetPath", targetPath,
                        "beforeSha256", beforeSha,
                        "beforeResourceVersion", beforeVersion,
                        "afterSha256", afterSha,
                        "afterResourceVersion", afterVersion,
                        "atomicReplace", true,
                        "postWriteSampled", postWriteSampled,
                        "matchesWrittenContent", matchesWrittenContent,
                        "sampleError", postWriteSampleError)));
          } else {
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "ATOMIC_WRITE_COMMIT",
                    "原子落盘写入",
                    "NOT_RECORDED",
                    "缺少原子替换回执（atomicReplace != true），不伪造落盘通过",
                    null,
                    evidence(
                        "targetPath", targetPath,
                        "reason", "MISSING_ATOMIC_RECEIPT")));
          }
          if (receipt != null && postWriteSampled && afterSha != null) {
            // 同次磁盘读取已采样：摘要与本次写入正文一致才 PASS；不一致必须诚实 DENY，绝不冒充通过。
            var postWriteEvidence =
                evidence(
                    "afterResourceVersion", afterVersion,
                    "afterSha256", afterSha,
                    "expectedWrittenSha256", expectedWrittenSha256,
                    "postWriteSampled", true,
                    "matchesWrittenContent", matchesWrittenContent);
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    matchesWrittenContent ? "PASS" : "DENY",
                    matchesWrittenContent
                        ? "落盘后同次读盘摘要与本次写入内容一致"
                        : "落盘后同次读盘摘要与本次写入内容不一致，可能已被并发改写",
                    null,
                    postWriteEvidence));
          } else {
            addCheck(gw, 
                toolName,
                checks,
                gate(
                    "POST_WRITE_VERIFY",
                    "落盘后校验",
                    "NOT_RECORDED",
                    postWriteSampleError != null
                        ? "文件已原子写入，但写后重读失败，无法记录写后校验"
                        : "缺少真实写后重读采样，不伪造校验通过",
                    null,
                    evidence(
                        "afterResourceVersion", afterVersion,
                        "afterSha256", afterSha,
                        "postWriteSampled", postWriteSampled,
                        "sampleError", postWriteSampleError,
                        "reason", "MISSING_POST_WRITE_SAMPLE")));
          }
        } else {
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "ATOMIC_WRITE_COMMIT",
                  "原子落盘写入",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用原子落盘",
                  evidence("reason", "NON_WORKSPACE_WRITE")));
          addCheck(gw, 
              toolName,
              checks,
              gate(
                  "POST_WRITE_VERIFY",
                  "落盘后校验",
                  "NOT_APPLICABLE",
                  "非工作区文件写入，不适用落盘后校验",
                  evidence("reason", "NON_WORKSPACE_WRITE")));
        }
        gw.runtime.event(EventType.TOOL_FINISHED, safeSummary);
        if (requestRef != null) gw.runtime.toolResult(callId, safeSummary, observedVersion);
        else if (observedVersion == null) gw.runtime.toolResult(safeSummary);
        else gw.runtime.toolResult(safeSummary, observedVersion);
        recordTrace(gw, callId, traceArgs, checks, value);
        return value;
  }
}