package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.TeachingSnapshot;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/**
 * 一次只读快照内的授权事实索引。
 *
 * <p>仅基于 {@link TeachingSnapshot} 的稳定身份建立索引：先按 recordId 选最新修订并剔除墓碑/未发布状态，再验证
 * 两端记录与块存在；缺失身份只禁止相应连接，绝不回退到同名、第一条或文本搜索。
 */
final class TeachingEvidenceIndex {
  final TeachingSnapshot snapshot;
  final String runId;
  final Map<String, RecordView> effectiveRecordsById = new LinkedHashMap<>();
  final Map<String, BlockView> blocksByGlobalKey = new LinkedHashMap<>();
  final Map<String, List<BlockView>> blocksByRecordKey = new HashMap<>();
  final List<RecordView> recordsInTrustedOrder = new ArrayList<>();
  final List<LinkView> validLinks = new ArrayList<>();
  final Map<String, ToolData> tools = new LinkedHashMap<>();
  final Set<String> ambiguousToolIds = new HashSet<>();
  final Map<String, List<GatewayCheck>> gatewayChecksByTool = new HashMap<>();
  final List<ModelData> models = new ArrayList<>();
  final Set<String> branches = new LinkedHashSet<>();
  final Set<String> allActionIds = new LinkedHashSet<>();
  private final Map<String, ScopeDto> fallbackScopeByAgent = new HashMap<>();
  private final Map<String, ActionRef> actionRefs = new HashMap<>();

  record ActionRef(String actionId, int revision, ScopeDto scope) {}

  TeachingEvidenceIndex(TeachingSnapshot snapshot) {
    this.snapshot = snapshot;
    this.runId = snapshot.run().id().toString();
    // 1) 每个 recordId 只承认最新修订；最新修订墓碑或未发布时整条不可见，不回退到旧修订。
    var latest = new LinkedHashMap<String, RecordView>();
    for (var rec : snapshot.records()) {
      var current = latest.get(rec.recordId());
      if (current == null || rec.revision() > current.revision()) latest.put(rec.recordId(), rec);
    }
    for (var rec : latest.values()) {
      if (!published(rec.captureState())) continue;
      if (!runId.equals(rec.runId())) continue;
      effectiveRecordsById.put(rec.recordId(), rec);
    }
    // 保持快照已经提供的受信事件顺序（createdAt + recordId + revision），不按客户端时间重排。
    for (var rec : snapshot.records()) {
      var effective = effectiveRecordsById.get(rec.recordId());
      if (effective != null && effective.revision() == rec.revision())
        recordsInTrustedOrder.add(rec);
    }
    var rawBlocks = new ArrayList<BlockView>();
    for (var blk : snapshot.blocks()) {
      var rec = effectiveRecordsById.get(blk.recordId());
      if (rec == null || rec.revision() != blk.revision()) continue;
      rawBlocks.add(blk);
    }
    rawBlocks.sort(
        Comparator.comparing(BlockView::recordId)
            .thenComparingInt(BlockView::revision)
            .thenComparingInt(BlockView::messageIndex)
            .thenComparingInt(BlockView::blockIndex)
            .thenComparing(BlockView::blockId));
    for (var blk : rawBlocks) {
      String recordKey = recordKey(blk.recordId(), blk.revision());
      blocksByRecordKey.computeIfAbsent(recordKey, key -> new ArrayList<>()).add(blk);
      blocksByGlobalKey.put(blockGlobalKey(blk.recordId(), blk.revision(), blk.blockId()), blk);
    }
    for (var rec : effectiveRecordsById.values()) {
      branches.add(branch(rec));
    }
    branches.add("main");
    for (var link : snapshot.links()) {
      if (link == null || !runId.equals(link.runId())) continue;
      if (!effectiveRecordsById.containsKey(link.fromRecordId())
          || !effectiveRecordsById.containsKey(link.toRecordId())) continue;
      if (!blockExists(link.fromRecordId(), link.fromRevision(), link.fromBlockId())
          || !blockExists(link.toRecordId(), link.toRevision(), link.toBlockId())) continue;
      validLinks.add(link);
    }
    for (var node : snapshot.planNodes()) {
      if (node.agentId() != null) {
        fallbackScopeByAgent.put(
            node.agentId(),
            new ScopeDto(node.planVersionId(), node.nodeId(), null, node.agentId(), "main"));
      }
    }
    var toolCounts = new HashMap<String, Integer>();
    for (var tool : snapshot.tools()) {
      if (tool == null || tool.id() == null) continue;
      if (!runId.equals(tool.runId())) continue;
      toolCounts.merge(tool.id(), 1, Integer::sum);
      tools.putIfAbsent(tool.id(), tool);
      gatewayChecksByTool.computeIfAbsent(tool.id(), key -> List.of());
    }
    for (var entry : toolCounts.entrySet())
      if (entry.getValue() > 1) ambiguousToolIds.add(entry.getKey());
    for (var tool : tools.values()) {
      var checks = snapshot.gatewayChecksByToolCall().get(tool.id());
      if (checks != null) gatewayChecksByTool.put(tool.id(), List.copyOf(checks));
    }
    for (var model : snapshot.models()) {
      if (model != null && runId.equals(model.runId()) && !models.contains(model))
        models.add(model);
    }
    buildActionIds();
  }

