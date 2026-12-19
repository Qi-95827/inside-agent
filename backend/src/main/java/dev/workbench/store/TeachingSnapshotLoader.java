package dev.workbench.store;

import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.framework.workflow.plan.PlanOperations;
import dev.workbench.persistence.entity.LessonLaunchEntity;
import dev.workbench.persistence.entity.ReaderHeadEntity;
import dev.workbench.persistence.repository.CostReservationRepository;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.LessonLaunchRepository;
import dev.workbench.persistence.repository.ModelCallPayloadRepository;
import dev.workbench.persistence.repository.ReaderHeadRepository;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import dev.workbench.persistence.repository.RunCheckpointRepository;
import dev.workbench.persistence.repository.RunCostLimitRepository;
import dev.workbench.persistence.repository.RunMemoryAuditCandidateRepository;
import dev.workbench.persistence.repository.SubagentDelegationAuditRepository;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.persistence.repository.WorkflowExecutionRepository;
import dev.workbench.persistence.repository.view.ModelCallContextMetadata;
import java.util.LinkedHashMap;
import java.util.Map;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.PendingApprovalFact;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/**
 * 教学快照的单次一致读取事务入口。
 *
 * <p>单独成 Bean 是为了让 Spring 代理真正开启每次新的只读事务；调用方不得在同一事务内循环重读并把它当成 新鲜度复核。本加载器只读元数据与检查记录，不触碰
 * evidence_chunks、模型载荷正文或任何写接口。
 */
@Service
public class TeachingSnapshotLoader {
  public record Watermark(long lastRunSeq, long evidenceVersion) {}

  private final RunStateStore runStateStore;
  private final TaskRecordService taskRecords;
  private final EventRepository eventRows;
  private final InvocationRepository invocationRows;
  private final GlassboxTraceStore traceStore;
  private final EvidenceRecordRepository recordRows;
  private final EvidenceBlockRepository blockRows;
  private final EvidenceLinkRepository linkRows;
  private final ReaderHeadRepository headRows;
  private final ReaderInputOriginRepository inputOrigins;
  private final LessonLaunchRepository lessonLaunches;
  private final ToolApprovalRequestRepository approvalRows;

  @Autowired(required = false)
  private PlanOperations plans;

  @Autowired(required = false)
  private WorkflowExecutionRepository workflows;

  @Autowired(required = false)
  private AgentAssemblyRecordService assemblies;

  @Autowired(required = false)
  private SubagentLedgerStore subagents;

  @Autowired(required = false)
  private CostReservationRepository costReservations;

  @Autowired(required = false)
  private RunCostLimitRepository costLimits;

  @Autowired(required = false)
  private RunCheckpointRepository checkpoints;

  @Autowired(required = false)
  private ModelCallPayloadRepository modelCallPayloads;

  @Autowired(required = false)
  private RunMemoryAuditCandidateRepository memoryAuditCandidates;

  @Autowired(required = false)
  private SubagentDelegationAuditRepository subagentAudits;

  public TeachingSnapshotLoader(
      RunStateStore runStateStore,
      TaskRecordService taskRecords,
      EventRepository eventRows,
      InvocationRepository invocationRows,
      GlassboxTraceStore traceStore,
      EvidenceRecordRepository recordRows,
      EvidenceBlockRepository blockRows,
      EvidenceLinkRepository linkRows,
      ReaderHeadRepository headRows,
      ReaderInputOriginRepository inputOrigins,
      LessonLaunchRepository lessonLaunches,
      ToolApprovalRequestRepository approvalRows) {
    this.runStateStore = runStateStore;
    this.taskRecords = taskRecords;
    this.eventRows = eventRows;
    this.invocationRows = invocationRows;
    this.traceStore = traceStore;
    this.recordRows = recordRows;
    this.blockRows = blockRows;
    this.linkRows = linkRows;
    this.headRows = headRows;
    this.inputOrigins = inputOrigins;
    this.lessonLaunches = lessonLaunches;
    this.approvalRows = approvalRows;
  }

  /** 事务外读取当前水位，仅用于和一次独立快照的首尾复核比较。 */
  @Transactional(readOnly = true)
  public Watermark readWatermark(String runId) {
    return new Watermark(eventRows.maxRunSeq(runId), evidenceVersion(runId));
  }

