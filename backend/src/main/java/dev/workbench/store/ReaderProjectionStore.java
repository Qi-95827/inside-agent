package dev.workbench.store;

import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.trace.GlassboxModels.ModelCallPayload;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.PlanOperations;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceChunkEntity;
import dev.workbench.persistence.entity.EvidenceLinkEntity;
import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.ReaderHeadEntity;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceChunkRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.LessonLaunchRepository;
import dev.workbench.persistence.repository.ReaderHeadRepository;
import dev.workbench.persistence.repository.ToolApprovalRequestRepository;
import dev.workbench.persistence.repository.WorkflowExecutionRepository;
import dev.workbench.persistence.repository.view.AgentData;
import dev.workbench.persistence.repository.view.HandoffView;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/** A1 证据阅读只读批量查询服务（03 §1：一次运行只读批量加载授权事实，目录查询不碰 {@code evidence_chunks.content}）。 */
@Service
@Transactional(readOnly = true)
public class ReaderProjectionStore {
  private final RunStateStore runStateStore;
  private final TaskRecordService taskRecords;
  private final EventRepository eventRows;
  private final InvocationRepository invocationRows;
  private final GlassboxTraceStore traceStore;
  private final EvidenceRecordRepository recordRows;
  private final EvidenceBlockRepository blockRows;
  private final EvidenceLinkRepository linkRows;
  private final ReaderHeadRepository headRows;
  private final EvidenceLedgerService ledgerService;
  private final EvidenceCaptureSettings settings;

  @Autowired(required = false)
  private PlanOperations plans;

  @Autowired(required = false)
  private WorkflowExecutionRepository workflows;

  @Autowired(required = false)
  private AgentAssemblyRecordService assemblies;

  @Autowired(required = false)
  private LessonLaunchRepository lessonLaunches;

  @Autowired(required = false)
  private ToolApprovalRequestRepository approvalRows;

  @Autowired(required = false)
  private EvidenceChunkRepository chunkRows;

  @Autowired(required = false)
  private TeachingSnapshotLoader teachingSnapshotLoader;

  public ReaderProjectionStore(
      RunStateStore runStateStore,
      TaskRecordService taskRecords,
      EventRepository eventRows,
      InvocationRepository invocationRows,
      GlassboxTraceStore traceStore,
      EvidenceRecordRepository recordRows,
      EvidenceBlockRepository blockRows,
      EvidenceLinkRepository linkRows,
      ReaderHeadRepository headRows,
      EvidenceLedgerService ledgerService,
      EvidenceCaptureSettings settings) {
    this.runStateStore = runStateStore;
    this.taskRecords = taskRecords;
    this.eventRows = eventRows;
    this.invocationRows = invocationRows;
    this.traceStore = traceStore;
    this.recordRows = recordRows;
    this.blockRows = blockRows;
    this.linkRows = linkRows;
    this.headRows = headRows;
    this.ledgerService = ledgerService;
    this.settings = settings;
  }

  public record RecordView(
      String recordId,
      int revision,
      String runId,
      String planVersionId,
      String nodeId,
      String attemptId,
      String agentId,
      String branchId,
      String sourceKind,
      String sourceId,
      int dispatchOrdinal,
      String direction,
      String captureState,
      String format,
      String representation,
      String maskVersion,
      long storedBytes,
      Long originalBytes,
      String gapCode,
      String createdAt) {
    static RecordView from(EvidenceRecordEntity e) {
      return new RecordView(
          e.getRecordId(),
          e.getRevision(),
          e.getRunId(),
          e.getPlanVersionId(),
          e.getNodeId(),
          e.getAttemptId(),
          e.getAgentId(),
          e.getBranchId(),
          e.getSourceKind(),
          e.getSourceId(),
          e.getDispatchOrdinal(),
          e.getDirection(),
          e.getCaptureState(),
          e.getFormat(),
          e.getRepresentation(),
          e.getMaskVersion(),
          e.getStoredBytes(),
          e.getOriginalBytes(),
          e.getGapCode(),
          e.getCreatedAt());
    }
  }