  static boolean published(String captureState) {
    return "COMPLETE".equals(captureState) || "PARTIAL".equals(captureState);
  }

  static String recordKey(String recordId, int revision) {
    return recordId + "#" + revision;
  }

  static String blockGlobalKey(String recordId, int revision, String blockId) {
    return recordId + "#" + revision + "#" + blockId;
  }

  Optional<RecordView> record(String recordId) {
    return Optional.ofNullable(effectiveRecordsById.get(recordId));
  }

  RecordView record(String recordId, int revision) {
    var rec = effectiveRecordsById.get(recordId);
    return rec != null && rec.revision() == revision ? rec : null;
  }

  List<BlockView> blocks(String recordId, int revision) {
    return blocksByRecordKey.getOrDefault(recordKey(recordId, revision), List.of());
  }

  BlockView block(String recordId, int revision, String blockId) {
    return blocksByGlobalKey.get(blockGlobalKey(recordId, revision, blockId));
  }

  boolean blockExists(String recordId, int revision, String blockId) {
    if (blockId == null || blockId.isBlank()) return true;
    var rec = effectiveRecordsById.get(recordId);
    return rec != null
        && rec.revision() == revision
        && blocksByGlobalKey.containsKey(blockGlobalKey(recordId, revision, blockId));
  }

  ScopeDto scope(RecordView rec) {
    return new ScopeDto(
        rec.planVersionId(), rec.nodeId(), rec.attemptId(), rec.agentId(), branch(rec));
  }

  static String branch(RecordView rec) {
    return rec.branchId() == null || rec.branchId().isBlank() ? "main" : rec.branchId();
  }

  static String branch(ScopeDto scope) {
    return scope == null || scope.branchId() == null || scope.branchId().isBlank()
        ? "main"
        : scope.branchId();
  }

  ScopeDto fallbackScope(String agentId) {
    var found = agentId == null ? null : fallbackScopeByAgent.get(agentId);
    return found == null ? new ScopeDto(null, null, null, agentId, "main") : found;
  }

  boolean focusedBranch(String branchId) {
    return branchId != null && branches.contains(branchId);
  }

  /** 行动作引用：revision 与现存投影一致地取同源记录最大修订；没有证据记录时保守为 1。 */
  ActionRef toolAction(String toolId) {
    String actionId = "act_tc_" + toolId;
    return actionRefs.computeIfAbsent(
        actionId,
        key -> {
          int revision = 1;
          ScopeDto scope = null;
          for (var rec : recordsInTrustedOrder) {
            if (("TOOL_CALL".equals(rec.sourceKind())
                    || "GATEWAY_SNAPSHOT".equals(rec.sourceKind()))
                && rec.sourceId().equals(toolId)) {
              revision = Math.max(revision, rec.revision());
              if (scope == null) scope = scope(rec);
            }
          }
          if (scope == null) {
            var tool = tools.get(toolId);
            scope = fallbackScope(tool == null ? null : tool.agentId());
          }
          return new ActionRef(actionId, revision, scope);
        });
  }

  ActionRef modelAction(String modelCallId, int dispatchOrdinal) {
    String actionId = "act_mc_" + modelCallId + "_d" + dispatchOrdinal;
    return actionRefs.computeIfAbsent(
        actionId,
        key -> {
          int revision = 1;
          ScopeDto scope = null;
          for (var rec : recordsInTrustedOrder) {
            if ("MODEL_CALL".equals(rec.sourceKind())
                && rec.sourceId().equals(modelCallId)
                && rec.dispatchOrdinal() == dispatchOrdinal) {
              revision = Math.max(revision, rec.revision());
              if (scope == null) scope = scope(rec);
            }
          }
          if (scope == null) {
            String agentId = null;
            for (var model : models) if (model.id().equals(modelCallId)) agentId = model.agentId();
            scope = fallbackScope(agentId);
          }
          return new ActionRef(actionId, revision, scope);
        });
  }

