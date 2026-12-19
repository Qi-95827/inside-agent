package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.ActionSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.BlockMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Objects;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/** 阅读投影共享索引与归一化动作构造器。 */
final class ReaderProjectorSupport {
  private ReaderProjectorSupport() {}

  record NormalizedAction(
      ActionSummaryDto summary,
      String sortTime,
      int sortRank,
      List<RecordView> records) {}

  static List<NormalizedAction> buildActions(RunReaderFacts facts) {
    var result = new ArrayList<NormalizedAction>();
    var recordsBySource = new LinkedHashMap<String, List<RecordView>>();
    var modelDispatches = new java.util.HashMap<String, java.util.SortedSet<Integer>>();
    for (RecordView r : facts.records()) {
      if ("MODEL_CALL".equals(r.sourceKind())) modelDispatches.computeIfAbsent(r.sourceId(), key -> new java.util.TreeSet<>()).add(r.dispatchOrdinal());
      recordsBySource
          .computeIfAbsent(r.sourceKind() + "#" + r.sourceId() + "#" + r.dispatchOrdinal(), k -> new ArrayList<>())
          .add(r);
    }
    var blocksByRecord = indexBlocks(facts.blocks());
    var teaching = new TeachingProjection(facts, blocksByRecord);
    var nodeMap = new LinkedHashMap<String, PlanNodeFact>();
    for (PlanNodeFact n : facts.planNodes()) {
      nodeMap.put(n.nodeId(), n);
    }
    var nodeByAgent = new LinkedHashMap<String, PlanNodeFact>();
    for (PlanNodeFact n : facts.planNodes()) {
      if (n.agentId() != null) nodeByAgent.put(n.agentId(), n);
    }
    var assemblyByAgent = new LinkedHashMap<String, AssemblyFact>();
    for (AssemblyFact a : facts.assemblies()) {
      assemblyByAgent.put(a.agentId(), a);
    }

    // 1. 节点启动动作 NODE
    for (PlanNodeFact n : facts.planNodes()) {
      if (n.startedAt() == null && n.finishedAt() == null) continue;
      var args = new LinkedHashMap<String, Object>();
      args.put("nodeKey", n.key());
      args.put("label", n.label());
      args.put("phase", n.phase());
      args.put("role", n.role());
      args.put("workspaceRead", n.workspaceRead());
      args.put("workspaceWrite", n.workspaceWrite());
      args.put("dependencies", n.dependencyIds().stream().map(id -> {
        PlanNodeFact dep = nodeMap.get(id);
        return dep == null ? Map.of("nodeId", id, "status", "UNKNOWN") : Map.of("nodeId", id, "key", dep.key(), "status", dep.status());
      }).toList());
      AssemblyFact asm = n.agentId() == null ? null : assemblyByAgent.get(n.agentId());
      if (asm != null) {
        args.put("assembledTools", asm.toolNames());
        args.put("assembledSkills", asm.skillIds());
      }
      result.add(
          new NormalizedAction(
              new ActionSummaryDto(
                  "act_node_" + n.nodeId(),
                  1,
                  new ScopeDto(n.planVersionId(), n.nodeId(), null, n.agentId(), "main"),
                  "NODE",
                  "reader.action.node",
                  args,
                  n.status(),
                  List.of()),
              n.startedAt() != null ? n.startedAt() : n.finishedAt(),
              10,
              List.of()));
    }

    // 2. 跨节点交接动作 HANDOFF
    int hoIdx = 0;
    for (HandoffFact h : facts.handoffs()) {
      hoIdx++;
      var args = new LinkedHashMap<String, Object>();
      args.put("senderNode", h.senderNode());
      args.put("receiverNode", h.receiverNode());
      args.put("senderAgent", h.senderAgent());
      args.put("receiverAgent", h.receiverAgent());
      args.put("dependencyId", h.dependencyId());
      if (h.sourceRunId() != null) args.put("sourceRunId", h.sourceRunId());
      PlanNodeFact receiverPlan = h.receiverAgent() == null ? null : nodeByAgent.get(h.receiverAgent());
      AssemblyFact receiverAsm = h.receiverAgent() == null ? null : assemblyByAgent.get(h.receiverAgent());
      if (receiverAsm != null) args.put("receiverTools", receiverAsm.toolNames());
      result.add(
          new NormalizedAction(
              new ActionSummaryDto(
                  "act_ho_" + hoIdx + "_" + (h.receiverAttempt() == null ? "0" : h.receiverAttempt()),
                  1,
                  new ScopeDto(
                      receiverPlan == null ? null : receiverPlan.planVersionId(),
                      h.receiverNode(),
                      h.receiverAttempt(),
                      h.receiverAgent(),
                      "main"),
                  "HANDOFF",
                  "reader.action.handoff",
                  args,
                  "DELIVERED",
                  List.of()),
              h.acceptedAt(),
              15,
              List.of()));
    }

    var toolsByRequestRef = new LinkedHashMap<String, ToolData>();
    for (ToolData t : facts.tools()) {
      if (t.requestRef() != null && !t.requestRef().isBlank()) {
        if (toolsByRequestRef.containsKey(t.requestRef())) toolsByRequestRef.put(t.requestRef(), null);
        else toolsByRequestRef.put(t.requestRef(), t);
      }
    }

    int modelRound = 0;
    for (ModelData m : facts.models()) {
      modelRound += 1;
      // 查找该 model_call_id 下的所有 dispatchOrdinal（无新证据则默认 0 兼容历史）
      List<Integer> dispatches = List.copyOf(modelDispatches.getOrDefault(m.id(), java.util.Collections.emptySortedSet()));
      if (dispatches.isEmpty()) dispatches = List.of(0);
      PlanNodeFact fallbackNode = m.agentId() == null ? null : nodeByAgent.get(m.agentId());
      for (int disp : dispatches) {
        String key = "MODEL_CALL#" + m.id() + "#" + disp;
        List<RecordView> recs = new ArrayList<>();
        recs.addAll(recordsBySource.getOrDefault(key, List.of()));
        String firstRecordCreatedAt =
            recs.stream().map(RecordView::createdAt).min(String::compareTo).orElse(m.createdAt());
        RecordView first = recs.isEmpty() ? null : recs.getFirst();
        var scope =
            first != null
                ? new ScopeDto(
                    first.planVersionId(),
                    first.nodeId(),
                    first.attemptId(),
                    first.agentId(),
                    first.branchId() == null ? "main" : first.branchId())
                : new ScopeDto(
                    fallbackNode == null ? null : fallbackNode.planVersionId(),
                    fallbackNode == null ? null : fallbackNode.nodeId(),
                    null,
                    m.agentId(),
                    "main");
        var gaps = new LinkedHashSet<String>();
        if (recs.isEmpty()) gaps.add("LEGACY_UNCAPTURED");
        boolean hasToolResultInput = false;
        var outputToolUseBlocks = new ArrayList<BlockView>();
        for (RecordView r : recs) {
          if (r.gapCode() != null && !r.gapCode().isBlank()) gaps.add(r.gapCode());
          for (BlockView blk : blocksByRecord.getOrDefault(r.recordId() + "#" + r.revision(), List.of())) {
            if ("INPUT".equals(r.direction())
                && ("TOOL_RESULT".equals(blk.blockKind()) || "SUMMARY_DERIVED".equals(blk.blockKind()))) {
              hasToolResultInput = true;
            }
            if ("OUTPUT".equals(r.direction()) && "TOOL_USE".equals(blk.blockKind())) {
              outputToolUseBlocks.add(blk);
            }
          }
        }
        int rev = recs.stream().mapToInt(RecordView::revision).max().orElse(1);
        var args = new LinkedHashMap<String, Object>();
        args.put("modelCallId", m.id());
        args.put("modelName", m.modelName());
        if (recs.stream().filter(r -> "OUTPUT".equals(r.direction())).flatMap(r->blocksByRecord.getOrDefault(r.recordId()+"#"+r.revision(),List.of()).stream()).anyMatch(block->"TEXT".equals(block.blockKind()))) args.put("hasTextResponse",true);
        args.put("dispatchOrdinal", disp);
        args.put("modelRound", modelRound);
        teaching.model(recs, args);
        if (m.inputTokens() != null) args.put("inputTokens", m.inputTokens());
        if (m.outputTokens() != null) args.put("outputTokens", m.outputTokens());
        if (hasToolResultInput) args.put("hasToolResultInput", true);
        if (!outputToolUseBlocks.isEmpty()) args.put("requestedToolCount", outputToolUseBlocks.size());
        result.add(
            new NormalizedAction(
                new ActionSummaryDto(
                    "act_mc_" + m.id() + "_d" + disp,
                    rev,
                    scope,
                    "MODEL_CALL",
                    "reader.action.modelCall",
                    args,
                    m.status(),
                    List.copyOf(gaps)),
                firstRecordCreatedAt,
                20,
                recs));

        // 03 §3：模型响应工具请求（TOOL_REQUEST）独立成动作，不与工具实际执行混为一谈
        for (BlockView reqBlk : outputToolUseBlocks) {
          ToolData matchedTool =
              reqBlk.requestRef() == null ? null : toolsByRequestRef.get(reqBlk.requestRef());
          if (matchedTool != null && !m.id().equals(matchedTool.modelCallId())) matchedTool = null;
          var reqArgs = new LinkedHashMap<String, Object>();
          reqArgs.put("modelCallId", m.id());
          reqArgs.put("dispatchOrdinal", disp);
          reqArgs.put("blockId", reqBlk.blockId());
          if (reqBlk.requestRef() != null) reqArgs.put("requestRef", reqBlk.requestRef());
          if (reqBlk.providerToolCallId() != null)
            reqArgs.put("providerToolCallId", reqBlk.providerToolCallId());
          reqArgs.put("executed", matchedTool != null);
          if (matchedTool != null) {
            reqArgs.put("toolCallId", matchedTool.id());
            reqArgs.put("toolName", matchedTool.toolName());
            reqArgs.put("effect", TeachingProjection.effect(matchedTool.toolName()));
          }
          String reqState = matchedTool != null ? "MATCHED_EXECUTION" : "REQUESTED_ONLY";
          List<String> reqGaps = matchedTool != null ? List.of() : List.of("UNEXECUTED_TOOL_REQUEST");
          List<RecordView> reqRecords =
              recs.stream().filter(r -> "OUTPUT".equals(r.direction())).toList();
          result.add(
              new NormalizedAction(
                  new ActionSummaryDto(
                      "act_req_" + m.id() + "_d" + disp + "_" + reqBlk.blockId(),
                      rev,
                      scope,
                      "TOOL_REQUEST",
                      "reader.action.toolRequest",
                      reqArgs,
                      reqState,
                      reqGaps),
                  firstRecordCreatedAt,
                  25,
                  reqRecords.isEmpty() ? recs : reqRecords));
        }
      }
    }

    int writeCount = 0;
    int readCount = 0;
    int changes = 0, unchanged = 0, matchedReads = 0;
    var seenCalls = new java.util.HashSet<String>();
    for (ToolData t : facts.tools()) {
      if (!seenCalls.add(t.id())) continue;
      String key = "TOOL_CALL#" + t.id() + "#-1";
      String snapKey = "GATEWAY_SNAPSHOT#" + t.id() + "#-1";
      var recs = new ArrayList<RecordView>();
      recs.addAll(recordsBySource.getOrDefault(key, List.of()));
      recs.addAll(recordsBySource.getOrDefault(snapKey, List.of()));
      RecordView first = recs.isEmpty() ? null : recs.getFirst();
      PlanNodeFact fallbackNode = t.agentId() == null ? null : nodeByAgent.get(t.agentId());
      var scope =
          first != null
              ? new ScopeDto(
                  first.planVersionId(),
                  first.nodeId(),
                  first.attemptId(),
                  first.agentId(),
                  first.branchId() == null ? "main" : first.branchId())
              : new ScopeDto(
                  fallbackNode == null ? null : fallbackNode.planVersionId(),
                  fallbackNode == null ? null : fallbackNode.nodeId(),
                  null,
                  t.agentId(),
                  "main");
      var gaps = new LinkedHashSet<String>();
      if (recs.isEmpty()) gaps.add("LEGACY_UNCAPTURED");
      for (RecordView r : recs) {
        if (r.gapCode() != null && !r.gapCode().isBlank()) gaps.add(r.gapCode());
      }
      int rev = recs.stream().mapToInt(RecordView::revision).max().orElse(1);
      boolean isWriteTool = isWriteToolName(t.toolName());
      if (isWriteTool && "COMPLETED".equals(t.status())) writeCount++;
      if ("READ".equals(TeachingProjection.effect(t.toolName())) && "COMPLETED".equals(t.status())) readCount++;
      var args = new LinkedHashMap<String, Object>();
      args.put("toolCallId", t.id());
      args.put("toolName", t.toolName());
      args.put("effect", TeachingProjection.effect(t.toolName()));
      teaching.tool(t, args);
      if (args.get("writeFacts") instanceof Map<?,?> wf) {
        if ("CHANGED".equals(wf.get("change"))) changes++;
        if ("SAME".equals(wf.get("change"))) unchanged++;
        if ("MATCH".equals(wf.get("readback"))) matchedReads++;
      }
      if (t.modelCallId() != null) args.put("modelCallId", t.modelCallId());
      if (t.requestRef() != null) args.put("requestRef", t.requestRef());
      if (t.providerToolCallId() != null) args.put("providerToolCallId", t.providerToolCallId());
      if (t.resourceVersion() != null) args.put("resourceVersion", t.resourceVersion());
      if (t.errorMessage() != null) args.put("errorMessage", t.errorMessage());
      if (t.durationMs() != null) args.put("durationMs", t.durationMs());
      result.add(
          new NormalizedAction(
              new ActionSummaryDto(
                  "act_tc_" + t.id(),
                  rev,
                  scope,
                  "TOOL_EXECUTION",
                  "reader.action.toolExecution",
                  args,
                  t.status(),
                  List.copyOf(gaps)),
              t.createdAt(),
              30,
              recs));
    }

    // 终态结束/结果动作 OUTCOME：严格区分模型自述、写入回执与行为验证
    if (!facts.run().status().canCancel()) {
      var outArgs = new LinkedHashMap<String, Object>();
      outArgs.put("runStatus", facts.run().status().name());
      outArgs.put("writtenCount", writeCount);
      outArgs.put("completedReadCount", readCount);
      outArgs.put("changedWrites", changes);
      outArgs.put("unchangedWrites", unchanged);
      outArgs.put("readbackMatches", matchedReads);
      // 不以缺少测试记录推断未执行，更不反推阻断原因。
      outArgs.put("verificationState", "UNKNOWN");
      var cause = java.util.Arrays.stream(dev.workbench.domain.StopCause.values())
          .filter(c -> c.name().equals(facts.stopCause()) && c.status() == facts.run().status())
          .findFirst();
      cause.ifPresent(c -> outArgs.put("stopCause", c.name()));
      outArgs.put("reasonState", cause.isPresent() ? "RECORDED" : "UNKNOWN");
      outArgs.put("hasModelOutput", result.stream().anyMatch(a ->
          "MODEL_CALL".equals(a.summary().kind()) && Boolean.TRUE.equals(a.summary().args().get("hasTextResponse"))));
      String lastTime =
          result.stream()
              .map(NormalizedAction::sortTime)
              .filter(java.util.Objects::nonNull)
              .max(String::compareTo)
              .orElse("");
      result.add(
          new NormalizedAction(
              new ActionSummaryDto(
                  "act_outcome_" + facts.run().id(),
                  1,
                  new ScopeDto(null, null, null, null, "main"),
                  "OUTCOME",
                  "reader.action.outcome",
                  outArgs,
                  facts.run().status().name(),
                  writeCount > 0 ? List.of("BEHAVIOR_EVIDENCE_UNKNOWN") : List.of()),
              lastTime,
              90,
              List.of()));
    }

    result.sort(
        Comparator.comparing(NormalizedAction::sortTime, Comparator.nullsLast(String::compareTo))
            .thenComparingInt(NormalizedAction::sortRank)
            .thenComparing(a -> a.summary().actionId()));
    return result;
  }