  public record BlockView(
      String recordId,
      int revision,
      String blockId,
      int messageIndex,
      int blockIndex,
      String role,
      String blockKind,
      String requestRef,
      String providerToolCallId,
      String sourceToolCallId,
      String digest,
      Long startByte,
      Long endByte,
      String coverage) {
    static BlockView from(EvidenceBlockEntity e) {
      return new BlockView(
          e.getRecordId(),
          e.getRevision(),
          e.getBlockId(),
          e.getMessageIndex(),
          e.getBlockIndex(),
          e.getRole(),
          e.getBlockKind(),
          e.getRequestRef(),
          e.getProviderToolCallId(),
          e.getSourceToolCallId(),
          e.getDigest(),
          e.getStartByte(),
          e.getEndByte(),
          e.getCoverage());
    }
  }

  public record LinkView(
      String linkId,
      String runId,
      String fromRecordId,
      int fromRevision,
      String fromBlockId,
      String toRecordId,
      int toRevision,
      String toBlockId,
      String kind,
      String basisRef,
      String ruleVersion) {
    static LinkView from(EvidenceLinkEntity e) {
      return new LinkView(
          e.getLinkId(),
          e.getRunId(),
          e.getFromRecordId(),
          e.getFromRevision(),
          e.getFromBlockId(),
          e.getToRecordId(),
          e.getToRevision(),
          e.getToBlockId(),
          e.getKind(),
          e.getBasisRef(),
          e.getRuleVersion());
    }
  }

  public record PlanNodeFact(
      String nodeId,
      int sequence,
      String key,
      String label,
      String phase,
      String role,
      String status,
      String agentId,
      String planVersionId,
      boolean workspaceRead,
      boolean workspaceWrite,
      List<String> dependencyIds,
      String startedAt,
      String finishedAt) {
    static PlanNodeFact from(PlanNode n) {
      return new PlanNodeFact(
          n.id().toString(),
          n.sequence(),
          n.key(),
          n.label(),
          n.phase(),
          n.role() == null ? null : n.role().name(),
          n.status().name(),
          n.agentId() == null ? null : n.agentId().toString(),
          n.planVersionId() == null ? null : n.planVersionId().toString(),
          n.workspaceRead(),
          n.workspaceWrite(),
          n.dependencyIds().stream().map(java.util.UUID::toString).toList(),
          n.startedAt() == null ? null : n.startedAt().toString(),
          n.finishedAt() == null ? null : n.finishedAt().toString());
    }
  }

  public record HandoffFact(
      String acceptedAt,
      String senderAttempt,
      String senderNode,
      String senderAgent,
      String dependencyId,
      String receiverAttempt,
      String receiverNode,
      String receiverAgent,
      String sourceRunId,
      String sourceResult,
      List<HandoffToolEvidenceFact> toolEvidence) {
    public HandoffFact {
      toolEvidence = toolEvidence == null ? List.of() : List.copyOf(toolEvidence);
    }

    /** 兼容未携带受信工具引用的旧调用方；空列表只表示调用方没有提供，不能宣称交接未附带引用。 */
    public HandoffFact(
        String acceptedAt,
        String senderAttempt,
        String senderNode,
        String senderAgent,
        String dependencyId,
        String receiverAttempt,
        String receiverNode,
        String receiverAgent,
        String sourceRunId,
        String sourceResult) {
      this(
          acceptedAt,
          senderAttempt,
          senderNode,
          senderAgent,
          dependencyId,
          receiverAttempt,
          receiverNode,
          receiverAgent,
          sourceRunId,
          sourceResult,
          List.of());
    }

    static HandoffFact from(HandoffView h) {
      return new HandoffFact(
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
          List.of());
    }
  }