  /** 模型派发输出中每个 TOOL_USE 块对应一个可导航的调用请求动作。 */
  ActionRef requestAction(String modelCallId, int dispatchOrdinal, String blockId) {
    String actionId = "act_req_" + modelCallId + "_d" + dispatchOrdinal + "_" + blockId;
    return actionRefs.computeIfAbsent(
        actionId,
        key -> {
          int revision = 1;
          ScopeDto scope = null;
          for (var rec : recordsInTrustedOrder) {
            if (!"MODEL_CALL".equals(rec.sourceKind())
                || !modelCallId.equals(rec.sourceId())
                || rec.dispatchOrdinal() != dispatchOrdinal
                || !"OUTPUT".equals(rec.direction())) continue;
            revision = Math.max(revision, rec.revision());
            if (scope == null) scope = scope(rec);
          }
          if (scope == null) {
            String agentId = null;
            for (var model : models) if (model.id().equals(modelCallId)) agentId = model.agentId();
            scope = fallbackScope(agentId);
          }
          return new ActionRef(actionId, revision, scope);
        });
  }

  /** 某个模型派发输出里真实存在的工具调用请求；用于把 S04 安全关联到请求动作，不反推工具执行。 */
  List<String> requestActionIdsFor(String modelActionId) {
    if (modelActionId == null || !modelActionId.startsWith("act_mc_")) return List.of();
    int split = modelActionId.lastIndexOf("_d");
    if (split <= "act_mc_".length()) return List.of();
    String callId = modelActionId.substring("act_mc_".length(), split);
    int ordinal;
    try {
      ordinal = Integer.parseInt(modelActionId.substring(split + 2));
    } catch (NumberFormatException invalid) {
      return List.of();
    }
    var result = new ArrayList<String>();
    for (var rec : recordsInTrustedOrder) {
      if (!"MODEL_CALL".equals(rec.sourceKind())
          || !callId.equals(rec.sourceId())
          || rec.dispatchOrdinal() != ordinal
          || !"OUTPUT".equals(rec.direction())) continue;
      for (var block : blocks(rec.recordId(), rec.revision()))
        if ("TOOL_USE".equals(block.blockKind()))
          result.add("act_req_" + callId + "_d" + ordinal + "_" + block.blockId());
    }
    return List.copyOf(result);
  }

  ActionRef outcomeAction() {
    String actionId = "act_outcome_" + runId;
    return actionRefs.computeIfAbsent(
        actionId, key -> new ActionRef(actionId, 1, new ScopeDto(null, null, null, null, "main")));
  }

  ActionRef nodeAction(PlanNodeFact node) {
    String actionId = "act_node_" + node.nodeId();
    return actionRefs.computeIfAbsent(
        actionId,
        key ->
            new ActionRef(
                actionId,
                1,
                new ScopeDto(node.planVersionId(), node.nodeId(), null, node.agentId(), "main")));
  }

  /** HANDOFF 是用户可选、可导航的独立教学对象。标识与投影共用同一枚举规则；没有接收记录时只保留 合法的接收者作用域，不把来源节点的 ID 当成接收方。 */
  static String handoffActionId(int oneBasedIndex, HandoffFact handoff) {
    return "act_ho_"
        + oneBasedIndex
        + "_"
        + (handoff.receiverAttempt() == null ? "0" : handoff.receiverAttempt());
  }

  ActionRef handoffAction(int oneBasedIndex, HandoffFact handoff) {
    String actionId = handoffActionId(oneBasedIndex, handoff);
    return actionRefs.computeIfAbsent(
        actionId,
        key -> {
          int revision = 1;
          ScopeDto scope = null;
          for (var rec : recordsInTrustedOrder) {
            if (handoff.receiverAttempt() == null
                || !handoff.receiverAttempt().equals(rec.attemptId())) continue;
            revision = Math.max(revision, rec.revision());
            if (scope == null) scope = scope(rec);
          }
          if (scope == null) scope = fallbackScope(handoff.receiverAgent());
          return new ActionRef(actionId, revision, scope);
        });
  }

