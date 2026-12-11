package dev.workbench.tool;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventRef;
import dev.workbench.domain.EventType;
import dev.workbench.domain.StopCause;
import dev.workbench.framework.control.StopExecution;
import dev.workbench.framework.tool.ToolApprovalAction;
import dev.workbench.framework.tool.ToolApprovalDecision;
import dev.workbench.framework.tool.ToolApprovalStatus;
import dev.workbench.framework.tool.ToolRiskAssessment;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import dev.workbench.persistence.repository.PlanStateRepository;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.store.RunEvidenceRecordService;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Gate 5.5 工具级动态审批。
 *
 * <p>高危调用创建持久化审批单后，节点进入 {@code WAITING_TOOL_APPROVAL}。等待使用有界短轮询， 不调用 {@code Thread.sleep}
 * 死等，也不长期占用业务线程；超时后审批单过期并停止运行，等待人工审核。
 */
@Service
public class ToolApprovalService {
  private final ToolApprovalRequestRepository approvals;
  private final PlanStateRepository plans;
  private final RunEvidenceRecordService evidence;
  private final ObjectMapper json;
  private final long waitSeconds;
  /** 无活跃线程时的持久化兜底预检：读取节点写集白名单。 */
  private final dev.workbench.persistence.repository.PlanNodeSpecRepository specs;
  /** 执行期复验状态来自真实 ToolCallTrace，不伪造前端三态。 */
  private final dev.workbench.store.GlassboxTraceStore traces;
  /** H1 声明式安全 Hook；关闭时不影响既有 M2/M3 行为。 */
  private final dev.workbench.framework.tool.SecurityHookPort securityHooks;

  @org.springframework.beans.factory.annotation.Autowired
  public ToolApprovalService(
      ToolApprovalRequestRepository approvals,
      PlanStateRepository plans,
      RunEvidenceRecordService evidence,
      ObjectMapper json,
      @Value("${workbench.tool-approval.wait-seconds:300}") long waitSeconds,
      dev.workbench.persistence.repository.PlanNodeSpecRepository specs,
      dev.workbench.store.GlassboxTraceStore traces,
      dev.workbench.framework.tool.SecurityHookPort securityHooks) {
    this.approvals = approvals;
    this.plans = plans;
    this.evidence = evidence;
    this.json = json;
    this.waitSeconds = Math.max(1, waitSeconds);
    this.specs = specs;
    this.traces = traces;
    this.securityHooks = securityHooks;
  }

  public ToolApprovalService(
      ToolApprovalRequestRepository approvals,
      PlanStateRepository plans,
      RunEvidenceRecordService evidence,
      ObjectMapper json,
      long waitSeconds,
      dev.workbench.persistence.repository.PlanNodeSpecRepository specs) {
    this(approvals, plans, evidence, json, waitSeconds, specs, null, null);
  }

  /** 兼容既有单元测试的五参构造器；无规格仓库时只走活跃预检/基础兜底。 */
  public ToolApprovalService(
      ToolApprovalRequestRepository approvals,
      PlanStateRepository plans,
      RunEvidenceRecordService evidence,
      ObjectMapper json,
      long waitSeconds) {
    this(approvals, plans, evidence, json, waitSeconds, null, null, null);
  }

  /** 供用户界面列出审批单；历史记录没有审批单时为空。 */
  public List<ApprovalView> list(String runId) {
    var rows = approvals.findByRunIdOrderByRequestedAtDesc(runId);
    java.util.Map<String, String> statuses = revalidationByApproval(runId);
    return rows.stream().map(row -> view(row, statuses.get(row.getId()))).toList();
  }

  /**
   * 等待一次高危工具决策；已有同节点同工具决策时直接复用，避免重试重复弹窗。
   *
   * @param check 运行取消/暂停/截止时间检查；等待期间周期性执行
   */
  public ToolApprovalDecision await(
      String runId,
      UUID nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String argsJson,
      ToolRiskAssessment risk,
      Runnable check) {
    return await(runId, nodeId, agentId, toolName, toolVersion, argsJson, risk, check, "", null);
  }

  public ToolApprovalDecision await(
      String runId,
      UUID nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String argsJson,
      ToolRiskAssessment risk,
      Runnable check,
      String specSha256) {
    return await(runId, nodeId, agentId, toolName, toolVersion, argsJson, risk, check, specSha256, null);
  }

  public ToolApprovalDecision await(
      String runId,
      UUID nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String argsJson,
      ToolRiskAssessment risk,
      Runnable check,
      java.util.function.Consumer<String> editedValidate) {
    return await(
        runId, nodeId, agentId, toolName, toolVersion, argsJson, risk, check, "", editedValidate);
  }