  /** 已接受交接携带的工具回执引用；只说明材料里带了这份引用，不等于接收方执行了该工具。 */
  public record HandoffToolEvidenceFact(
      String toolId, String kind, int version, String resourceVersion) {}

  public record PendingApprovalFact(
      String id,
      String nodeId,
      String agentId,
      String toolName,
      int toolVersion,
      String riskLevel,
      String riskReason,
      String originalArgsJson,
      String requestedAt,
      String expiresAt,
      String status) {
    static PendingApprovalFact from(ToolApprovalRequestEntity e) {
      return new PendingApprovalFact(
          e.getId(),
          e.getNodeId(),
          e.getAgentId(),
          e.getToolName(),
          e.getToolVersion(),
          e.getRiskLevel(),
          e.getRiskReason(),
          e.getOriginalArgsJson(),
          e.getRequestedAt(),
          e.getExpiresAt(),
          e.getStatus().name());
    }
  }

  public record SearchHit(
      String blockId, String path, long startByte, long endByte, String coverage) {}

  public record SearchResult(
      List<SearchHit> hits,
      List<List<String>> scannedRanges,
      Long nextOffset,
      boolean scanComplete,
      String coverage) {}

  /** 一条进入装配快照的记忆元数据；不含正文，也不代表候选全量。 */
  public record MemoryMatchFact(
      String memoryId, String memoryType, double score, String matchedReason, int version) {}

  public record AssemblyFact(
      String agentId,
      String recordedAt,
      String definitionId,
      int definitionVersion,
      List<String> toolNames,
      List<String> skillIds,
      String roleProfile,
      boolean hasWorkspace,
      int fileCount,
      boolean writeAuthorized,
      String workspaceId,
      String fileScopeSha256,
      List<String> effectiveToolKinds,
      List<String> declaredTools,
      List<String> roleAuthorizedTools,
      Map<String, String> toolDecisions,
      String assemblyReasonKey,
      List<MemoryMatchFact> memoryMatches) {
    /** 兼容未扩展记忆明细的旧调用方：null 表示未记录，不能用空列表冒充已查明无记忆。 */
    public AssemblyFact(
        String agentId,
        String recordedAt,
        String definitionId,
        int definitionVersion,
        List<String> toolNames,
        List<String> skillIds,
        String roleProfile,
        boolean hasWorkspace,
        int fileCount,
        boolean writeAuthorized,
        String workspaceId,
        String fileScopeSha256,
        List<String> effectiveToolKinds,
        List<String> declaredTools,
        List<String> roleAuthorizedTools,
        Map<String, String> toolDecisions,
        String assemblyReasonKey) {
      this(
          agentId,
          recordedAt,
          definitionId,
          definitionVersion,
          toolNames,
          skillIds,
          roleProfile,
          hasWorkspace,
          fileCount,
          writeAuthorized,
          workspaceId,
          fileScopeSha256,
          effectiveToolKinds,
          declaredTools,
          roleAuthorizedTools,
          toolDecisions,
          assemblyReasonKey,
          null);
    }

    /** 兼容旧调用方与没有装配裁剪决策的历史快照：后五项保持 null 表示未记录。 */
    public AssemblyFact(
        String agentId,
        String recordedAt,
        String definitionId,
        int definitionVersion,
        List<String> toolNames,
        List<String> skillIds,
        String roleProfile,
        boolean hasWorkspace,
        int fileCount,
        boolean writeAuthorized,
        String workspaceId,
        String fileScopeSha256) {
      this(
          agentId,
          recordedAt,
          definitionId,
          definitionVersion,
          toolNames,
          skillIds,
          roleProfile,
          hasWorkspace,
          fileCount,
          writeAuthorized,
          workspaceId,
          fileScopeSha256,
          null,
          null,
          null,
          null,
          null);
    }

    public AssemblyFact(
        String agentId,
        String recordedAt,
        String definitionId,
        int definitionVersion,
        List<String> toolNames,
        List<String> skillIds,
        String roleProfile) {
      this(
          agentId,
          recordedAt,
          definitionId,
          definitionVersion,
          toolNames,
          skillIds,
          roleProfile,
          true,
          1,
          toolNames != null && toolNames.stream().anyMatch(t -> t.contains("WRITE")),
          null,
          null);
    }

    static AssemblyFact from(AgentAssemblySnapshot.Recorded r) {
      var snap = r.snapshot();
      var comp = snap.components();
      List<String> toolNames =
          comp.tools() == null
              ? List.of()
              : comp.tools().keySet().stream()
                  .map(dev.workbench.domain.ToolKind::recordName)
                  .sorted()
                  .toList();
      List<String> effectiveKinds =
          comp.tools() == null
              ? List.of()
              : comp.tools().keySet().stream().map(Enum::name).sorted().toList();
      List<String> skillIds =
          comp.skills() == null
              ? List.of()
              : comp.skills().stream().map(s -> s.id().name()).toList();
      List<MemoryMatchFact> memories =
          comp.memoryMatches() == null
              ? List.of()
              : comp.memoryMatches().stream()
                  .map(
                      m ->
                          new MemoryMatchFact(
                              m.memoryId(),
                              m.memoryType(),
                              m.score(),
                              m.matchedReason(),
                              m.version()))
                  .toList();
      var auth = comp.authorization();
      var decision = comp.assemblyDecision();
      return new AssemblyFact(
          r.agentId().toString(),
          r.recordedAt().toString(),
          comp.definition() == null ? null : comp.definition().id(),
          comp.definition() == null ? 0 : comp.definition().version(),
          toolNames,
          skillIds,
          auth == null || auth.profile() == null ? null : auth.profile().name(),
          auth != null && auth.workspaceId() != null,
          auth == null ? 0 : auth.fileCount(),
          auth != null && auth.writeAuthorized(),
          auth == null ? null : auth.workspaceId(),
          auth == null ? null : auth.fileScopeSha256(),
          effectiveKinds,
          decision == null ? null : decision.declaredTools(),
          decision == null ? null : decision.roleAuthorizedTools(),
          decision == null ? null : decision.decisionByTool(),
          decision == null ? null : decision.reasonKey(),
          memories);
    }
  }