  private void buildActionIds() {
    for (var tool : tools.values()) {
      if (!ambiguousToolIds.contains(tool.id())) allActionIds.add("act_tc_" + tool.id());
    }
    for (var model : models) {
      var dispatches = new java.util.TreeSet<Integer>();
      for (var rec : recordsInTrustedOrder) {
        if ("MODEL_CALL".equals(rec.sourceKind())
            && rec.sourceId().equals(model.id())
            && MODEL_DIRECTIONS.contains(rec.direction())) {
          dispatches.add(rec.dispatchOrdinal());
        }
      }
      if (dispatches.isEmpty()) dispatches.add(0);
      for (int dispatch : dispatches) {
        String id = "act_mc_" + model.id() + "_d" + dispatch;
        allActionIds.add(id);
        for (var rec : recordsInTrustedOrder) {
          if ("MODEL_CALL".equals(rec.sourceKind())
              && rec.sourceId().equals(model.id())
              && rec.dispatchOrdinal() == dispatch
              && "OUTPUT".equals(rec.direction())) {
            for (var blk : blocks(rec.recordId(), rec.revision())) {
              if ("TOOL_USE".equals(blk.blockKind())) {
                allActionIds.add("act_req_" + model.id() + "_d" + dispatch + "_" + blk.blockId());
              }
            }
          }
        }
      }
    }
    // 记录本身也是动作的权威身份来源；即使调用投影行缺失或延迟可见，仍可定位已发布证据所属的模型动作。
    for (var rec : recordsInTrustedOrder) {
      if ("MODEL_CALL".equals(rec.sourceKind())
          && MODEL_DIRECTIONS.contains(rec.direction())
          && rec.sourceId() != null) {
        allActionIds.add("act_mc_" + rec.sourceId() + "_d" + rec.dispatchOrdinal());
        if ("OUTPUT".equals(rec.direction())) {
          for (var blk : blocks(rec.recordId(), rec.revision())) {
            if ("TOOL_USE".equals(blk.blockKind())) {
              allActionIds.add(
                  "act_req_" + rec.sourceId() + "_d" + rec.dispatchOrdinal() + "_" + blk.blockId());
            }
          }
        }
      }
    }
    int index = 0;
    for (var handoff : snapshot.handoffs()) {
      index++;
      if (handoff != null) allActionIds.add(handoffActionId(index, handoff));
    }
    for (var node : snapshot.planNodes()) {
      if (node.startedAt() != null || node.finishedAt() != null)
        allActionIds.add("act_node_" + node.nodeId());
    }
    if (!snapshot.run().status().canCancel()) allActionIds.add("act_outcome_" + runId);
  }

  private static final Set<String> MODEL_DIRECTIONS = Set.of("INPUT", "OUTPUT");

  /** 一个模型调用内的派发键与输入/输出记录索引；用于 S04 的精确派发配对。 */
  Map<String, List<RecordView>> modelRecordsByDispatch(String modelCallId, int dispatch) {
    var result = new LinkedHashMap<String, List<RecordView>>();
    for (var rec : recordsInTrustedOrder) {
      if (!"MODEL_CALL".equals(rec.sourceKind())
          || !rec.sourceId().equals(modelCallId)
          || rec.dispatchOrdinal() != dispatch) continue;
      result.computeIfAbsent(rec.direction(), key -> new ArrayList<>()).add(rec);
    }
    return result;
  }

  static boolean sameScope(ScopeDto left, ScopeDto right) {
    return left != null
        && right != null
        && java.util.Objects.equals(left.planVersionId(), right.planVersionId())
        && java.util.Objects.equals(left.nodeId(), right.nodeId())
        && java.util.Objects.equals(left.attemptId(), right.attemptId())
        && java.util.Objects.equals(left.agentId(), right.agentId())
        && branch(left).equals(branch(right));
  }

  static boolean sameScope(RecordView left, RecordView right) {
    return left != null
        && right != null
        && java.util.Objects.equals(left.planVersionId(), right.planVersionId())
        && java.util.Objects.equals(left.nodeId(), right.nodeId())
        && java.util.Objects.equals(left.attemptId(), right.attemptId())
        && java.util.Objects.equals(left.agentId(), right.agentId())
        && branch(left).equals(branch(right));
  }

  boolean isEmpty() {
    return effectiveRecordsById.isEmpty()
        && snapshot.tools().isEmpty()
        && snapshot.models().isEmpty()
        && snapshot.planNodes().isEmpty();
  }

  Collection<RecordView> records() {
    return recordsInTrustedOrder;
  }
}