  /**
   * 在单个可重复读事务里一次性加载首屏元数据快照。
   *
   * <p>可重复读保证同一事务内的多次 SELECT 来自同一数据库快照；PostgreSQL 与 H2 均支持。
   */
  @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
  public TeachingSnapshot loadOnce(String runId) {
    var row = runStateStore.readerRun(runId);
    RunSnapshot run = row.snapshot();
    TaskDefinition task = taskRecords.taskDefinition(run.taskId().toString());
    List<RecordView> records =
        recordRows.findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(runId).stream()
            .map(RecordView::from)
            .toList();
    List<BlockView> blocks = blockRows.findByRunId(runId).stream().map(BlockView::from).toList();
    List<LinkView> links = linkRows.findByRunId(runId).stream().map(LinkView::from).toList();
    Optional<LessonLaunchEntity> launch = lessonLaunches.findByRunId(runId);
    List<PlanNodeFact> planNodes =
        plans == null ? List.of() : plans.find(runId).stream().map(PlanNodeFact::from).toList();
    List<HandoffFact> handoffs =
        workflows == null
            ? List.of()
            : workflows.findHandoffs(runId).stream()
                .map(
                    h ->
                        new HandoffFact(
                            h.acceptedAt(),
                            h.senderAttempt(),
                            h.senderNode(),
                            h.senderAgent(),
                            h.dependencyId(),
                            h.receiverAttempt(),
                            h.receiverNode(),
                            h.receiverAgent(),
                            h.sourceRunId(),
                            h.sourceResult(),
                            workflows
                                .findAcceptedToolEvidence(h.receiverAttempt(), h.dependencyId())
                                .stream()
                                .map(
                                    e ->
                                        new ReaderProjectionStore.HandoffToolEvidenceFact(
                                            e.toolCallId().toString(),
                                            e.tool() == null ? null : e.tool().name(),
                                            e.version(),
                                            e.resourceVersion()))
                                .toList()))
                .toList();
    List<AssemblyFact> assemblyFacts =
        assemblies == null
            ? List.of()
            : assemblies.agentAssemblies(runId).stream().map(AssemblyFact::from).toList();
    List<PendingApprovalFact> pendingApprovals =
        approvalRows == null
            ? List.of()
            : approvalRows.findByRunIdOrderByRequestedAtDesc(runId).stream()
                .filter(
                    a -> a.getStatus() == dev.workbench.framework.tool.ToolApprovalStatus.PENDING)
                .map(PendingApprovalFact::from)
                .toList();
    List<SubagentLedgerStore.Entry> subagentLedger =
        subagents == null ? List.of() : subagents.forRun(runId);
    List<TeachingSnapshot.CostReservationFact> costReservationFacts =
        costReservations == null
            ? List.of()
            : costReservations.findByRunIdOrderByCreatedAtAsc(runId).stream()
                .map(
                    reservation ->
                        new TeachingSnapshot.CostReservationFact(
                            reservation.getId(),
                            reservation.getPriceVersionId(),
                            reservation.getReservedMicros(),
                            reservation.getSettledMicros(),
                            reservation.getOverBudgetMicros(),
                            reservation.getStatus(),
                            reservation.getCreatedAt(),
                            reservation.getUpdatedAt()))
                .toList();
    TeachingSnapshot.CostLimitFact costLimitFact =
        costLimits == null
            ? null
            : costLimits
                .findById(runId)
                .map(
                    limit ->
                        new TeachingSnapshot.CostLimitFact(
                            limit.getRunId(),
                            limit.getMaxCostMicros(),
                            limit.getReservedMicros(),
                            limit.getSettledMicros(),
                            limit.getUnknownCalls(),
                            limit.getOverageMicros(),
                            limit.getCreatedAt(),
                            limit.getUpdatedAt()))
                .orElse(null);
    List<TeachingSnapshot.CheckpointFact> checkpointFacts =
        checkpoints == null
            ? List.of()
            : checkpoints.findByRunId(runId).stream()
                .map(
                    checkpoint ->
                        new TeachingSnapshot.CheckpointFact(
                            checkpoint.id(),
                            checkpoint.version(),
                            checkpoint.stage(),
                            checkpoint.rounds(),
                            checkpoint.tools(),
                            checkpoint.elapsedMs(),
                            checkpoint.engine(),
                            checkpoint.createdAt()))
                .toList();
    var recoveryTypes =
        Set.of("CHECKPOINT_SAVED", "CHECKPOINT_SKIPPED", "RESUMED", "RECOVERY_STARTED");
    List<TeachingSnapshot.RecoveryEventFact> recoveryEvents =
        eventRows.findByRunId(runId).stream()
            .filter(event -> recoveryTypes.contains(event.getEventType()))
            .map(
                event ->
                    new TeachingSnapshot.RecoveryEventFact(
                        event.getEventType(),
                        event.getRunSeq(),
                        event.getReasonCode(),
                        event.getCreatedAt(),
                        event.getNodeId()))
            .toList();
    Map<String, ModelCallContextMetadata> contextMetadataByModelCall = Map.of();
    if (modelCallPayloads != null) {
      var rows = modelCallPayloads.findContextMetadataByRunId(runId);
      if (rows != null && !rows.isEmpty()) {
        var map = new LinkedHashMap<String, ModelCallContextMetadata>();
        for (var meta : rows) {
          if (meta != null && meta.modelCallId() != null && !meta.modelCallId().isBlank()) {
            map.putIfAbsent(meta.modelCallId(), meta);
          }
        }
        contextMetadataByModelCall = Map.copyOf(map);
      }
    }
    List<TeachingSnapshot.MemoryAuditCandidateFact> memoryAuditFacts =
        memoryAuditCandidates == null
            ? List.of()
            : memoryAuditCandidates.findByRunIdOrderByTotalScoreDescIdAsc(runId).stream()
                .map(
                    c ->
                        new TeachingSnapshot.MemoryAuditCandidateFact(
                            c.getId(),
                            c.getAgentId(),
                            c.getMemoryId(),
                            c.getMemoryVersion(),
                            c.getMemoryType(),
                            c.getDisposition(),
                            c.getTotalScore(),
                            c.getReasonCode(),
                            c.getContentExcerpt(),
                            c.getRecordedAt()))
                .toList();
    List<TeachingSnapshot.SubagentDelegationAuditFact> subagentAuditFacts =
        subagentAudits == null
            ? List.of()
            : subagentAudits.findByRunIdOrderByRecordedAtAscIdAsc(runId).stream()
                .map(
                    a ->
                        new TeachingSnapshot.SubagentDelegationAuditFact(
                            a.getId(),
                            a.getSubagentLedgerId(),
                            a.getSubagentCallId(),
                            a.getParentNodeId(),
                            a.getGrantedToolsJson(),
                            a.getInputExcerpt(),
                            a.getOutputExcerpt(),
                            a.getParentAdoptionStatus(),
                            a.getParentAdoptionRef(),
                            a.getRecordedAt()))
                .toList();
    return new TeachingSnapshot(
        run,
        task,
        row.stopCause(),
        eventRows.maxRunSeq(runId),
        evidenceVersion(runId),
        invocationRows.findModelCalls(runId),
        invocationRows.findToolCalls(runId),
        traceStore.gatewayChecksByRun(runId),
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblyFacts,
        pendingApprovals,
        launch.map(LessonLaunchEntity::getTemplateId).orElse(null),
        launch.map(LessonLaunchEntity::getLaunchId).orElse(null),
        inputOrigins.findByRunIdOrderByOriginKeyAsc(runId).stream()
            .map(
                o ->
                    new TeachingSnapshot.InputOriginFact(
                        o.getOriginKey(),
                        o.getRunId(),
                        o.getRecordId(),
                        o.getRevision(),
                        o.getBlockId(),
                        o.getReceiverAttemptId(),
                        o.getDependencyNodeId(),
                        o.getSourceKind(),
                        o.getSourceNodeId(),
                        o.getSourceExecutionId(),
                        o.getInputOrdinal(),
                        o.getFieldKind(),
                        o.getReceiptKey(),
                        o.getRelationKind(),
                        o.getSchemaVersion()))
            .toList(),
        subagentLedger,
        costReservationFacts,
        costLimitFact,
        checkpointFacts,
        recoveryEvents,
        contextMetadataByModelCall,
        memoryAuditFacts,
        subagentAuditFacts);
  }

  private long evidenceVersion(String runId) {
    return headRows.findById(runId).map(ReaderHeadEntity::getEvidenceVersion).orElse(0L);
  }
}