  static Map<String, List<BlockView>> indexBlocks(List<BlockView> all) {
    var map = new HashMap<String, List<BlockView>>();
    for (BlockView b : all) {
      map.computeIfAbsent(b.recordId() + "#" + b.revision(), k -> new ArrayList<>()).add(b);
    }
    map.values().forEach(items->items.sort(Comparator.comparingInt(BlockView::messageIndex).thenComparingInt(BlockView::blockIndex)));
    return map;
  }

  static BlockMetaDto toBlockMetaDto(BlockView blk) {
    return new BlockMetaDto(
        blk.blockId(),
        blk.messageIndex(),
        blk.blockIndex(),
        blk.role(),
        blk.blockKind(),
        blk.requestRef(),
        blk.providerToolCallId(),
        blk.sourceToolCallId(),
        blk.digest(),
        blk.startByte() == null ? null : Long.toString(blk.startByte()),
        blk.endByte() == null ? null : Long.toString(blk.endByte()),
        blk.coverage());
  }

  static String nodeKey(String recordId, int revision, String blockId) {
    return recordId + "#" + revision + "#" + (blockId == null ? "" : blockId);
  }

  static String refId(String recordId, int revision, String blockId) {
    return blockId == null || blockId.isBlank()
        ? recordId + "@" + revision
        : recordId + "@" + revision + "#" + blockId;
  }

  static String recordCoverage(RecordView rec) {
    if ("COMPLETE".equals(rec.captureState())) return "COMPLETE";
    if ("PARTIAL".equals(rec.captureState())) return "PARTIAL";
    return "UNKNOWN";
  }

  static boolean isWriteToolName(String toolName) {
    return "WRITE".equals(TeachingProjection.effect(toolName));
  }
}