  public record RunReaderFacts(
      RunSnapshot run,
      TaskDefinition task,
      long lastRunSeq,
      long evidenceVersion,
      List<AgentData> agents,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, ModelCallPayload> modelPayloads,
      Map<String, ToolCallTrace> toolTraces,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      String lessonTemplateId,
      String lessonLaunchId,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String stopCause) {
    public RunReaderFacts(
        RunSnapshot run,
        TaskDefinition task,
        long lastRunSeq,
        long evidenceVersion,
        List<AgentData> agents,
        List<ModelData> models,
        List<ToolData> tools,
        Map<String, ModelCallPayload> modelPayloads,
        Map<String, ToolCallTrace> toolTraces,
        List<RecordView> records,
        List<BlockView> blocks,
        List<LinkView> links,
        String lessonTemplateId,
        String lessonLaunchId,
        List<PlanNodeFact> planNodes,
        List<HandoffFact> handoffs,
        List<AssemblyFact> assemblies) {
      this(
          run,
          task,
          lastRunSeq,
          evidenceVersion,
          agents,
          models,
          tools,
          modelPayloads,
          toolTraces,
          records,
          blocks,
          links,
          lessonTemplateId,
          lessonLaunchId,
          planNodes,
          handoffs,
          assemblies,
          List.of(),
          null);
    }

    public RunReaderFacts(
        RunSnapshot run,
        TaskDefinition task,
        long lastRunSeq,
        long evidenceVersion,
        List<AgentData> agents,
        List<ModelData> models,
        List<ToolData> tools,
        Map<String, ModelCallPayload> modelPayloads,
        Map<String, ToolCallTrace> toolTraces,
        List<RecordView> records,
        List<BlockView> blocks,
        List<LinkView> links) {
      this(
          run,
          task,
          lastRunSeq,
          evidenceVersion,
          agents,
          models,
          tools,
          modelPayloads,
          toolTraces,
          records,
          blocks,
          links,
          null,
          null,
          List.of(),
          List.of(),
          List.of(),
          List.of(),
          null);
    }
  }

