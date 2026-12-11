package dev.workbench.tool;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.framework.tool.ToolApprovalAction;
import dev.workbench.framework.tool.ToolApprovalDecision;
import dev.workbench.framework.tool.ToolApprovalStatus;
import dev.workbench.framework.tool.ToolRiskAssessment;
import dev.workbench.framework.tool.ToolRiskLevel;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import dev.workbench.persistence.repository.PlanStateRepository;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.store.RunEvidenceRecordService;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 审批单复用、拒绝理由必填、改参 JSON 校验与过期保护。 */
class ToolApprovalServiceTest {
  private final ToolApprovalRequestRepository approvals = mock(ToolApprovalRequestRepository.class);
  private final PlanStateRepository plans = mock(PlanStateRepository.class);
  private final RunEvidenceRecordService evidence = mock(RunEvidenceRecordService.class);
  private final ToolApprovalService service =
      new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1);

  @Test
  void reusableApprovedDecisionDoesNotCreateAnotherInterrupt() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", "{\"path\":\"pom.xml\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "已批准",
        Instant.now().toString());
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));

    ToolApprovalDecision decision =
        service.await(
            runId,
            UUID.fromString(nodeId),
            UUID.randomUUID().toString(),
            "WORKSPACE_WRITE",
            1,
            "{\"path\":\"pom.xml\"}",
            new ToolRiskAssessment(ToolRiskLevel.HIGH, "敏感路径"),
            () -> {});
    assertEquals(ToolApprovalAction.APPROVE, decision.action());
    verify(approvals, never()).save(any());
    verify(plans, never()).waitForToolApproval(any(), any(), any());
  }

  @Test
  void blankStoredSpecWithRequestedSpecForcesNewApproval() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "mcp::files::write", "{\"path\":\"a.txt\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "已批准",
        Instant.now().toString());
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    when(approvals.save(any()))
        .thenAnswer(invocation -> invocation.getArgument(0, ToolApprovalRequestEntity.class));

    var failure =
        assertThrows(
            RuntimeException.class,
            () ->
                service.await(
                    runId,
                    UUID.fromString(nodeId),
                    UUID.randomUUID().toString(),
                    "mcp::files::write",
                    1,
                    "{\"path\":\"a.txt\"}",
                    new ToolRiskAssessment(ToolRiskLevel.HIGH, "外部工具写入"),
                    () -> {},
                    "c".repeat(64)));
    assertTrue(
        failure.getMessage() != null && failure.getMessage().contains("timed out"),
        "库内摘要为空而请求带摘要时不得复用旧批准");
    verify(approvals, times(1)).save(any());
  }

  @Test
  void blankSpecOnBoundToolNeverReusesHistoricalApproval() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "mcp::files::write", "{\"path\":\"a.txt\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "已批准",
        Instant.now().toString());
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    when(approvals.save(any()))
        .thenAnswer(invocation -> invocation.getArgument(0, ToolApprovalRequestEntity.class));

    var failure =
        assertThrows(
            RuntimeException.class,
            () ->
                service.await(
                    runId,
                    UUID.fromString(nodeId),
                    UUID.randomUUID().toString(),
                    "mcp::files::write",
                    1,
                    "{\"path\":\"a.txt\"}",
                    new ToolRiskAssessment(ToolRiskLevel.HIGH, "外部工具写入"),
                    () -> {},
                    ""));
    assertTrue(
        failure.getMessage() != null && failure.getMessage().contains("timed out"),
        "MCP 空摘要不得复用任何历史审批单");
    verify(approvals, times(1)).save(any());
  }

  @Test
  void blankSpecOnBuiltinV1StillReusesHistoricalApproval() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", "{\"path\":\"a.txt\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "已批准",
        Instant.now().toString());
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    var decision =
        service.await(
            runId,
            UUID.fromString(nodeId),
            UUID.randomUUID().toString(),
            "WORKSPACE_WRITE",
            1,
            "{\"path\":\"a.txt\"}",
            new ToolRiskAssessment(ToolRiskLevel.HIGH, "敏感路径"),
            () -> {});
    assertEquals(ToolApprovalAction.APPROVE, decision.action());
    verify(approvals, never()).save(any());
  }

  @Test
  void specDriftForcesNewApprovalInsteadOfReusingApprovedOne() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    String stableSpec = "a".repeat(64);
    String driftedSpec = "b".repeat(64);
    var row =
        new ToolApprovalRequestEntity(
            UUID.randomUUID().toString(),
            runId,
            nodeId,
            UUID.randomUUID().toString(),
            "mcp::files::write",
            1,
            "{\"path\":\"a.txt\"}",
            "HIGH",
            "外部工具写入",
            Instant.now().toString(),
            Instant.now().plusSeconds(60).toString(),
            stableSpec);
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "已批准",
        Instant.now().toString(),
        dev.workbench.framework.tool.CanonicalJson.digest(
            new ObjectMapper(), "{\"path\":\"a.txt\"}"));
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    when(approvals.save(any()))
        .thenAnswer(invocation -> invocation.getArgument(0, ToolApprovalRequestEntity.class));

    // 规格摘要未变：复用原批准，不新建审批单。
    var reused =
        service.await(
            runId,
            UUID.fromString(nodeId),
            UUID.randomUUID().toString(),
            "mcp::files::write",
            1,
            "{\"path\":\"a.txt\"}",
            new ToolRiskAssessment(ToolRiskLevel.HIGH, "外部工具写入"),
            () -> {},
            stableSpec);
    assertEquals(ToolApprovalAction.APPROVE, reused.action());
    verify(approvals, never()).save(any());

    // 规格摘要漂移（如 MCP schema 变更）：不得复用旧批准，必须重建审批单并重新阻塞等待。
    var failure =
        assertThrows(
            RuntimeException.class,
            () ->
                service.await(
                    runId,
                    UUID.fromString(nodeId),
                    UUID.randomUUID().toString(),
                    "mcp::files::write",
                    1,
                    "{\"path\":\"a.txt\"}",
                    new ToolRiskAssessment(ToolRiskLevel.HIGH, "外部工具写入"),
                    () -> {},
                    driftedSpec));
    assertTrue(
        failure.getMessage() != null && failure.getMessage().contains("timed out"),
        "漂移后应进入新的审批等待并超时，实际：" + failure.getMessage());
    verify(approvals, times(1)).save(any());
  }

  @Test
  void rejectRequiresReasonAndRecordsDecision() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "mcp::server::write", "{}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    // 决策走条件更新：模拟数据库只对 PENDING 成功改写。
    when(approvals.decideIfPendingWithDigest(
            eq(row.getId()),
            eq(runId),
            eq(ToolApprovalStatus.PENDING),
            any(),
            anyString(),
            any(),
            anyString(),
            anyString(),
            any()))
        .thenAnswer(
            invocation -> {
              row.decide(
                  invocation.getArgument(3),
                  invocation.getArgument(4),
                  invocation.getArgument(5),
                  invocation.getArgument(6),
                  invocation.getArgument(7));
              return 1;
            });

    assertThrows(
        IllegalArgumentException.class,
        () -> service.decide(runId, row.getId(), ToolApprovalAction.REJECT, null, " "));
    var decided = service.decide(runId, row.getId(), ToolApprovalAction.REJECT, null, "不要访问外部系统");
    assertEquals("REJECTED", decided.status());
    assertEquals("不要访问外部系统", decided.decisionReason());
    verify(approvals)
        .decideIfPendingWithDigest(
            eq(row.getId()),
            eq(runId),
            eq(ToolApprovalStatus.PENDING),
            eq(ToolApprovalStatus.REJECTED),
            eq(ToolApprovalAction.REJECT.name()),
            isNull(),
            eq("不要访问外部系统"),
            anyString(),
            isNull());
  }

  @Test
  void concurrentSecondDecisionIsRejectedInsteadOfOverwriting() {
    String runId = UUID.randomUUID().toString();
    var row =
        pending(runId, UUID.randomUUID().toString(), "WORKSPACE_WRITE", "{\"path\":\"a.txt\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    // 条件更新影响 0 行：说明已被其它线程或超时路径处理。
    when(approvals.decideIfPendingWithDigest(
            any(), any(), any(), any(), anyString(), any(), anyString(), anyString(), any()))
        .thenReturn(0);

    var error =
        assertThrows(
            IllegalStateException.class,
            () -> service.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意"));

    assertTrue(
        error.getMessage().contains("已经处理") || error.getMessage().contains("已过期"),
        error.getMessage());
    verify(approvals, never()).save(any());
  }

  @Test
  void editedApprovalMustBeJsonObject() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "WORKSPACE_WRITE", "{}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    assertThrows(
        IllegalArgumentException.class,
        () ->
            service.decide(
                runId, row.getId(), ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, "{broken", "改参"));
    assertThrows(
        IllegalArgumentException.class,
        () ->
            service.decide(
                runId, row.getId(), ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, "[]", "改参"));
  }

  @Test
  void expiredRequestCannotBeApproved() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "WORKSPACE_WRITE", "{}");
    var expired =
        new ToolApprovalRequestEntity(
            row.getId(),
            row.getRunId(),
            row.getNodeId(),
            row.getAgentId(),
            row.getToolName(),
            row.getToolVersion(),
            row.getOriginalArgsJson(),
            row.getRiskLevel(),
            row.getRiskReason(),
            Instant.now().minusSeconds(10).toString(),
            Instant.now().minusSeconds(1).toString());
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(expired));
    assertThrows(
        IllegalStateException.class,
        () -> service.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, null));
  }

  @Test
  void editedPrecheckFailureKeepsApprovalPendingAndSkipsConditionalUpdate() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    String original = "{\"path\":\"a.txt\",\"content\":\"old\"}";
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", original);
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    java.util.function.Consumer<String> validator =
        edited -> {
          throw new IllegalArgumentException("路径不在授权范围内");
        };
    dev.workbench.framework.tool.ApprovalEditPrechecks.register(row.getId(), validator);
    try {
      var error =
          assertThrows(
              dev.workbench.framework.api.CodedClientException.class,
              () ->
                  service.decide(
                      runId,
                      row.getId(),
                      ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                      "{\"path\":\"../secret\",\"content\":\"old\"}",
                      "改参"));
      assertEquals("EDITED_ARGS_PRECHECK_DENIED", error.errorCode());
      assertEquals("path", error.field());
      assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
      verify(approvals, never())
          .decideIfPendingWithDigest(
              any(), any(), any(), any(), any(), any(), any(), any(), any());
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregister(row.getId(), validator);
    }
  }

  @Test
  void fallbackPrecheckRejectsOversizeContentAndInjectedKeys() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", "{\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var oversized =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"content\":\"" + "x".repeat(1_000_001) + "\"}",
                    "改参"));
    assertEquals("content", oversized.field());

    var injected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"content\":\"old\",\"path\":\"a.txt\"}",
                    "改参"));
    assertEquals("args", injected.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
  }

  @Test
  void invalidEditedJsonShapesReturnStructuredClientErrors() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "WORKSPACE_WRITE", "{\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    for (String invalid : new String[] {"{not-json", "[]", "null"}) {
      var error =
          assertThrows(
              dev.workbench.framework.api.CodedClientException.class,
              () ->
                  service.decide(
                      runId, row.getId(), ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, invalid, "改参"));
      assertEquals("INVALID_EDITED_ARGS_JSON", error.errorCode());
      assertEquals("args", error.field());
      assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    }
  }

  @Test
  void nonStringEditedValueIsRejectedInsteadOfCoerced() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "WORKSPACE_WRITE", "{\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"content\":[\"x\"]}",
                    "改参"));
    assertEquals("EDITED_ARGS_PRECHECK_DENIED", error.errorCode());
    assertEquals("content", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
  }

  @Test
  void unknownToolWithoutActiveValidatorRefusesToSilentlyPass() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "mcp::danger", "{\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"content\":\"new\"}",
                    "改参"));
    assertEquals("EDITED_ARGS_PRECHECK_UNAVAILABLE", error.errorCode());
    assertEquals("args", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(approvals, never())
        .decideIfPendingWithDigest(any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void similarToolNameWithoutActiveValidatorIsUnavailableAndKeepsPending() {
    String runId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            UUID.randomUUID().toString(),
            "mcp::custom_WORKSPACE_WRITE_tool",
            "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"new\"}",
                    "改参"));
    assertEquals("EDITED_ARGS_PRECHECK_UNAVAILABLE", error.errorCode());
    assertEquals("args", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(approvals, never())
        .decideIfPendingWithDigest(any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void fallbackPrecheckRejectsBuiltinWriteWithWrongKeyContract() {
    String runId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            UUID.randomUUID().toString(),
            "write_authorized_file",
            "{\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"content\":\"new\"}",
                    "改参"));
    assertEquals("EDITED_ARGS_PRECHECK_DENIED", error.errorCode());
    assertEquals("args", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(approvals, never())
        .decideIfPendingWithDigest(any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void fallbackPrecheckValidatesExplicitPathWhitelistWithoutActiveValidator() {
    String runId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            UUID.randomUUID().toString(),
            "write_authorized_file",
            "{\"path\":\"a.txt\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                service.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"path\":\"a.txt\",\"expectedSha256\":\""
                        + "a".repeat(64)
                        + "\",\"content\":\"new\"}",
                    "改参"));
    assertEquals("EDITED_ARGS_PRECHECK_DENIED", error.errorCode());
    assertEquals("path", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
  }

  @Test
  void h1HardDenyOnEditedArgsReturns400KeepsPendingAndNeverUpdates() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "write_authorized_file", "{\"path\":\"src/a.ts\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("a".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            dev.workbench.framework.tool.SecurityHookDecision.hardDeny(
                "block-sensitive-env",
                "a".repeat(64),
                "sensitive path",
                "path",
                "block",
                java.util.Map.of()));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    java.util.function.Consumer<String> validator = args -> {};
    dev.workbench.framework.tool.ApprovalEditPrechecks.register(row.getId(), validator);
    try {
      var failure =
          assertThrows(
              dev.workbench.framework.api.CodedClientException.class,
              () ->
                  guarded.decide(
                      runId,
                      row.getId(),
                      ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                      "{\"path\":\"src/a.ts\"}",
                      "approve"));
      assertEquals("SECURITY_HOOK_DENIED", failure.errorCode());
      assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
      verify(approvals, never())
          .decideIfPendingWithDigest(any(), any(), any(), any(), any(), any(), any(), any(), any());
      verify(approvals, never())
          .decideIfPendingWithDigestAndHook(
              any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregister(row.getId(), validator);
    }
  }

  @Test
  void h1RequireApprovalPersistsRuleSetDigestInSameConditionalUpdate() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "write_authorized_file", "{\"path\":\"src/a.ts\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                "approve-sensitive-write", "b".repeat(64), "needs human", "approval"));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenAnswer(
            invocation -> {
              row.decide(
                  ToolApprovalStatus.APPROVED_WITH_EDITED_ARGS,
                  ToolApprovalAction.APPROVE_WITH_EDITED_ARGS.name(),
                  invocation.getArgument(5),
                  invocation.getArgument(6),
                  invocation.getArgument(7),
                  invocation.getArgument(8),
                  invocation.getArgument(9));
              return 1;
            });
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    java.util.function.Consumer<String> validator = args -> {};
    dev.workbench.framework.tool.ApprovalEditPrechecks.register(row.getId(), validator);
    try {
      guarded.decide(
          runId,
          row.getId(),
          ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
          "{\"path\":\"src/a.ts\"}",
          "approve");
      var captor = org.mockito.ArgumentCaptor.forClass(String.class);
      verify(approvals)
          .decideIfPendingWithDigestAndHook(
              eq(row.getId()),
              eq(runId),
              eq(ToolApprovalStatus.PENDING),
              eq(ToolApprovalStatus.APPROVED_WITH_EDITED_ARGS),
              eq(ToolApprovalAction.APPROVE_WITH_EDITED_ARGS.name()),
              eq("{\"path\":\"src/a.ts\"}"),
              eq("approve"),
              anyString(),
              anyString(),
              captor.capture());
      assertEquals("b".repeat(64), captor.getValue());
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregister(row.getId(), validator);
    }
  }

  @Test
  void h1HardDenyOnEditedArgsWithActiveContextButNoValidatorStillReturns400AndKeepsPending() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    // Fixed-path single-file write (no path key) uses the persistence fallback precheck and must
    // still be evaluated by H1 before the conditional update.
    var row =
        pending(
            runId,
            nodeId,
            "write_authorized_file",
            "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("a".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            dev.workbench.framework.tool.SecurityHookDecision.hardDeny(
                "block-sensitive-env",
                "a".repeat(64),
                "sensitive content",
                "content",
                "block",
                java.util.Map.of()));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    var context =
        dev.workbench.framework.tool.ApprovalEditPrechecks.registerContext(
            row.getId(),
            dev.workbench.framework.tool.ToolEffect.WRITE,
            List.of("src/a.ts"),
            null);

    var failure =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                guarded.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"y\"}",
                    "approve"));
    dev.workbench.framework.tool.ApprovalEditPrechecks.unregisterContext(row.getId(), context);
    assertEquals("SECURITY_HOOK_DENIED", failure.errorCode());
    assertEquals("content", failure.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(approvals, never())
        .decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void hookRuleSetMatchStillReusesApprovedDecision() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", "{\"path\":\"pom.xml\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "approved",
        Instant.now().toString(),
        null,
        "a".repeat(64));
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("a".repeat(64));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);

    var decision =
        guarded.await(
            runId,
            UUID.fromString(nodeId),
            UUID.randomUUID().toString(),
            "WORKSPACE_WRITE",
            1,
            "{\"path\":\"pom.xml\"}",
            new ToolRiskAssessment(ToolRiskLevel.HIGH, "sensitive path"),
            () -> {});
    assertEquals(ToolApprovalAction.APPROVE, decision.action());
    assertEquals("a".repeat(64), decision.hookRuleSetSha256());
    verify(approvals, never()).save(any());
    verify(plans, never()).waitForToolApproval(any(), any(), any());
  }

  @Test
  void hookRuleSetMismatchForcesNewApprovalInsteadOfReuse() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "WORKSPACE_WRITE", "{\"path\":\"pom.xml\"}");
    row.decide(
        ToolApprovalStatus.APPROVED,
        ToolApprovalAction.APPROVE.name(),
        null,
        "approved",
        Instant.now().toString(),
        null,
        "a".repeat(64));
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of(row));
    when(approvals.save(any()))
        .thenAnswer(invocation -> invocation.getArgument(0, ToolApprovalRequestEntity.class));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    // Hot reload changed the rule set digest to b; the old approval (a) must never be reused.
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);

    var failure =
        assertThrows(
            RuntimeException.class,
            () ->
                guarded.await(
                    runId,
                    UUID.fromString(nodeId),
                    UUID.randomUUID().toString(),
                    "WORKSPACE_WRITE",
                    1,
                    "{\"path\":\"pom.xml\"}",
                    new ToolRiskAssessment(ToolRiskLevel.HIGH, "sensitive path"),
                    () -> {}));
    assertTrue(
        failure.getMessage() != null && failure.getMessage().contains("timed out"),
        "digest mismatch must rebuild the approval: " + failure.getMessage());
    verify(approvals, times(1)).save(any());
  }

  @Test
  void h1ApprovalPersistsTheDecisionSnapshotDigestNotASecondEngineRead() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            nodeId,
            "write_authorized_file",
            "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenReturn(1);
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                "approve-write", "a".repeat(64), "requires approval", "approval"));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    var context =
        dev.workbench.framework.tool.ApprovalEditPrechecks.registerContext(
            row.getId(),
            dev.workbench.framework.tool.ToolEffect.WRITE,
            List.of("src/a.ts"),
            null);
    try {
      guarded.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意");
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregisterContext(row.getId(), context);
    }

    var shaCaptor = org.mockito.ArgumentCaptor.forClass(String.class);
    verify(approvals)
        .decideIfPendingWithDigestAndHook(
            eq(row.getId()),
            eq(runId),
            eq(ToolApprovalStatus.PENDING),
            eq(ToolApprovalStatus.APPROVED),
            eq(ToolApprovalAction.APPROVE.name()),
            isNull(),
            eq("同意"),
            anyString(),
            anyString(),
            shaCaptor.capture());
    assertEquals("a".repeat(64), shaCaptor.getValue());
    verify(hooks, never()).ruleSetSha256();
  }

  @Test
  void h1FixedPathWriteResolvesImplicitNodeWriteSetForBothApprovalPhases() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            nodeId,
            "write_authorized_file",
            "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenReturn(1);
    var node = mock(dev.workbench.persistence.repository.PlanStateRepository.NodeRow.class);
    when(node.id()).thenReturn(nodeId);
    when(node.nodeKey()).thenReturn("n1");
    when(plans.findNodes(runId)).thenReturn(List.of(node));
    var spec =
        new dev.workbench.persistence.entity.PlanNodeSpecEntity(
            nodeId,
            runId,
            "n1",
            "c".repeat(64),
            "[]",
            "[\".env.secret\"]",
            "[]",
            "[]",
            "d".repeat(64));
    var specs = mock(dev.workbench.persistence.repository.PlanNodeSpecRepository.class);
    when(specs.findByRunId(runId)).thenReturn(List.of(spec));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.evaluate(any()))
        .thenReturn(
            dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                "block-sensitive-env", "a".repeat(64), "sensitive", "path"));
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, specs, null, hooks);
    java.util.function.Consumer<String> validator = args -> {};
    dev.workbench.framework.tool.ApprovalEditPrechecks.register(row.getId(), validator);
    try {
      guarded.decide(
          runId,
          row.getId(),
          ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
          "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"new\"}",
          "同意");
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregister(row.getId(), validator);
    }

    var requestCaptor =
        org.mockito.ArgumentCaptor.forClass(
            dev.workbench.framework.tool.SecurityHookRequest.class);
    verify(hooks).evaluate(requestCaptor.capture());
    assertEquals(List.of(".env.secret"), requestCaptor.getValue().targetPaths());
    assertEquals(dev.workbench.framework.tool.ToolEffect.WRITE, requestCaptor.getValue().effect());
  }

  @Test
  void readOnlyMcpApprovalUsesActiveContextEffectInsteadOfGuessingWrite() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var row = pending(runId, nodeId, "mcp::notes::search", "{\"query\":\"retry\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenReturn(1);
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.evaluate(any()))
        .thenAnswer(
            invocation -> {
              var request = invocation.getArgument(0, dev.workbench.framework.tool.SecurityHookRequest.class);
              if (request.effect() == dev.workbench.framework.tool.ToolEffect.WRITE)
                return dev.workbench.framework.tool.SecurityHookDecision.hardDeny(
                    "deny-writes", "a".repeat(64), "写操作一律拒绝", null, null, java.util.Map.of());
              return dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                  "approve-readonly", "a".repeat(64), "只读调用需要确认", "approval");
            });
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    var context =
        dev.workbench.framework.tool.ApprovalEditPrechecks.registerContext(
            row.getId(), dev.workbench.framework.tool.ToolEffect.READ_ONLY, List.of(), null);
    try {
      guarded.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意");
    } finally {
      dev.workbench.framework.tool.ApprovalEditPrechecks.unregisterContext(row.getId(), context);
    }

    var requestCaptor =
        org.mockito.ArgumentCaptor.forClass(
            dev.workbench.framework.tool.SecurityHookRequest.class);
    verify(hooks).evaluate(requestCaptor.capture());
    assertEquals(dev.workbench.framework.tool.ToolEffect.READ_ONLY, requestCaptor.getValue().effect());
    assertEquals(List.of(), requestCaptor.getValue().targetPaths());
    verify(approvals)
        .decideIfPendingWithDigestAndHook(
            eq(row.getId()),
            eq(runId),
            eq(ToolApprovalStatus.PENDING),
            eq(ToolApprovalStatus.APPROVED),
            eq(ToolApprovalAction.APPROVE.name()),
            isNull(),
            eq("同意"),
            anyString(),
            anyString(),
            eq("a".repeat(64)));
  }

  @Test
  void liveAwaitAndDecideShareTheSameReadOnlyContext() throws Exception {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    String agentId = UUID.randomUUID().toString();
    var saved = new java.util.concurrent.atomic.AtomicReference<ToolApprovalRequestEntity>();
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of());
    when(approvals.save(any()))
        .thenAnswer(
            invocation -> {
              ToolApprovalRequestEntity row = invocation.getArgument(0);
              saved.set(row);
              return row;
            });
    when(approvals.findByIdAndRunId(anyString(), eq(runId)))
        .thenAnswer(
            invocation ->
                Optional.ofNullable(saved.get())
                    .filter(row -> row.getId().equals(invocation.getArgument(0))));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenAnswer(
            invocation -> {
              saved
                  .get()
                  .decide(
                      ToolApprovalStatus.APPROVED,
                      ToolApprovalAction.APPROVE.name(),
                      null,
                      "同意",
                      Instant.now().toString(),
                      null,
                      invocation.getArgument(9));
              return 1;
            });
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.evaluate(any()))
        .thenAnswer(
            invocation -> {
              var request =
                  invocation.getArgument(0, dev.workbench.framework.tool.SecurityHookRequest.class);
              if (request.effect()
                  == dev.workbench.framework.tool.ToolEffect.WRITE)
                return dev.workbench.framework.tool.SecurityHookDecision.hardDeny(
                    "deny-writes", "a".repeat(64), "写操作一律拒绝", null, null, java.util.Map.of());
              return dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                  "approve-readonly", "a".repeat(64), "只读调用需要确认", "approval");
            });
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 30, null, null, hooks);
    var pool = java.util.concurrent.Executors.newSingleThreadExecutor();
    try {
      var future =
          pool.submit(
              () ->
                  guarded.await(
                      runId,
                      UUID.fromString(nodeId),
                      agentId,
                      "mcp::notes::search",
                      1,
                      "{\"query\":\"retry\"}",
                      new ToolRiskAssessment(ToolRiskLevel.HIGH, "外部只读查询"),
                      () -> {},
                      "",
                      null,
                      dev.workbench.framework.tool.ToolEffect.READ_ONLY,
                      List.of()));
      long deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(5);
      while (saved.get() == null && System.nanoTime() < deadline) Thread.sleep(10);
      assertNotNull(saved.get(), "审批单必须真实落库并保持挂起");
      guarded.decide(runId, saved.get().getId(), ToolApprovalAction.APPROVE, null, "同意");

      var decision = future.get(5, java.util.concurrent.TimeUnit.SECONDS);
      assertEquals(ToolApprovalAction.APPROVE, decision.action());
      assertEquals("a".repeat(64), decision.hookRuleSetSha256());
      var requestCaptor =
          org.mockito.ArgumentCaptor.forClass(
              dev.workbench.framework.tool.SecurityHookRequest.class);
      verify(hooks).evaluate(requestCaptor.capture());
      assertEquals(
          dev.workbench.framework.tool.ToolEffect.READ_ONLY,
          requestCaptor.getValue().effect(),
          "审批受理必须复用 await 登记的真实 effect，不得把 mcp:: 猜成 WRITE");

      // 同一份 live 决策交给真实 ToolGateway 执行期复验：若 effect 被误判为 WRITE，H1 会先硬拒绝。
      var gatewayRuntime = mock(dev.workbench.framework.agent.execution.AgentRuntime.class);
      when(gatewayRuntime.beforeTool(any(), anyInt(), anyString())).thenReturn(UUID.randomUUID());
      when(gatewayRuntime.approvalDecision(
              anyString(), anyInt(), anyString(), any(), anyString(), any(), any(), any()))
          .thenReturn(decision);
      var executed = new java.util.concurrent.atomic.AtomicBoolean();
      var gateway =
          new dev.workbench.framework.tool.ToolGateway(
              new ObjectMapper().findAndRegisterModules(),
              gatewayRuntime,
              new java.util.concurrent.atomic.AtomicReference<>(),
              new dev.workbench.framework.tool.ConservativeToolRiskPolicy(),
              hooks,
              null,
              "ws");
      String output =
          gateway.execute(
              dev.workbench.domain.ToolKind.MCP,
              "mcp::notes::search",
              1,
              "fp",
              "{\"query\":\"retry\"}",
              dev.workbench.framework.tool.ToolEffect.READ_ONLY,
              "只读查询",
              value -> "ok",
              null,
              () -> {},
              null,
              null,
              null,
              List.of(),
              () -> {
                executed.set(true);
                return "server-result";
              });
      assertTrue(executed.get(), output);
      assertTrue(output.contains("server-result"), output);
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void contextIsVisibleBeforeApprovalSaveReturnsAndFirstApproveSucceeds() {
    String runId = UUID.randomUUID().toString();
    String nodeId = UUID.randomUUID().toString();
    var saved = new java.util.concurrent.atomic.AtomicReference<ToolApprovalRequestEntity>();
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of());
    when(approvals.findByIdAndRunId(anyString(), eq(runId)))
        .thenAnswer(
            invocation ->
                Optional.ofNullable(saved.get())
                    .filter(row -> row.getId().equals(invocation.getArgument(0))));
    when(approvals.decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any()))
        .thenAnswer(
            invocation -> {
              var row = saved.get();
              row.decide(
                  ToolApprovalStatus.APPROVED,
                  ToolApprovalAction.APPROVE.name(),
                  null,
                  "save 回调内立即批准",
                  Instant.now().toString(),
                  null,
                  invocation.getArgument(9));
              return 1;
            });
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.evaluate(any()))
        .thenAnswer(
            invocation -> {
              var request =
                  invocation.getArgument(0, dev.workbench.framework.tool.SecurityHookRequest.class);
              if (request.effect() == dev.workbench.framework.tool.ToolEffect.WRITE)
                return dev.workbench.framework.tool.SecurityHookDecision.hardDeny(
                    "deny-writes", "a".repeat(64), "写操作一律拒绝", null, null, java.util.Map.of());
              return dev.workbench.framework.tool.SecurityHookDecision.requireApproval(
                  "approve-readonly", "a".repeat(64), "只读调用需要确认", "approval");
            });
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);
    when(approvals.save(any()))
        .thenAnswer(
            invocation -> {
              ToolApprovalRequestEntity row = invocation.getArgument(0);
              saved.set(row);
              // 审批单刚对外可见的同一同步点：上下文必须已经登记，且首次批准必须成功。
              assertNotNull(
                  dev.workbench.framework.tool.ApprovalEditPrechecks.context(row.getId()),
                  "save 返回前审批上下文必须已登记");
              guarded.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意");
              return row;
            });
    when(plans.waitForToolApproval(eq(runId), eq(nodeId), anyString())).thenReturn(true);

    var decision =
        guarded.await(
            runId,
            UUID.fromString(nodeId),
            UUID.randomUUID().toString(),
            "mcp::notes::search",
            1,
            "{\"query\":\"retry\"}",
            new ToolRiskAssessment(ToolRiskLevel.HIGH, "只读查询"),
            () -> {},
            "",
            null,
            dev.workbench.framework.tool.ToolEffect.READ_ONLY,
            List.of());

    assertEquals(ToolApprovalAction.APPROVE, decision.action());
    assertEquals("a".repeat(64), decision.hookRuleSetSha256());
    assertNotNull(decision.approvalId());
  }

  @Test
  void contextIsUnregisteredWhenApprovalSaveFails() {
    String runId = UUID.randomUUID().toString();
    var saved = new java.util.concurrent.atomic.AtomicReference<ToolApprovalRequestEntity>();
    when(approvals.findByRunIdOrderByRequestedAtDesc(runId)).thenReturn(List.of());
    when(approvals.save(any()))
        .thenAnswer(
            invocation -> {
              saved.set(invocation.getArgument(0));
              throw new IllegalStateException("审批单保存失败");
            });
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1);

    assertThrows(
        IllegalStateException.class,
        () ->
            guarded.await(
                runId,
                UUID.randomUUID(),
                UUID.randomUUID().toString(),
                "mcp::notes::search",
                1,
                "{\"query\":\"retry\"}",
                new ToolRiskAssessment(ToolRiskLevel.HIGH, "只读查询"),
                () -> {},
                "",
                null,
                dev.workbench.framework.tool.ToolEffect.READ_ONLY,
                List.of()));
    assertNotNull(saved.get());
    assertNull(
        dev.workbench.framework.tool.ApprovalEditPrechecks.context(saved.get().getId()),
        "保存失败时 finally 必须清理已登记上下文");
  }

  @Test
  void offlineMcpApprovalWithoutActiveContextFailsClosedWithSameCodeForBothActions() {
    String runId = UUID.randomUUID().toString();
    var row = pending(runId, UUID.randomUUID().toString(), "mcp::notes::search", "{\"query\":\"retry\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, null, null, hooks);

    var approveError =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> guarded.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意"));
    assertEquals("SECURITY_HOOK_CONTEXT_UNAVAILABLE", approveError.errorCode());
    assertEquals("tool", approveError.field());

    var editedError =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                guarded.decide(
                    runId,
                    row.getId(),
                    ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    "{\"query\":\"changed\"}",
                    "改参"));
    assertEquals("SECURITY_HOOK_CONTEXT_UNAVAILABLE", editedError.errorCode());
    assertEquals("tool", editedError.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(approvals, never())
        .decideIfPendingWithDigest(any(), any(), any(), any(), any(), any(), any(), any(), any());
    verify(approvals, never())
        .decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  @Test
  void offlineFixedPathWriteWithoutNodeSpecsFailsClosedAndStaysPending() {
    String runId = UUID.randomUUID().toString();
    var row =
        pending(
            runId,
            UUID.randomUUID().toString(),
            "write_authorized_file",
            "{\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"old\"}");
    when(approvals.findByIdAndRunId(row.getId(), runId)).thenReturn(Optional.of(row));
    var specs = mock(dev.workbench.persistence.repository.PlanNodeSpecRepository.class);
    when(specs.findByRunId(runId)).thenReturn(List.of());
    when(plans.findNodes(runId)).thenReturn(List.of());
    var hooks = mock(dev.workbench.framework.tool.SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    var guarded =
        new ToolApprovalService(approvals, plans, evidence, new ObjectMapper(), 1, specs, null, hooks);

    var error =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () -> guarded.decide(runId, row.getId(), ToolApprovalAction.APPROVE, null, "同意"));
    assertEquals("SECURITY_HOOK_CONTEXT_UNAVAILABLE", error.errorCode());
    assertEquals("path", error.field());
    assertEquals(ToolApprovalStatus.PENDING, row.getStatus());
    verify(hooks, never()).evaluate(any());
    verify(approvals, never())
        .decideIfPendingWithDigestAndHook(
            any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
  }

  private static ToolApprovalRequestEntity pending(
      String runId, String nodeId, String tool, String args) {
    return new ToolApprovalRequestEntity(
        UUID.randomUUID().toString(),
        runId,
        nodeId,
        UUID.randomUUID().toString(),
        tool,
        1,
        args,
        "HIGH",
        "敏感路径",
        Instant.now().toString(),
        Instant.now().plusSeconds(60).toString());
  }
}
