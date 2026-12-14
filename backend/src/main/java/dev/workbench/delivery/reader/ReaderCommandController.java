package dev.workbench.delivery.reader;

import dev.workbench.auth.AuthService;
import dev.workbench.delivery.reader.ReaderDecisionTokenService.StaleDecisionException;
import dev.workbench.delivery.reader.ReaderDtos.CommandResultDto;
import dev.workbench.delivery.reader.ReaderDtos.PlanConfirmationCommandRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.ReaderErrorDto;
import dev.workbench.delivery.reader.ReaderDtos.RunControlCommandRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.ToolApprovalCommandRequestDto;
import dev.workbench.framework.tool.ToolApprovalAction;
import dev.workbench.framework.tool.ToolApprovalStatus;
import dev.workbench.orchestration.RunService;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.tool.ToolApprovalService;
import jakarta.servlet.http.HttpServletResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.ModelAttribute;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * B1 真实条件命令控制器（02 §4）：
 *
 * <p>保留 1.x {@code WorkbenchRunController} 与 {@code ToolApprovalController} 兼容，为 2.0
 * 提供带 {@code expectedRevision} 与 {@code decisionToken} 校验的条件更新与执行前影响范围预览。
 */
@RestController
@RequestMapping("/api/runs/{runId}/reader/commands")
public class ReaderCommandController {
  private final OwnershipService ownership;
  private final ReaderProjectionStore store;
  private final ToolApprovalService approvals;
  private final RunService runService;
  private final ReaderDecisionTokenService tokens;

  public ReaderCommandController(
      OwnershipService ownership,
      ReaderProjectionStore store,
      ToolApprovalService approvals,
      RunService runService) {
    this.ownership = ownership;
    this.store = store;
    this.approvals = approvals;
    this.runService = runService;
    this.tokens = new ReaderDecisionTokenService(store.cursorHmacKey());
  }

  @ModelAttribute
  void applyNoStoreHeader(HttpServletResponse response) {
    response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
  }

  @PostMapping("/tool-approvals/{approvalId}")
  public CommandResultDto decideToolApproval(
      @PathVariable String runId,
      @PathVariable String approvalId,
      @RequestBody ToolApprovalCommandRequestDto request) {
    ownership.requireRun(runId);
    if (request == null || request.expectedRevision() == null || request.decision() == null) {
      throw new IllegalArgumentException("expectedRevision 与 decision 不能为空。");
    }
    var facts = store.loadFacts(runId);
    var approval = approvals.find(runId, approvalId);
    if (approval == null) {
      throw new EmptyResultDataAccessException(1);
    }
    boolean isPending = ToolApprovalStatus.PENDING.name().equals(approval.status());
    int currentRevision = isPending ? 1 : 2;
    if (currentRevision != request.expectedRevision() || !isPending) {
      throw new StaleDecisionException("审批单状态或版本已变更，请刷新待办后重试。");
    }
    String policyDigest =
        ReaderDecisionTokenService.sha256Hex(
            String.valueOf(facts.task().workspaceId())
                + ":"
                + String.valueOf(facts.task().writeEnabled())
                + ":"
                + String.valueOf(facts.task().fileScopes()));
    String argsDigest = ReaderDecisionTokenService.sha256Hex(approval.originalArgsJson());
    tokens.verify(
        request.decisionToken(),
        ownership.scope().ownerScopeKey(),
        runId,
        "TOOL_APPROVAL",
        approvalId,
        request.expectedRevision(),
        argsDigest,
        policyDigest);

    ToolApprovalAction action =
        switch (request.decision()) {
          case "APPROVE" -> ToolApprovalAction.APPROVE;
          case "EDIT_AND_APPROVE", "APPROVE_WITH_EDITED_ARGS" ->
              ToolApprovalAction.APPROVE_WITH_EDITED_ARGS;
          case "REJECT" -> ToolApprovalAction.REJECT;
          default -> throw new IllegalArgumentException("不支持的审批决定: " + request.decision());
        };
    try {
      var decided =
          approvals.decide(
              runId, approvalId, action, request.editedArgsJson(), request.reason());
      return new CommandResultDto(
          true,
          false,
          "TOOL_APPROVAL",
          approvalId,
          decided.status(),
          Long.toString(facts.lastRunSeq()),
          List.of("approval:" + approvalId, "tool:" + decided.toolName()),
          List.of(),
          "DECISION_RECORDED");
    } catch (IllegalStateException conflict) {
      throw new StaleDecisionException(conflict.getMessage());
    }
  }