  public boolean isReaderEnabled() {
    return settings.isReaderEnabled();
  }

  public byte[] cursorHmacKey() {
    return settings.cursorHmacKey();
  }

  public long currentEvidenceVersion(String runId) {
    return headRows.findById(runId).map(ReaderHeadEntity::getEvidenceVersion).orElse(0L);
  }

  /**
   * 2.2 教学快照入口：事务外至多三次独立一致读取并首尾复核水位。
   *
   * <p>挂起调用方事务，确保每次尝试都由 {@link TeachingSnapshotLoader} 开启新的只读可重复读快照；
   * 绝不在一个事务内反复读同一快照冒充新鲜度检查。持续变化返回空结果，由上层呈现 UNSTABLE/409。
   */
  @Transactional(propagation = Propagation.NOT_SUPPORTED)
  public Optional<TeachingSnapshot> loadTeachingSnapshot(String runId) {
    if (teachingSnapshotLoader == null) {
      throw new IllegalStateException("教学快照加载器不可用。");
    }
    for (int attempt = 0; attempt < 3; attempt++) {
      var before = teachingSnapshotLoader.readWatermark(runId);
      var snapshot = teachingSnapshotLoader.loadOnce(runId);
      var after = teachingSnapshotLoader.readWatermark(runId);
      if (before.equals(after)
          && snapshot.lastRunSeq() == after.lastRunSeq()
          && snapshot.evidenceVersion() == after.evidenceVersion()) {
        return Optional.of(snapshot);
      }
    }
    return Optional.empty();
  }

  public RunReaderFacts loadFacts(String runId) {
    RunReaderFacts result = null;
    for (int attempt = 0; attempt < 3; attempt++) {
      long beforeSeq = eventRows.maxRunSeq(runId);
      long beforeEv = currentEvidenceVersion(runId);
      result = loadFactsOnce(runId, beforeSeq, beforeEv);
      long afterSeq = eventRows.maxRunSeq(runId);
      long afterEv = currentEvidenceVersion(runId);
      if (beforeSeq == afterSeq && beforeEv == afterEv) {
        return result;
      }
    }
    return result;
  }

  private RunReaderFacts loadFactsOnce(String runId, long lastSeq, long evVersion) {
    var row = runStateStore.readerRun(runId);
    RunSnapshot run = row.snapshot();
    TaskDefinition task = taskRecords.taskDefinition(run.taskId().toString());
    List<AgentData> agents = invocationRows.findAgentCalls(runId);
    List<ModelData> models = invocationRows.findModelCalls(runId);
    List<ToolData> tools = invocationRows.findToolCalls(runId);
    Map<String, ModelCallPayload> modelPayloads = traceStore.modelPayloadsByRun(runId);
    Map<String, ToolCallTrace> toolTraces = traceStore.toolTracesByRun(runId);
    List<RecordView> records =
        recordRows.findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(runId).stream()
            .map(RecordView::from)
            .toList();
    List<BlockView> blocks = blockRows.findByRunId(runId).stream().map(BlockView::from).toList();
    List<LinkView> links = linkRows.findByRunId(runId).stream().map(LinkView::from).toList();
    var launch =
        lessonLaunches == null
            ? Optional.<dev.workbench.persistence.entity.LessonLaunchEntity>empty()
            : lessonLaunches.findByRunId(runId);
    String lessonTemplateId =
        launch.map(dev.workbench.persistence.entity.LessonLaunchEntity::getTemplateId).orElse(null);
    String lessonLaunchId =
        launch.map(dev.workbench.persistence.entity.LessonLaunchEntity::getLaunchId).orElse(null);
    List<PlanNodeFact> planNodes =
        plans == null ? List.of() : plans.find(runId).stream().map(PlanNodeFact::from).toList();
    List<HandoffFact> handoffs =
        workflows == null
            ? List.of()
            : workflows.findHandoffs(runId).stream().map(HandoffFact::from).toList();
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
    return new RunReaderFacts(
        run,
        task,
        lastSeq,
        evVersion,
        agents,
        models,
        tools,
        modelPayloads,
        toolTraces,
        records,
        blocks,
        links,
        lessonTemplateId,
        lessonLaunchId,
        planNodes,
        handoffs,
        assemblyFacts,
        pendingApprovals,
        row.stopCause());
  }