  /**
   * 携带工具规格摘要与改参同步预检器的审批等待。
   *
   * <p>规格摘要参与复用匹配：工具版本、配置或 MCP schema 一旦变化，旧批准单不再复用，必须重新审批。
   * 改参预检器在审批单落库后按审批单 ID 登记，并在等待结束的 {@code finally} 中按同一身份注销，
   * 供审批接口在受理前同步复用与 {@code ToolGateway} 100% 同源的校验。
   */
  public ToolApprovalDecision await(
      String runId,
      UUID nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String argsJson,
      ToolRiskAssessment risk,
      Runnable check,
      String specSha256,
      java.util.function.Consumer<String> editedValidate) {
    return await(
        runId,
        nodeId,
        agentId,
        toolName,
        toolVersion,
        argsJson,
        risk,
        check,
        specSha256,
        editedValidate,
        null,
        java.util.List.of());
  }

  /**
   * 携带真实运行态 effect 与目标路径的审批等待。
   *
   * <p>只读 MCP 工具与工作区写工具共用同一张审批单，但两者的 {@link
   * dev.workbench.framework.tool.ToolEffect} 不能由工具名前缀猜测。审批等待必须把 {@code ToolGateway}
   * 本次实际使用的 effect 与安全目标路径按 {@code approvalId} 登记，审批决策才能与执行期复验使用同一份事实。
   */
  public ToolApprovalDecision await(
      String runId,
      UUID nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String argsJson,
      ToolRiskAssessment risk,
      Runnable check,
      String specSha256,
      java.util.function.Consumer<String> editedValidate,
      dev.workbench.framework.tool.ToolEffect effect,
      java.util.List<String> targetPaths) {
    String digest = specSha256 == null ? "" : specSha256.strip();
    var existing = latestReusable(runId, nodeId, toolName, toolVersion, argsJson, digest);
    if (existing != null) return decision(existing);
    String id = UUID.randomUUID().toString();
    Instant now = Instant.now();
    var row =
        new ToolApprovalRequestEntity(
            id,
            runId,
            nodeId.toString(),
            agentId,
            toolName,
            toolVersion,
            argsJson,
            risk.level().name(),
            limited(risk.reason(), 500),
            now.toString(),
            now.plusSeconds(waitSeconds).toString(),
            digest.isEmpty() ? null : digest);
    // 先登记、后发布：审批单一旦可被 decide 查询，活跃上下文必须已经完全就位。
    var context =
        dev.workbench.framework.tool.ApprovalEditPrechecks.registerContext(
            id, effect, targetPaths, editedValidate);
    try {
      // save 也处于 finally 保护内：发布失败时必须清掉刚登记的上下文，避免泄漏。
      approvals.save(row);
      boolean waiting = plans.waitForToolApproval(runId, nodeId.toString(), agentId);
      evidence.event(
          runId,
          EventType.TOOL_APPROVAL_REQUESTED,
          localized(
              "高危工具 " + toolName + " 已挂起，等待用户审批。",
              "High-risk tool " + toolName + " is suspended for user approval."),
          EventRef.empty().withNode(nodeId).withAgent(UUID.fromString(agentId)));
      long deadline = System.nanoTime() + Duration.ofSeconds(waitSeconds).toNanos();
      while (System.nanoTime() < deadline) {
        check.run();
        var current = approvals.findByIdAndRunId(id, runId).orElse(null);
        if (current != null && current.getStatus() != ToolApprovalStatus.PENDING) {
          plans.resumeFromToolApproval(runId, nodeId.toString());
          evidence.event(
              runId,
              EventType.TOOL_APPROVAL_DECIDED,
              localized(
                  "工具审批已决策：" + current.getStatus() + "。",
                  "Tool approval decided: " + current.getStatus() + "."),
              EventRef.empty().withNode(nodeId).withAgent(UUID.fromString(agentId)));
          return decision(current);
        }
        try {
          dev.workbench.framework.concurrent.BoundedWait.pauseInterruptibly(250);
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          plans.resumeFromToolApproval(runId, nodeId.toString());
          throw new StopExecution(StopCause.INTERRUPTED, "审批等待期间进程中断，工具未执行。");
        }
      }
      var expired = approvals.findById(id).orElse(null);
      if (expired != null && expired.getStatus() == ToolApprovalStatus.PENDING) {
        expired.expire(Instant.now().toString());
        approvals.save(expired);
      }
      plans.resumeFromToolApproval(runId, nodeId.toString());
      throw new StopExecution(
          StopCause.HUMAN_REVIEW_REQUIRED,
          localized(
              "高危工具审批超时，工具未执行；请人工核对后重新发起。",
              "High-risk tool approval timed out; the tool was not executed. Review and retry."));
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregisterContext(id, context);
    }
  }