  @PostMapping("/plan-confirmations")
  public CommandResultDto decidePlanConfirmation(
      @PathVariable String runId, @RequestBody PlanConfirmationCommandRequestDto request) {
    ownership.requireRun(runId);
    if (request == null
        || request.planVersionId() == null
        || request.expectedRevision() == null
        || request.decision() == null) {
      throw new IllegalArgumentException("planVersionId、expectedRevision 与 decision 不能为空。");
    }
    var facts = store.loadFacts(runId);
    String activePlan =
        facts.planNodes() == null
            ? null
            : facts.planNodes().stream()
                .map(ReaderProjectionStore.PlanNodeFact::planVersionId)
                .filter(java.util.Objects::nonNull)
                .findFirst()
                .orElse(null);
    if (!"WAITING_PLAN_APPROVAL".equals(facts.run().status().name())
        || !request.planVersionId().equals(activePlan)
        || request.expectedRevision() != 1) {
      throw new StaleDecisionException("当前运行不在等待该版本计划确认，请刷新后重试。");
    }
    String policyDigest =
        ReaderDecisionTokenService.sha256Hex(
            String.valueOf(facts.task().workspaceId())
                + ":"
                + String.valueOf(facts.task().writeEnabled())
                + ":"
                + String.valueOf(facts.task().fileScopes()));
    tokens.verify(
        request.decisionToken(),
        ownership.scope().ownerScopeKey(),
        runId,
        "PLAN_CONFIRMATION",
        request.planVersionId(),
        request.expectedRevision(),
        ReaderDecisionTokenService.sha256Hex(request.planVersionId()),
        policyDigest);

    if ("APPROVE".equals(request.decision())) {
      runService.approvePlan(runId, UUID.fromString(request.planVersionId()));
      return new CommandResultDto(
          true,
          false,
          "PLAN_CONFIRMATION",
          request.planVersionId(),
          "APPROVED",
          Long.toString(facts.lastRunSeq()),
          List.of("plan:" + request.planVersionId()),
          List.of("workflow_dispatch"),
          "PLAN_APPROVED");
    }
    if ("REJECT".equals(request.decision())) {
      runService.cancel(runId);
      return new CommandResultDto(
          true,
          false,
          "PLAN_CONFIRMATION",
          request.planVersionId(),
          "CANCELLED",
          Long.toString(facts.lastRunSeq()),
          List.of("run:" + runId, "plan:" + request.planVersionId()),
          List.of(),
          "PLAN_REJECTED");
    }
    throw new IllegalArgumentException("不支持的计划决定: " + request.decision());
  }

  @PostMapping("/control")
  public CommandResultDto controlRun(
      @PathVariable String runId, @RequestBody RunControlCommandRequestDto request) {
    ownership.requireRun(runId);
    if (request == null || request.action() == null || request.action().isBlank()) {
      throw new IllegalArgumentException("action 不能为空。");
    }
    var facts = store.loadFacts(runId);
    String currentStatus = facts.run().status().name();
    String lastSeq = Long.toString(facts.lastRunSeq());
    if (request.expectedStatus() != null
        && !request.expectedStatus().isBlank()
        && !request.expectedStatus().equals(currentStatus)) {
      throw new StaleDecisionException(
          "运行状态已从 " + request.expectedStatus() + " 变更为 " + currentStatus + "。");
    }
    if (request.expectedRunSeq() != null
        && !request.expectedRunSeq().isBlank()
        && !request.expectedRunSeq().equals(lastSeq)) {
      throw new StaleDecisionException("运行事件水位已推进，请确认最新状态后再操作。");
    }

    var scope = new ArrayList<String>();
    scope.add("run:" + runId);
    if (facts.planNodes() != null) {
      facts.planNodes().stream()
          .filter(n -> "RUNNING".equals(n.status()) || "PENDING".equals(n.status()))
          .forEach(n -> scope.add("node:" + n.key()));
    }
    var outbound = new ArrayList<String>();
    if ("RESUME".equals(request.action())) {
      outbound.add("model_provider_call_if_ready");
    }

    if (Boolean.TRUE.equals(request.previewOnly())) {
      return new CommandResultDto(
          false,
          true,
          request.action(),
          runId,
          currentStatus,
          lastSeq,
          scope,
          outbound,
          "PREVIEW_ONLY");
    }

    switch (request.action()) {
      case "PAUSE" -> runService.pause(runId);
      case "RESUME" -> runService.resume(runId);
      case "CANCEL" -> runService.cancel(runId);
      default -> throw new IllegalArgumentException("不支持的控制命令: " + request.action());
    }
    var after = store.loadFacts(runId);
    return new CommandResultDto(
        true,
        false,
        request.action(),
        runId,
        after.run().status().name(),
        Long.toString(after.lastRunSeq()),
        scope,
        outbound,
        "EXECUTED");
  }

  @ExceptionHandler({EmptyResultDataAccessException.class, AuthService.AccessDeniedException.class})
  @ResponseStatus(HttpStatus.NOT_FOUND)
  public ReaderErrorDto handleNotFound() {
    return new ReaderErrorDto("NOT_FOUND", "reader.error.notFound", false, requestId());
  }

  @ExceptionHandler(StaleDecisionException.class)
  @ResponseStatus(HttpStatus.CONFLICT)
  public ReaderErrorDto handleStale() {
    return new ReaderErrorDto("DECISION_STALE", "reader.error.decisionStale", true, requestId());
  }

  @ExceptionHandler({IllegalArgumentException.class, IllegalStateException.class})
  @ResponseStatus(HttpStatus.UNPROCESSABLE_ENTITY)
  public ReaderErrorDto handleInvalid() {
    return new ReaderErrorDto(
        "INVALID_CONDITION", "reader.error.invalidCondition", false, requestId());
  }

  private static String requestId() {
    return "req_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
  }
}