  /**
   * 03 §4 有界流式字面检索：单批最多扫描 1 MiB（{@code 1_048_576} 字节）， 跨分片仅在连续字节区间保留 {@code literalBytes.length -
   * 1} 尾缓冲；遇到空洞立即清空尾缓冲，绝不跨遮蔽/缺失空洞匹配。
   */
  public SearchResult searchRecordLiteral(
      String runId, String recordId, int revision, String literal, long startOffset, int limit) {
    var rec =
        findRecord(runId, recordId, revision)
            .orElseThrow(() -> new org.springframework.dao.EmptyResultDataAccessException(1));
    if (EvidenceLedgerService.STATE_TOMBSTONED.equals(rec.captureState())) {
      throw new EvidenceLedgerService.TombstonedEvidenceException("该证据记录已被清理回收。");
    }
    if (EvidenceLedgerService.STATE_WRITING.equals(rec.captureState()) || chunkRows == null) {
      return new SearchResult(List.of(), List.of(), null, false, "UNKNOWN");
    }
    byte[] needle = literal.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    if (needle.length == 0) {
      return new SearchResult(List.of(), List.of(), null, true, "COMPLETE");
    }
    long totalStored = rec.storedBytes();
    if (totalStored <= 0L || startOffset >= totalStored) {
      String cov =
          EvidenceLedgerService.STATE_COMPLETE.equals(rec.captureState()) ? "COMPLETE" : "PARTIAL";
      return new SearchResult(List.of(), List.of(), null, true, cov);
    }

    // 回读最多 needle.length - 1 字节以支持跨分片匹配；按 endByte 去重确保分页无缝不重不漏
    long effectiveStart = Math.max(0L, startOffset - (needle.length - 1L));
    var startList =
        chunkRows.findChunkCoveringOrBeforeOffset(
            recordId,
            revision,
            effectiveStart,
            org.springframework.data.domain.PageRequest.of(0, 1));
    if (startList.isEmpty()) {
      return new SearchResult(List.of(), List.of(), null, true, "PARTIAL");
    }
    int startPartNo = startList.getFirst().getPartNo();
    List<BlockView> blocks = findBlocks(recordId, revision);

    final long maxScanBytes = 1_048_576L;
    long scannedThisBatch = 0L;
    long prevChunkEnd = -1L;
    byte[] carry = new byte[0];
    long carryStartByte = 0L;

    List<SearchHit> hits = new java.util.ArrayList<>();
    List<List<String>> scannedRanges = new java.util.ArrayList<>();
    java.util.Set<Long> seenEndBytes = new java.util.HashSet<>();
    Long nextOffset = null;
    boolean hasMoreChunks = false;

    int batchPart = startPartNo;
    loop:
    while (true) {
      var chunks =
          chunkRows.findChunksFromPart(
              recordId, revision, batchPart, org.springframework.data.domain.PageRequest.of(0, 16));
      if (chunks.isEmpty()) break;
      for (EvidenceChunkEntity chunk : chunks) {
        if (scannedThisBatch >= maxScanBytes || hits.size() >= limit) {
          hasMoreChunks = true;
          break loop;
        }
        long chunkStart = chunk.getStartByte();
        byte[] chunkBytes =
            chunk.getContent() == null
                ? new byte[0]
                : chunk.getContent().getBytes(java.nio.charset.StandardCharsets.UTF_8);
        long chunkEnd = chunkStart + chunkBytes.length;

        // 检测分片空洞：若与上一分片不连续，立即清空 carry 防止跨空洞伪匹配
        if (prevChunkEnd >= 0 && chunkStart != prevChunkEnd) {
          carry = new byte[0];
        }

        byte[] window = new byte[carry.length + chunkBytes.length];
        System.arraycopy(carry, 0, window, 0, carry.length);
        System.arraycopy(chunkBytes, 0, window, carry.length, chunkBytes.length);
        long windowStartByte = carry.length > 0 ? carryStartByte : chunkStart;

        long visibleRangeStart = Math.max(startOffset, chunkStart);
        if (visibleRangeStart < chunkEnd) {
          scannedRanges.add(List.of(Long.toString(visibleRangeStart), Long.toString(chunkEnd)));
          scannedThisBatch += (chunkEnd - visibleRangeStart);
        }

        for (int pos = 0; pos <= window.length - needle.length; pos++) {
          if (matchesAt(window, pos, needle)) {
            long hitStart = windowStartByte + pos;
            long hitEnd = hitStart + needle.length;
            if (hitEnd > startOffset && seenEndBytes.add(hitEnd)) {
              BlockView matchedBlock = findCoveringBlock(blocks, hitStart, hitEnd);
              String coverage =
                  EvidenceLedgerService.STATE_COMPLETE.equals(rec.captureState())
                      ? (matchedBlock == null ? "COMPLETE" : "COMPLETE")
                      : "PARTIAL";
              hits.add(
                  new SearchHit(
                      matchedBlock == null ? null : matchedBlock.blockId(),
                      matchedBlock == null ? null : matchedBlock.blockKind(),
                      hitStart,
                      hitEnd,
                      coverage));
              if (hits.size() >= limit) {
                nextOffset = hitEnd;
                hasMoreChunks = hitEnd < totalStored;
                break loop;
              }
            }
          }
        }

        int keep = Math.min(needle.length - 1, window.length);
        if (keep > 0) {
          carry = java.util.Arrays.copyOfRange(window, window.length - keep, window.length);
          carryStartByte = chunkEnd - keep;
        } else {
          carry = new byte[0];
        }
        prevChunkEnd = chunkEnd;
        nextOffset = chunkEnd;
        batchPart = chunk.getPartNo() + 1;
      }
    }

    boolean scanComplete = !hasMoreChunks && (nextOffset == null || nextOffset >= totalStored);
    String coverage =
        EvidenceLedgerService.STATE_COMPLETE.equals(rec.captureState()) ? "COMPLETE" : "PARTIAL";
    return new SearchResult(
        hits, scannedRanges, scanComplete ? null : nextOffset, scanComplete, coverage);
  }

  private static boolean matchesAt(byte[] haystack, int offset, byte[] needle) {
    for (int i = 0; i < needle.length; i++) {
      if (haystack[offset + i] != needle[i]) return false;
    }
    return true;
  }

  private static BlockView findCoveringBlock(List<BlockView> blocks, long start, long end) {
    for (BlockView b : blocks) {
      if (start >= b.startByte() && end <= b.endByte()) return b;
    }
    return null;
  }

  public Optional<RecordView> findRecord(String runId, String recordId, int revision) {
    return recordRows
        .findByRunIdAndRecordIdAndRevision(runId, recordId, revision)
        .map(RecordView::from);
  }

  public List<BlockView> findBlocks(String recordId, int revision) {
    return blockRows
        .findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(recordId, revision)
        .stream()
        .map(BlockView::from)
        .toList();
  }

  public EvidenceLedgerService.ContentSlice readContentSlice(
      String runId, String recordId, int revision, long startByte, int maxBytes) {
    return ledgerService.readContentSlice(runId, recordId, revision, startByte, maxBytes);
  }
}
