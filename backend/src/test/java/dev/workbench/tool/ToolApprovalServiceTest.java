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