  /** 用户决策；只允许 PENDING 且未过期的审批单，并以条件更新保证并发安全。 */
  @org.springframework.transaction.annotation.Transactional
  public ApprovalView decide(
      String runId,
      String approvalId,
      ToolApprovalAction action,
      String editedArgsJson,
      String reason) {
    var row =
        approvals
            .findByIdAndRunId(approvalId, runId)
            .orElseThrow(() -> new IllegalArgumentException("审批单不存在。"));
    if (row.getStatus() != ToolApprovalStatus.PENDING)
      throw new IllegalStateException("审批单已经处理，不能重复决策。");
    if (Instant.parse(row.getExpiresAt()).isBefore(Instant.now())) {
      row.expire(Instant.now().toString());
      approvals.save(row);
      throw new IllegalStateException("审批单已过期，工具不会执行。");
    }
    if (action == null) throw new IllegalArgumentException("请选择批准、改参放行或拒绝。");
    dev.workbench.framework.tool.SecurityHookDecision approvalHook = null;
    if (action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS) {
      if (editedArgsJson == null || editedArgsJson.isBlank())
        throw new dev.workbench.framework.api.CodedClientException(
            "INVALID_EDITED_ARGS_JSON", "改参放行必须提供修改后的参数 JSON。", "args");
      com.fasterxml.jackson.databind.JsonNode edited;
      try {
        edited = json.readTree(editedArgsJson);
      } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
        throw new dev.workbench.framework.api.CodedClientException(
            "INVALID_EDITED_ARGS_JSON", "修改后的参数不是有效 JSON。", "args");
      }
      if (edited == null || !edited.isObject())
        throw new dev.workbench.framework.api.CodedClientException(
            "INVALID_EDITED_ARGS_JSON", "修改后的参数必须是 JSON 对象。", "args");
      // 第一段：同步无副作用预检。失败必须在条件更新之前抛出，审批单保持 PENDING。
      approvalHook = precheckEditedArgs(row, editedArgsJson, edited);
      if (reason == null || reason.isBlank()) reason = "用户在审批抽屉中修改了参数。";
    }
    if (action == ToolApprovalAction.REJECT && (reason == null || reason.isBlank()))
      throw new IllegalArgumentException("拒绝执行时必须填写理由，理由会回传模型。");
    ToolApprovalStatus status =
        switch (action) {
          case APPROVE -> ToolApprovalStatus.APPROVED;
          case APPROVE_WITH_EDITED_ARGS -> ToolApprovalStatus.APPROVED_WITH_EDITED_ARGS;
          case REJECT -> ToolApprovalStatus.REJECTED;
        };
    boolean approved =
        action == ToolApprovalAction.APPROVE
            || action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS;
    if (approved
        && action == ToolApprovalAction.APPROVE
        && securityHooks != null
        && securityHooks.enabled()) {
      // 原参批准同样要用“本次决定”的规则集摘要，不能在后续二次读取当前引擎摘要。
      approvalHook = evaluateApprovalHook(row, row.getOriginalArgsJson(), "args");
    }
    String hookRuleSetSha256 = null;
    if (approved && securityHooks != null && securityHooks.enabled()) {
      if (approvalHook == null)
        throw new dev.workbench.framework.api.CodedClientException(
            "SECURITY_HOOK_DENIED",
            "安全 Hook 未返回本次审批的规则集摘要，不能受理本次审批。",
            "args");
      if (approvalHook.action() == dev.workbench.framework.tool.SecurityHookDecision.Action.HARD_DENY)
        throw new dev.workbench.framework.api.CodedClientException(
            "SECURITY_HOOK_DENIED",
            "安全 Hook 拒绝本次审批（规则 "
                + approvalHook.ruleId()
                + "）："
                + (approvalHook.reason() == null ? "命中声明式安全规则。" : approvalHook.reason()),
            approvalHook.field() == null ? "args" : approvalHook.field());
      hookRuleSetSha256 = approvalHook.ruleSetSha256();
      if (hookRuleSetSha256 == null || hookRuleSetSha256.isBlank())
        throw new dev.workbench.framework.api.CodedClientException(
            "SECURITY_HOOK_DENIED",
            "安全 Hook 规则集摘要为空，不能受理本次审批；请修复规则后重新审批。",
            "args");
    }
    int updated =
        hookRuleSetSha256 == null
            ? approvals.decideIfPendingWithDigest(
                row.getId(),
                runId,
                ToolApprovalStatus.PENDING,
                status,
                action.name(),
                action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS ? editedArgsJson : null,
                reason,
                Instant.now().toString(),
                approved
                    ? finalArgsSha256(
                        action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS
                            ? editedArgsJson
                            : row.getOriginalArgsJson())
                    : null)
            : approvals.decideIfPendingWithDigestAndHook(
                row.getId(),
                runId,
                ToolApprovalStatus.PENDING,
                status,
                action.name(),
                action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS ? editedArgsJson : null,
                reason,
                Instant.now().toString(),
                approved
                    ? finalArgsSha256(
                        action == ToolApprovalAction.APPROVE_WITH_EDITED_ARGS
                            ? editedArgsJson
                            : row.getOriginalArgsJson())
                    : null,
                hookRuleSetSha256);
    if (updated != 1) throw new IllegalStateException("审批单已经处理或已过期，不能重复决策。");
    return find(runId, row.getId());
  }

  /**
   * 第一段同步预检：活跃线程优先复用 ToolGateway 同源 editedValidate；否则用持久化兜底。
   *
   * <p>任何失败都在 {@code decideIfPendingWithDigest} 之前抛出，审批单保持 PENDING，用户可修改重提。
   */
  private dev.workbench.framework.tool.SecurityHookDecision precheckEditedArgs(
      ToolApprovalRequestEntity row, String editedJson, com.fasterxml.jackson.databind.JsonNode edited) {
    com.fasterxml.jackson.databind.JsonNode original;
    try {
      original = json.readTree(row.getOriginalArgsJson());
      if (original == null || !original.isObject())
        throw new dev.workbench.framework.api.CodedClientException(
            "EDITED_ARGS_PRECHECK_DENIED", "审批单原参数必须是 JSON 对象。", "args");
      var originalKeys = new java.util.TreeSet<String>();
      var editedKeys = new java.util.TreeSet<String>();
      original.fieldNames().forEachRemaining(originalKeys::add);
      edited.fieldNames().forEachRemaining(editedKeys::add);
      if (!originalKeys.equals(editedKeys))
        throw new dev.workbench.framework.api.CodedClientException(
            "EDITED_ARGS_PRECHECK_DENIED",
            "改参不得新增或删除参数键（锁定键不可编辑）。",
            "args");
      // 工具入参契约是文本参数：数组/对象/布尔/null 一律不是合法改参，绝不靠 asText() 蒙混。
      var fieldNames = edited.fields();
      while (fieldNames.hasNext()) {
        var field = fieldNames.next();
        if (!field.getValue().isTextual())
          throw new dev.workbench.framework.api.CodedClientException(
              "EDITED_ARGS_PRECHECK_DENIED",
              "参数 " + field.getKey() + " 必须是 JSON 字符串。",
              field.getKey());
      }
      if (edited.has("content"))
        dev.workbench.framework.tool.ApprovalEditPrechecks.requireWriteByteLimit(
            edited.path("content").asText());
      if (edited.has("expectedSha256")
          && !edited.path("expectedSha256").asText().matches("[0-9a-fA-F]{64}"))
        throw new dev.workbench.framework.api.CodedClientException(
            "EDITED_ARGS_PRECHECK_DENIED", "期望版本摘要格式无效。", "expectedSha256");
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "审批单原参数不是有效 JSON。", "args");
    } catch (dev.workbench.framework.api.CodedClientException coded) {
      throw coded;
    } catch (IllegalArgumentException plain) {
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", plain.getMessage(), fieldFor(plain.getMessage()));
    }

    try {
      if (dev.workbench.framework.tool.ApprovalEditPrechecks.validate(row.getId(), editedJson)) {
        return evaluateEditedHook(row, editedJson, edited);
      }
    } catch (dev.workbench.framework.api.CodedClientException coded) {
      throw coded;
    } catch (IllegalArgumentException activeFailure) {
      String message =
          activeFailure.getMessage() == null ? "修改后的参数未通过预检。" : activeFailure.getMessage();
      String field =
          (message.contains("授权范围") || message.contains("路径") || message.toLowerCase().contains("path"))
                  && edited.has("path")
              ? "path"
              : fieldFor(message);
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", message, field);
    }
    // H1 启用且确实缺活跃上下文时，非内建工具的改参与原参必须给出同一 fail-closed 错误码；
    // 只有 H1 关闭时才保留既有 M2 的 EDITED_ARGS_PRECHECK_UNAVAILABLE 语义。
    if (securityHooks != null && securityHooks.enabled()) {
      var context = dev.workbench.framework.tool.ApprovalEditPrechecks.context(row.getId());
      boolean noActiveContext = context == null || context.effect() == null;
      if (noActiveContext && exactBuiltinEffect(row.getToolName()) == null) {
        throw new dev.workbench.framework.api.CodedClientException(
            "SECURITY_HOOK_CONTEXT_UNAVAILABLE",
            "当前审批单没有活跃安全上下文，无法在脱离运行态时确定工具的真实 effect；"
                + "请等待运行线程或按原参数重新发起审批。",
            "tool");
      }
    }
    // 无活跃预检器时，只有能完整重建同等 Schema/路径/限额校验的工作区写工具才允许兜底；
    // 复杂 MCP / HTTP / 未知工具必须显式拒绝受理，绝不静默放行。
    if (!isWorkspaceWriteTool(row.getToolName()))
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_UNAVAILABLE",
          "当前工具在没有活跃执行线程时无法完成同等改参预检；请等待运行线程或按原参数审批。",
          "args");
    precheckWithoutActiveCall(row, original, edited);
    return evaluateEditedHook(row, editedJson, edited);
  }

  /** 原参 APPROVE 的同一套 H1 求值；目标路径优先使用活跃审批上下文。 */
  private dev.workbench.framework.tool.SecurityHookDecision evaluateApprovalHook(
      ToolApprovalRequestEntity row, String argsJson, String field) {
    if (securityHooks == null || !securityHooks.enabled()) return null;
    com.fasterxml.jackson.databind.JsonNode args = parseApprovalArgs(argsJson, field);
    var context = dev.workbench.framework.tool.ApprovalEditPrechecks.context(row.getId());
    var decision =
        securityHooks.evaluate(
            new dev.workbench.framework.tool.SecurityHookRequest(
                row.getToolName(),
                effectForApproval(row, context),
                argsJson,
                targetPathsFor(row, args, context, false),
                dev.workbench.framework.tool.SecurityHookRequest.Stage.PRE_ACTION));
    failClosedOnHardDeny(decision, "安全 Hook 拒绝本次审批");
    return decision;
  }

  /** 改参最终生效参数再过一次 H1；HARD_DENY 必须在条件更新前抛 400 并保持 PENDING。 */
  private dev.workbench.framework.tool.SecurityHookDecision evaluateEditedHook(
      ToolApprovalRequestEntity row,
      String editedJson,
      com.fasterxml.jackson.databind.JsonNode edited) {
    if (securityHooks == null || !securityHooks.enabled()) return null;
    var context = dev.workbench.framework.tool.ApprovalEditPrechecks.context(row.getId());
    var decision =
        securityHooks.evaluate(
            new dev.workbench.framework.tool.SecurityHookRequest(
                row.getToolName(),
                effectForApproval(row, context),
                editedJson,
                targetPathsFor(row, edited, context, true),
                dev.workbench.framework.tool.SecurityHookRequest.Stage.PRE_ACTION));
    failClosedOnHardDeny(decision, "安全 Hook 拒绝改参");
    return decision;
  }

  private com.fasterxml.jackson.databind.JsonNode parseApprovalArgs(String argsJson, String field) {
    com.fasterxml.jackson.databind.JsonNode args;
    try {
      args = json.readTree(argsJson);
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "审批单原参数不是有效 JSON。", field);
    }
    if (args == null || !args.isObject())
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "审批单原参数必须是 JSON 对象。", field);
    return args;
  }

  private void failClosedOnHardDeny(
      dev.workbench.framework.tool.SecurityHookDecision decision, String prefix) {
    if (decision.action() == dev.workbench.framework.tool.SecurityHookDecision.Action.HARD_DENY)
      throw new dev.workbench.framework.api.CodedClientException(
          "SECURITY_HOOK_DENIED",
          prefix
              + "（规则 "
              + decision.ruleId()
              + "）："
              + (decision.reason() == null ? "命中声明式安全规则。" : decision.reason()),
          decision.field() == null ? "args" : decision.field());
  }

  /**
   * 审批阶段的 effect 只允许来自可信运行态或精确内建契约。
   *
   * <p>MCP / 私有 HTTP 等工具的真实 effect 由运行态装配与风险策略决定，脱离活跃调用无法从名称恢复；
   * H1 启用时必须 fail-closed，绝不能把 {@code mcp::} 前缀盲猜成 WRITE。
   */
  private dev.workbench.framework.tool.ToolEffect effectForApproval(
      ToolApprovalRequestEntity row,
      dev.workbench.framework.tool.ApprovalEditPrechecks.Context context) {
    if (context != null && context.effect() != null) return context.effect();
    var builtin = exactBuiltinEffect(row.getToolName());
    if (builtin != null) return builtin;
    throw new dev.workbench.framework.api.CodedClientException(
        "SECURITY_HOOK_CONTEXT_UNAVAILABLE",
        "当前审批单没有活跃安全上下文，无法在脱离运行态时确定工具的真实 effect；"
            + "请等待运行线程或按原参数重新发起审批。",
        "tool");
  }

  private static dev.workbench.framework.tool.ToolEffect exactBuiltinEffect(String toolName) {
    if (toolName == null) return null;
    String name = toolName.strip();
    if ("write_authorized_file".equals(name))
      return dev.workbench.framework.tool.ToolContracts.effectFor(
          dev.workbench.domain.ToolKind.WORKSPACE_WRITE);
    for (dev.workbench.domain.ToolKind kind : dev.workbench.domain.ToolKind.values()) {
      if (kind.name().equals(name) || kind.recordName().equals(name))
        return dev.workbench.framework.tool.ToolContracts.effectFor(kind);
    }
    return null;
  }

  /**
   * 与 ToolGateway 的真实目标路径同源：原参优先活跃上下文；改参优先显式 path/paths；无活跃上下文时
   * 固定路径单文件写回读节点写集白名单。H1 启用但无法恢复非空路径时必须 400 并保持 PENDING。
   */
  private java.util.List<String> targetPathsFor(
      ToolApprovalRequestEntity row,
      com.fasterxml.jackson.databind.JsonNode args,
      dev.workbench.framework.tool.ApprovalEditPrechecks.Context context,
      boolean edited) {
    java.util.List<String> explicit = explicitTargetPaths(args);
    boolean trusted = context != null && context.effect() != null;
    if (!edited && trusted) return context.targetPaths();
    if (edited && !explicit.isEmpty()) return explicit;
    if (trusted) return context.targetPaths();
    java.util.List<String> restored = offlineTargetPaths(row);
    if (restored.isEmpty() && isWorkspaceWriteTool(row.getToolName())) {
      throw new dev.workbench.framework.api.CodedClientException(
          "SECURITY_HOOK_CONTEXT_UNAVAILABLE",
          "当前审批单没有活跃安全上下文，且无法恢复固定路径写工具的节点写集；"
              + "请在运行线程内审批，或修复节点规格后重新发起。",
          "path");
    }
    return explicit.isEmpty() ? restored : explicit;
  }

  private static java.util.List<String> explicitTargetPaths(
      com.fasterxml.jackson.databind.JsonNode args) {
    java.util.List<String> paths = new java.util.ArrayList<>();
    if (args.has("path") && args.path("path").isTextual()) paths.add(args.path("path").asText());
    if (args.has("paths") && args.path("paths").isArray()) {
      args.path("paths").forEach(item -> {
        if (item.isTextual()) paths.add(item.asText());
      });
    }
    return paths.isEmpty()
        ? java.util.List.of()
        : java.util.List.copyOf(new java.util.LinkedHashSet<>(paths));
  }

  private java.util.List<String> offlineTargetPaths(ToolApprovalRequestEntity row) {
    if (plans == null || specs == null) return java.util.List.of();
    return plans.findNodes(row.getRunId()).stream()
        .filter(node -> java.util.Objects.equals(node.id(), row.getNodeId()))
        .findFirst()
        .map(
            node ->
                specs.findByRunId(row.getRunId()).stream()
                    .filter(
                        spec ->
                            java.util.Objects.equals(spec.getPlanNodeId(), node.id())
                                || java.util.Objects.equals(spec.getNodeKey(), node.nodeKey()))
                    .flatMap(
                        spec -> {
                          try {
                            return json.<List<String>>readValue(
                                    spec.getWriteFilesJson(),
                                    json.getTypeFactory()
                                        .constructCollectionType(List.class, String.class))
                                .stream();
                          } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
                            return java.util.stream.Stream.<String>empty();
                          }
                        })
                    .map(ToolApprovalService::normalizePath)
                    .filter(java.util.Objects::nonNull)
                    .distinct()
                    .toList())
        .orElse(java.util.List.of());
  }

  /** 只有两种内建写工具允许持久化兜底；名称必须精确匹配，绝不按子串放行相似外部工具。 */
  private static final java.util.Set<String> EXACT_WORKSPACE_WRITE_TOOLS =
      java.util.Set.of(
          "write_authorized_file", dev.workbench.domain.ToolKind.WORKSPACE_WRITE.name());

  private static boolean isWorkspaceWriteTool(String toolName) {
    if (toolName == null) return false;
    return EXACT_WORKSPACE_WRITE_TOOLS.contains(toolName.strip());
  }

  /**
   * 无活跃预检器时的持久化兜底：按内建写工具的真实参数契约逐项重建校验。
   *
   * <p>固定路径单文件写只允许 {@code expectedSha256/content}；显式路径多文件写只允许
   * {@code path/expectedSha256/content}。任一键缺失、增补或类型不符都必须拒绝，绝不把未知结构当合法写入。
   */
  private void precheckWithoutActiveCall(
      ToolApprovalRequestEntity row,
      com.fasterxml.jackson.databind.JsonNode original,
      com.fasterxml.jackson.databind.JsonNode edited) {
    boolean explicitPath = original.has("path");
    var expectedKeys =
        explicitPath
            ? java.util.Set.of("path", "expectedSha256", "content")
            : java.util.Set.of("expectedSha256", "content");
    var actualKeys = new java.util.TreeSet<String>();
    edited.fieldNames().forEachRemaining(actualKeys::add);
    if (!actualKeys.equals(expectedKeys))
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED",
          explicitPath
              ? "显式路径写工具的参数必须严格为 path、expectedSha256、content。"
              : "固定路径写工具的参数必须严格为 expectedSha256、content。",
          "args");
    String expected = edited.path("expectedSha256").asText(null);
    if (expected == null || !expected.matches("[0-9a-fA-F]{64}"))
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "期望版本摘要格式无效。", "expectedSha256");
    if (!edited.path("content").isTextual())
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "content 不能为空。", "content");
    dev.workbench.framework.tool.ApprovalEditPrechecks.requireWriteByteLimit(
        edited.path("content").asText());
    if (!explicitPath) return;
    String path = edited.path("path").asText(null);
    String normalized = normalizePath(path);
    if (normalized == null || specs == null || plans == null)
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "修改后的路径不在节点写授权白名单内。", "path");
    var node =
        plans.findNodes(row.getRunId()).stream()
            .filter(item -> java.util.Objects.equals(item.id(), row.getNodeId()))
            .findFirst()
            .orElse(null);
    if (node == null)
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "审批单对应节点不存在，无法核验写授权。", "path");
    boolean allowed =
        specs.findByRunId(row.getRunId()).stream()
            .filter(
                spec ->
                    java.util.Objects.equals(spec.getPlanNodeId(), node.id())
                        || java.util.Objects.equals(spec.getNodeKey(), node.nodeKey()))
            .flatMap(
                spec -> {
                  try {
                    return json.<List<String>>readValue(
                            spec.getWriteFilesJson(),
                            json.getTypeFactory()
                                .constructCollectionType(List.class, String.class))
                        .stream();
                  } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
                    return java.util.stream.Stream.<String>empty();
                  }
                })
            .map(ToolApprovalService::normalizePath)
            .anyMatch(normalized::equals);
    if (!allowed)
      throw new dev.workbench.framework.api.CodedClientException(
          "EDITED_ARGS_PRECHECK_DENIED", "修改后的路径不在节点写授权白名单内。", "path");
  }

  private static String normalizePath(String path) {
    if (path == null || path.isBlank()) return null;
    String value = path.replace('\\', '/');
    while (value.startsWith("./")) value = value.substring(2);
    if (value.startsWith("/") || value.contains("..") || value.contains("//")) return null;
    return value;
  }

  private static String fieldFor(String message) {
    if (message == null) return "args";
    if (message.contains("路径") || message.toLowerCase(java.util.Locale.ROOT).contains("path"))
      return "path";
    if (message.contains("expectedSha256") || message.contains("版本摘要"))
      return "expectedSha256";
    if (message.contains("字节") || message.contains("content") || message.contains("内容"))
      return "content";
    return "args";
  }

  /** 生效参数摘要：按规范化 JSON（键排序、数组保序、拒重复键）计算。 */
  private String finalArgsSha256(String argsJson) {
    if (argsJson == null || argsJson.isBlank()) return null;
    try {
      return dev.workbench.framework.tool.CanonicalJson.digest(json, argsJson);
    } catch (RuntimeException e) {
      throw new IllegalArgumentException("参数不是有效 JSON，无法记录生效参数摘要。", e);
    }
  }

  /**
   * 级联作废某运行的遗留待审批单：取消、超时与重启清理都必须终结 PENDING，避免审批单悬空。
   *
   * @return 被作废的审批单数量
   */
  public int cancelPending(String runId) {
    if (runId == null || runId.isBlank()) return 0;
    int expired =
        approvals.expirePendingForRun(
            runId,
            ToolApprovalStatus.PENDING,
            ToolApprovalStatus.EXPIRED,
            Instant.now().toString());
    if (expired > 0)
      evidence.event(
          runId,
          EventType.TOOL_APPROVAL_DECIDED,
          localized(
              "已作废 " + expired + " 条遗留待审批单，工具不会执行。",
              "Cancelled " + expired + " pending tool approvals; the tools will not run."),
          dev.workbench.domain.EventRef.empty());
    return expired;
  }

  public ApprovalView find(String runId, String approvalId) {
    return approvals
        .findByIdAndRunId(approvalId, runId)
        .map(row -> view(row, revalidationByApproval(runId).get(row.getId())))
        .orElseThrow(() -> new IllegalArgumentException("审批单不存在。"));
  }

  /**
   * 复用历史批准单。
   *
   * <p>V2 请求（携带规格摘要）必须逐字匹配运行、节点、工具名、版本、规格摘要与原参数；
   * 摘要为空的历史批准单一律不复用，宁可重新审批也不让工具升级后的旧授权继续生效。
   */
  private ToolApprovalRequestEntity latestReusable(
      String runId,
      UUID nodeId,
      String toolName,
      int toolVersion,
      String argsJson,
      String specSha256) {
    return approvals.findByRunIdOrderByRequestedAtDesc(runId).stream()
        .filter(
            row ->
                java.util.Objects.equals(nodeId.toString(), row.getNodeId())
                    && toolName.equals(row.getToolName())
                    && row.getToolVersion() == toolVersion
                    && java.util.Objects.equals(argsJson, row.getOriginalArgsJson())
                    && row.getStatus() != ToolApprovalStatus.EXPIRED
                    && row.getStatus() != ToolApprovalStatus.PENDING)
        .filter(row -> specMatches(specSha256, row.getToolSpecSha256(), toolName))
        .filter(this::finalArgsMatches)
        .filter(this::hookRuleSetMatches)
        .findFirst()
        .orElse(null);
  }

  /** H1 启用时，旧审批单 NULL 或热更新后的摘要失配一律不复用，必须重新审批。 */
  private boolean hookRuleSetMatches(ToolApprovalRequestEntity row) {
    if (securityHooks == null || !securityHooks.enabled()) return true;
    String current = securityHooks.ruleSetSha256();
    return current != null && current.equals(row.getHookRuleSetSha256());
  }

  /**
   * 复用前按「实际生效参数」重算摘要并与库内比对：普通批准取原参、改参批准取编辑参。
   *
   * <p>历史批准单没有生效摘要（NULL）时一律不复用；摘要不符说明审批记录被改写或参数已变化，必须重新审批。
   */
  private boolean finalArgsMatches(ToolApprovalRequestEntity row) {
    String effective =
        row.getEditedArgsJson() == null || row.getEditedArgsJson().isBlank()
            ? row.getOriginalArgsJson()
            : row.getEditedArgsJson();
    String expected = finalArgsSha256(effective);
    if (expected == null) return false;
    if (row.getFinalArgsSha256() == null || row.getFinalArgsSha256().isBlank())
      // 仅 v1 历史（无规格摘要）允许继续复用；V2/带规格工具必须重算比对，空摘要一律重建。
      return row.getToolSpecSha256() == null || row.getToolSpecSha256().isBlank();
    return expected.equals(row.getFinalArgsSha256());
  }

  /**
   * 规格摘要严格比对：空摘要不再自动视为「匹配」。
   *
   * <p>历史工具两侧都为空（v1 未记录规格）仍可复用；只要一侧带摘要而另一侧为空或不同，就必须重建审批，
   * 杜绝 V2/带规格工具遇到空摘要时跳过比较的漏洞。
   */
  private static boolean specMatches(String requested, String stored, String toolName) {
    String left = requested == null ? "" : requested.strip();
    String right = stored == null ? "" : stored.strip();
    // MCP 与私有工具必须带非空规格摘要；空摘要绝不与任何历史审批（包括空摘要）判为相等。
    if (requiresSpecDigest(toolName) && left.isEmpty()) return false;
    return left.equals(right);
  }

  /** 内置 V1 工具没有规格摘要；MCP 与私有工具按命名空间判定为摘要绑定类。 */
  private static boolean requiresSpecDigest(String toolName) {
    if (toolName == null) return false;
    return toolName.startsWith("mcp::")
        || toolName.contains("_private_")
        || toolName.startsWith("private-");
  }

  private static ToolApprovalDecision decision(ToolApprovalRequestEntity row) {
    return switch (row.getStatus()) {
      case APPROVED ->
          new ToolApprovalDecision(
              ToolApprovalAction.APPROVE, null, null, row.getId(), row.getHookRuleSetSha256());
      case APPROVED_WITH_EDITED_ARGS ->
          new ToolApprovalDecision(
              ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
              row.getEditedArgsJson(),
              row.getDecisionReason(),
              row.getId(),
              row.getHookRuleSetSha256());
      case REJECTED ->
          new ToolApprovalDecision(
              ToolApprovalAction.REJECT,
              null,
              row.getDecisionReason(),
              row.getId(),
              row.getHookRuleSetSha256());
      default -> ToolApprovalDecision.reject("审批状态无效，工具未执行。");
    };
  }

  private ApprovalView view(ToolApprovalRequestEntity row, String revalidationStatus) {
    return new ApprovalView(
        row.getId(),
        row.getRunId(),
        row.getNodeId(),
        row.getAgentId(),
        row.getToolName(),
        row.getToolVersion(),
        row.getOriginalArgsJson(),
        row.getEditedArgsJson(),
        row.getRiskLevel(),
        row.getRiskReason(),
        row.getStatus().name(),
        row.getDecisionAction(),
        row.getDecisionReason(),
        row.getRequestedAt(),
        row.getDecidedAt(),
        row.getExpiresAt(),
        row.getToolSpecSha256(),
        row.getFinalArgsSha256(),
        revalidationStatus,
        row.getHookRuleSetSha256());
  }

  /**
   * 一次运行只扫描一次工具轨迹，按 {@code evidence.approvalId} 建立审批单到复验结论的映射。
   *
   * <p>找不到本单关联记录时值为 null；绝不再用同运行另一张审批单的结论冒充本单。
   */
  private java.util.Map<String, String> revalidationByApproval(String runId) {
    var statuses = new java.util.LinkedHashMap<String, String>();
    if (traces == null || runId == null || runId.isBlank()) return statuses;
    for (var trace : traces.toolTracesByRun(runId).values()) {
      for (var check : trace.gatewayChecks()) {
        if (!"EDITED_ARGS_REVALIDATION".equals(check.gate()) || check.evidence() == null) continue;
        Object id = check.evidence().get("approvalId");
        if (id == null || String.valueOf(id).isBlank()) continue;
        String key = String.valueOf(id);
        String next = check.status();
        String previous = statuses.get(key);
        // 同一审批单万一出现多条记录，DENY 拥有最高优先级，绝不静默降级为 PASS。
        if (previous == null || "DENY".equals(next) || !"DENY".equals(previous))
          statuses.put(key, next);
      }
    }
    return statuses;
  }

  private static String limited(String text, int max) {
    return text == null ? "" : text.length() <= max ? text : text.substring(0, max - 1) + "…";
  }

  private static String localized(String zh, String en) {
    // 事件正文由任务语言驱动；这里保留中英双写，前端按当前语言渲染标题与状态。
    return zh + " / " + en;
  }

  public record ApprovalView(
      String id,
      String runId,
      String nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String originalArgsJson,
      String editedArgsJson,
      String riskLevel,
      String riskReason,
      String status,
      String decisionAction,
      String decisionReason,
      String requestedAt,
      String decidedAt,
      String expiresAt,
      String toolSpecSha256,
      String finalArgsSha256,
      String revalidationStatus,
      String hookRuleSetSha256) {}
}
