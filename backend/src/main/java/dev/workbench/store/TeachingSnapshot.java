package dev.workbench.store;

import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.persistence.repository.view.ModelCallContextMetadata;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.PendingApprovalFact;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.List;
import java.util.Map;

/**
 * 教学对照首屏所需的裁剪只读快照。
 *
 * <p>不携带历史模型正文、sourceResult 全文或任何分片内容；仅含结构化元数据、受限引用、检查事实与待办。 所有列表在构造时冻结，读取方不能回写数据库。可选来源映射在 B 批接入；A
 * 批恒为空列表。
 */
public record TeachingSnapshot(
    RunSnapshot run,
    TaskDefinition task,
    String stopCause,
    long lastRunSeq,
    long evidenceVersion,
    List<ModelData> models,
    List<ToolData> tools,
    Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
    List<RecordView> records,
    List<BlockView> blocks,
    List<LinkView> links,
    List<PlanNodeFact> planNodes,
    List<HandoffFact> handoffs,
    List<AssemblyFact> assemblies,
    List<PendingApprovalFact> pendingApprovals,
    String lessonTemplateId,
    String lessonLaunchId,
    List<InputOriginFact> inputOrigins,
    List<SubagentLedgerStore.Entry> subagentLedger,
    List<CostReservationFact> costReservations,
    CostLimitFact costLimit,
    List<CheckpointFact> checkpoints,
    List<RecoveryEventFact> recoveryEvents,
    Map<String, ModelCallContextMetadata> contextMetadataByModelCall,
    List<MemoryAuditCandidateFact> memoryAuditCandidates,
    List<SubagentDelegationAuditFact> subagentAudits) {

  public TeachingSnapshot {
    models = models == null ? List.of() : List.copyOf(models);
    tools = tools == null ? List.of() : List.copyOf(tools);
    gatewayChecksByToolCall =
        gatewayChecksByToolCall == null
            ? Map.of()
            : java.util.Collections.unmodifiableMap(
                new java.util.LinkedHashMap<>(gatewayChecksByToolCall));
    records = records == null ? List.of() : List.copyOf(records);
    blocks = blocks == null ? List.of() : List.copyOf(blocks);
    links = links == null ? List.of() : List.copyOf(links);
    planNodes = planNodes == null ? List.of() : List.copyOf(planNodes);
    handoffs = handoffs == null ? List.of() : List.copyOf(handoffs);
    assemblies = assemblies == null ? List.of() : List.copyOf(assemblies);
    pendingApprovals = pendingApprovals == null ? List.of() : List.copyOf(pendingApprovals);
    inputOrigins = inputOrigins == null ? List.of() : List.copyOf(inputOrigins);
    subagentLedger = subagentLedger == null ? List.of() : List.copyOf(subagentLedger);
    costReservations = costReservations == null ? List.of() : List.copyOf(costReservations);
    checkpoints = checkpoints == null ? List.of() : List.copyOf(checkpoints);
    recoveryEvents = recoveryEvents == null ? List.of() : List.copyOf(recoveryEvents);
    contextMetadataByModelCall =
        contextMetadataByModelCall == null
            ? Map.of()
            : java.util.Collections.unmodifiableMap(
                new java.util.LinkedHashMap<>(contextMetadataByModelCall));
    memoryAuditCandidates =
        memoryAuditCandidates == null ? List.of() : List.copyOf(memoryAuditCandidates);
    subagentAudits = subagentAudits == null ? List.of() : List.copyOf(subagentAudits);
  }

  /** 兼容尚未加载 2.2 机制审计与上下文元数据投影的调用方。 */
  public TeachingSnapshot(
      RunSnapshot run,
      TaskDefinition task,
      String stopCause,
      long lastRunSeq,
      long evidenceVersion,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String lessonTemplateId,
      String lessonLaunchId,
      List<InputOriginFact> inputOrigins,
      List<SubagentLedgerStore.Entry> subagentLedger,
      List<CostReservationFact> costReservations,
      CostLimitFact costLimit,
      List<CheckpointFact> checkpoints,
      List<RecoveryEventFact> recoveryEvents) {
    this(
        run,
        task,
        stopCause,
        lastRunSeq,
        evidenceVersion,
        models,
        tools,
        gatewayChecksByToolCall,
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblies,
        pendingApprovals,
        lessonTemplateId,
        lessonLaunchId,
        inputOrigins,
        subagentLedger,
        costReservations,
        costLimit,
        checkpoints,
        recoveryEvents,
        Map.of(),
        List.of(),
        List.of());
  }

  /** 兼容不读取 S09 子任务账本的旧调用方：缺失即空列表，不生成子任务卡。 */
  public TeachingSnapshot(
      RunSnapshot run,
      TaskDefinition task,
      String stopCause,
      long lastRunSeq,
      long evidenceVersion,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String lessonTemplateId,
      String lessonLaunchId,
      List<InputOriginFact> inputOrigins) {
    this(
        run,
        task,
        stopCause,
        lastRunSeq,
        evidenceVersion,
        models,
        tools,
        gatewayChecksByToolCall,
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblies,
        pendingApprovals,
        lessonTemplateId,
        lessonLaunchId,
        inputOrigins,
        List.of());
  }

  /** 兼容不读取费用账本的旧调用方：缺失表示没有加载，不推断「从未预留」「费用为 0」或「预算不存在」。 */
  public TeachingSnapshot(
      RunSnapshot run,
      TaskDefinition task,
      String stopCause,
      long lastRunSeq,
      long evidenceVersion,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String lessonTemplateId,
      String lessonLaunchId,
      List<InputOriginFact> inputOrigins,
      List<SubagentLedgerStore.Entry> subagentLedger) {
    this(
        run,
        task,
        stopCause,
        lastRunSeq,
        evidenceVersion,
        models,
        tools,
        gatewayChecksByToolCall,
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblies,
        pendingApprovals,
        lessonTemplateId,
        lessonLaunchId,
        inputOrigins,
        subagentLedger,
        List.of(),
        null,
        List.of(),
        List.of());
  }

  /** 兼容尚未读取检查点元数据的调用方；空列表表示没有加载，不等同于运行没有保存过检查点。 */
  public TeachingSnapshot(
      RunSnapshot run,
      TaskDefinition task,
      String stopCause,
      long lastRunSeq,
      long evidenceVersion,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String lessonTemplateId,
      String lessonLaunchId,
      List<InputOriginFact> inputOrigins,
      List<SubagentLedgerStore.Entry> subagentLedger,
      List<CostReservationFact> costReservations,
      CostLimitFact costLimit) {
    this(
        run,
        task,
        stopCause,
        lastRunSeq,
        evidenceVersion,
        models,
        tools,
        gatewayChecksByToolCall,
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblies,
        pendingApprovals,
        lessonTemplateId,
        lessonLaunchId,
        inputOrigins,
        subagentLedger,
        costReservations,
        costLimit,
        List.of(),
        List.of());
  }

  /** 兼容不读取恢复事件行的调用方；空列表表示未加载，不等同于真实运行没有这些事件。 */
  public TeachingSnapshot(
      RunSnapshot run,
      TaskDefinition task,
      String stopCause,
      long lastRunSeq,
      long evidenceVersion,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> gatewayChecksByToolCall,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      List<PlanNodeFact> planNodes,
      List<HandoffFact> handoffs,
      List<AssemblyFact> assemblies,
      List<PendingApprovalFact> pendingApprovals,
      String lessonTemplateId,
      String lessonLaunchId,
      List<InputOriginFact> inputOrigins,
      List<SubagentLedgerStore.Entry> subagentLedger,
      List<CostReservationFact> costReservations,
      CostLimitFact costLimit,
      List<CheckpointFact> checkpoints) {
    this(
        run,
        task,
        stopCause,
        lastRunSeq,
        evidenceVersion,
        models,
        tools,
        gatewayChecksByToolCall,
        records,
        blocks,
        links,
        planNodes,
        handoffs,
        assemblies,
        pendingApprovals,
        lessonTemplateId,
        lessonLaunchId,
        inputOrigins,
        subagentLedger,
        costReservations,
        costLimit,
        checkpoints,
        List.of());
  }

  /** 单次费用预留的只读投影；金额均为整数微单位，settledMicros 为空表示尚未结算/结算未知，不是 0。 */
  public record CostReservationFact(
      String reservationId,
      String priceVersionId,
      long reservedMicros,
      Long settledMicros,
      long overBudgetMicros,
      String status,
      String createdAt,
      String updatedAt) {}

  /** 运行费用账本的当前累计值；reservedMicros 是仍挂起的预留，不能直接当余额、已消耗或释放金额。 */
  public record CostLimitFact(
      String runId,
      long maxCostMicros,
      long reservedMicros,
      long settledMicros,
      int unknownCalls,
      long overageMicros,
      String createdAt,
      String updatedAt) {}

  /** 已保存检查点的受控元数据；刻意不携带 toolResult、正文或校验和，不能由行存在推断恢复成功。 */
  public record CheckpointFact(
      String checkpointId,
      Integer version,
      String stage,
      Integer rounds,
      Integer tools,
      Long elapsedMs,
      String engine,
      String createdAt) {}

  /** 已记录恢复相关事件的受控元数据；刻意不带 message/错误正文，事件名称不证明恢复成功。 */
  public record RecoveryEventFact(
      String eventType, Long runSeq, String reasonCode, String createdAt, String nodeId) {}

  /** S07 记忆检索候选/淘汰只读审计事实；摘要已脱敏且 ≤240 码点。 */
  public record MemoryAuditCandidateFact(
      String id,
      String agentId,
      String memoryId,
      int memoryVersion,
      String memoryType,
      String disposition,
      double totalScore,
      String reasonCode,
      String contentExcerpt,
      String recordedAt) {}

  /** S09 子任务授权、脱敏输入输出摘要与父采纳状态审计事实。 */
  public record SubagentDelegationAuditFact(
      String id,
      String subagentLedgerId,
      String subagentCallId,
      String parentNodeId,
      String grantedToolsJson,
      String inputExcerpt,
      String outputExcerpt,
      String parentAdoptionStatus,
      String parentAdoptionRef,
      String recordedAt) {}

  /** B 批补采的受信输入来源映射；字段与 {@code reader_input_origins} 对应，不携带正文。 */
  public record InputOriginFact(
      String originKey,
      String runId,
      String recordId,
      int revision,
      String blockId,
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      int inputOrdinal,
      String fieldKind,
      String receiptKey,
      String relationKind,
      int schemaVersion) {}
}
