package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.ReaderProjectorSupport.*;
import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionsPageDto;
import dev.workbench.delivery.reader.ReaderDtos.BlockMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.FlowEdgeDto;
import dev.workbench.delivery.reader.ReaderDtos.ModuleOccurrenceDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.RefDto;
import dev.workbench.delivery.reader.ReaderDtos.SnapshotWatermarkDto;
import dev.workbench.delivery.reader.ReaderDtos.TeachingOpportunityDto;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import org.springframework.dao.EmptyResultDataAccessException;

/** 动作分页、详情切片与教学切入点投影协作者。 */
final class ReaderActionProjector {
  private ReaderActionProjector() {}

  static ActionsPageDto projectActionsPage(
      RunReaderFacts facts,
      String principal,
      ReaderCursorCodec codec,
      String cursor,
      String branch,
      String aroundAction,
      int limit) {
    List<NormalizedAction> all = buildActions(facts);
    if (branch != null && !branch.isBlank()) {
      all =
          all.stream()
              .filter(
                  a ->
                      branch.equals(
                          a.summary().scope().branchId() == null
                              ? "main"
                              : a.summary().scope().branchId()))
              .toList();
    }
    String runId = facts.run().id().toString();
    String filterDigest = ReaderCursorCodec.filterDigest(branch == null ? "" : branch, Integer.toString(limit));
    int start = 0;
    if (cursor != null && !cursor.isBlank()) {
      var decoded =
          codec.decodeAndVerify(
              cursor, "ACTIONS", principal, runId, filterDigest, facts.evidenceVersion());
      start = (int) Math.max(0, Math.min(all.size(), decoded.position()));
    } else if (aroundAction != null && !aroundAction.isBlank()) {
      for (int i = 0; i < all.size(); i++) {
        if (aroundAction.equals(all.get(i).summary().actionId())) {
          start = Math.max(0, i - Math.max(0, limit / 2));
          break;
        }
      }
    }
    int end = Math.min(all.size(), start + limit);
    List<ActionSummaryDto> pageItems =
        all.subList(start, end).stream().map(NormalizedAction::summary).toList();
    String next =
        end < all.size()
            ? codec.encode(
                "ACTIONS", principal, runId, filterDigest, facts.evidenceVersion(), end)
            : null;
    String prev =
        start > 0
            ? codec.encode(
                "ACTIONS",
                principal,
                runId,
                filterDigest,
                facts.evidenceVersion(),
                Math.max(0, start - limit))
            : null;
    return new ActionsPageDto(
        pageItems,
        prev,
        next,
        new SnapshotWatermarkDto(
            Long.toString(facts.evidenceVersion()),
            Long.toString(facts.lastRunSeq()),
            all.size()));
  }

  static ActionDetailDto projectActionDetail(RunReaderFacts facts, String actionId) {
    return projectActionDetail(facts, actionId, null, null, 200, null, null);
  }

  static ActionDetailDto projectActionDetail(
      RunReaderFacts facts,
      String actionId,
      String section,
      String cursor,
      int limit,
      String principal,
      ReaderCursorCodec codec) {
    List<NormalizedAction> all = buildActions(facts);
    NormalizedAction matched =
        all.stream()
            .filter(a -> actionId.equals(a.summary().actionId()))
            .findFirst()
            .orElseThrow(() -> new EmptyResultDataAccessException(1));
    ActionDetailDto detail = buildActionDetail(facts, matched);
    if (section == null || section.isBlank()) {
      return detail;
    }
    int offset = 0;
    if (cursor != null && !cursor.isBlank() && codec != null) {
      var decoded =
          codec.decodeAndVerify(
              cursor,
              "ACTION_SECTION",
              principal,
              facts.run().id().toString(),
              ReaderCursorCodec.filterDigest(actionId, section, Integer.toString(limit)),
              facts.evidenceVersion());
      offset = (int) Math.max(0L, decoded.position());
    }
    return sliceSection(detail, section, offset, limit);
  }

  private static ActionDetailDto sliceSection(
      ActionDetailDto detail, String section, int offset, int limit) {
    return switch (section) {
      case "refs" ->
          new ActionDetailDto(
              detail.summary(),
              sub(detail.refs(), offset, limit),
              List.of(),
              List.of(),
              List.of(),
              detail.opportunities(),
              List.of(),
              List.of(),
              detail.gaps());
      case "modules" ->
          new ActionDetailDto(
              detail.summary(),
              List.of(),
              sub(detail.modules(), offset, limit),
              List.of(),
              List.of(),
              detail.opportunities(),
              List.of(),
              List.of(),
              detail.gaps());
      case "edges" ->
          new ActionDetailDto(
              detail.summary(),
              List.of(),
              List.of(),
              sub(detail.edges(), offset, limit),
              List.of(),
              detail.opportunities(),
              List.of(),
              List.of(),
              detail.gaps());
      case "changes" ->
          new ActionDetailDto(
              detail.summary(),
              List.of(),
              List.of(),
              List.of(),
              sub(detail.changes(), offset, limit),
              detail.opportunities(),
              List.of(),
              List.of(),
              detail.gaps());
      case "records" ->
          new ActionDetailDto(
              detail.summary(),
              List.of(),
              List.of(),
              List.of(),
              List.of(),
              detail.opportunities(),
              sub(detail.records(), offset, limit),
              List.of(),
              detail.gaps());
      case "impacts" ->
          new ActionDetailDto(
              detail.summary(),
              List.of(),
              List.of(),
              List.of(),
              List.of(),
              detail.opportunities(),
              List.of(),
              sub(detail.impacts(), offset, limit),
              detail.gaps());
      default -> throw new IllegalArgumentException("不支持的 section 参数: " + section);
    };
  }

  private static <T> List<T> sub(List<T> items, int offset, int limit) {
    if (offset >= items.size()) return List.of();
    return items.subList(offset, Math.min(items.size(), offset + limit));
  }

  static ActionDetailDto buildActionDetail(
      RunReaderFacts facts, NormalizedAction matched) {
    String actionId = matched.summary().actionId();
    var blocksByRecord = indexBlocks(facts.blocks());
    var refs = new ArrayList<RefDto>();
    var recordSummaries = new ArrayList<RecordSummaryDto>();
    var gaps = new LinkedHashSet<String>(matched.summary().gapCodes());
    var recordKeySet = new HashSet<String>();
    var inputBlockRefs = new ArrayList<String>();
    var outputBlockRefs = new ArrayList<String>();

    for (RecordView rec : matched.records()) {
      recordKeySet.add(rec.recordId() + "#" + rec.revision());
      if (rec.gapCode() != null && !rec.gapCode().isBlank()) gaps.add(rec.gapCode());
      List<BlockView> blks =
          blocksByRecord.getOrDefault(rec.recordId() + "#" + rec.revision(), List.of());
      var blkDtos = new ArrayList<BlockMetaDto>(blks.size());
      for (BlockView blk : blks) {
        blkDtos.add(toBlockMetaDto(blk));
        String refKey = refId(rec.recordId(), rec.revision(), blk.blockId());
        RefDto ref =
            new RefDto(
                refKey,
                rec.recordId(),
                rec.revision(),
                rec.direction(),
                blk.blockId(),
                blk.coverage(),
                !"TOMBSTONED".equals(rec.captureState()));
        refs.add(ref);
        if ("INPUT".equals(rec.direction())
            && ("TOOL_RESULT".equals(blk.blockKind()) || "SUMMARY_DERIVED".equals(blk.blockKind()))) {
          inputBlockRefs.add(refKey);
        }
        if ("OUTPUT".equals(rec.direction()) || "RESULT".equals(rec.direction())) {
          outputBlockRefs.add(refKey);
        }
      }
      if (blks.isEmpty()) {
        String refKey = refId(rec.recordId(), rec.revision(), null);
        refs.add(
            new RefDto(
                refKey,
                rec.recordId(),
                rec.revision(),
                rec.direction(),
                null,
                recordCoverage(rec),
                !"TOMBSTONED".equals(rec.captureState())));
      }
      recordSummaries.add(
          new RecordSummaryDto(
              rec.recordId(),
              rec.revision(),
              rec.sourceKind(),
              rec.sourceId(),
              rec.dispatchOrdinal(),
              rec.direction(),
              rec.representation(),
              rec.format(),
              rec.captureState(),
              rec.maskVersion(),
              Long.toString(rec.storedBytes()),
              rec.originalBytes() == null ? null : Long.toString(rec.originalBytes()),
              rec.gapCode(),
              blkDtos));
    }

    var edges = new ArrayList<FlowEdgeDto>();
    for (LinkView link : facts.links()) {
      String fromKey = link.fromRecordId() + "#" + link.fromRevision();
      String toKey = link.toRecordId() + "#" + link.toRevision();
      if (!recordKeySet.contains(fromKey) && !recordKeySet.contains(toKey)) continue;
      edges.add(
          new FlowEdgeDto(
              refId(link.fromRecordId(), link.fromRevision(), link.fromBlockId()),
              refId(link.toRecordId(), link.toRevision(), link.toBlockId()),
              link.kind(),
              List.of(link.basisRef()),
              "CONFIRMED",
              null,
              "EVIDENCE_LINK"));
    }

    String kind = matched.summary().kind();
    var modules = new ArrayList<ModuleOccurrenceDto>();
    if ("MODEL_CALL".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_ctx_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.context_assembly",
              "ASSISTANT",
              "CONTEXT_ASSEMBLED",
              inputBlockRefs,
              List.of(),
              outputBlockRefs,
              "v1"));
      String mcId = String.valueOf(matched.summary().args().get("modelCallId"));
      var payload = facts.modelPayloads() == null ? null : facts.modelPayloads().get(mcId);
      if (payload != null
          && payload.context() != null
          && payload.context().appliedTier() != null
          && payload.context().appliedTier() != dev.workbench.framework.context.CompactionTier.L0_OBSERVE_ONLY) {
        modules.add(
            new ModuleOccurrenceDto(
                "occ_cmp_" + actionId,
                matched.summary().scope(),
                actionId,
                "module.context_compaction",
                "SYSTEM",
                payload.context().appliedTier().name(),
                inputBlockRefs,
                List.of(),
                outputBlockRefs,
                "v1"));
      }
      if (payload != null && payload.context() != null
          && payload.context().segmentTokens().getOrDefault("MEMORY", 0) > 0) {
        modules.add(new ModuleOccurrenceDto("occ_memory_" + actionId, matched.summary().scope(),
            actionId, "module.memory", "SYSTEM", "MEMORY_SEGMENT", inputBlockRefs,
            List.of(), List.of(), "v1"));
      }
      var matchedModel =
          facts.models().stream().filter(m -> mcId.equals(m.id())).findFirst().orElse(null);
      if (matchedModel != null
          && (matchedModel.inputTokens() != null || matchedModel.outputTokens() != null)) {
        modules.add(
            new ModuleOccurrenceDto(
                "occ_bgt_" + actionId,
                matched.summary().scope(),
                actionId,
                "module.budget",
                "SYSTEM",
                "USAGE_SETTLED",
                List.of(),
                List.of(),
                outputBlockRefs,
                "v1"));
      }
    } else if ("TOOL_EXECUTION".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_gw_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.tool_gateway",
              "TOOL",
              "TOOL_EVALUATED",
              inputBlockRefs,
              List.of(),
              outputBlockRefs,
              "v1"));
    } else if ("TOOL_REQUEST".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_req_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.context_assembly",
              "ASSISTANT",
              "TOOL_REQUEST_EMITTED",
              inputBlockRefs,
              List.of(),
              outputBlockRefs,
              "v1"));
    } else if ("NODE".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_sched_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.scheduler",
              "SYSTEM",
              "NODE_CLAIMED",
              List.of(),
              List.of(),
              List.of(),
              "v1"));
      String agentId = matched.summary().scope().agentId();
      boolean hasAssembly =
          agentId != null
              && facts.assemblies().stream().anyMatch(a -> agentId.equals(a.agentId()));
      if (hasAssembly) {
        modules.add(
            new ModuleOccurrenceDto(
                "occ_asm_" + actionId,
                matched.summary().scope(),
                actionId,
                "module.agent_assembly",
                "SYSTEM",
                "TOOLS_ASSEMBLED",
                List.of(),
                List.of(),
                List.of(),
                "v1"));
      }
    } else if ("HANDOFF".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_ho_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.handoff",
              "SYSTEM",
              "HANDOFF_DELIVERED",
              List.of(),
              List.of(),
              List.of(),
              "v1"));
    } else if ("OUTCOME".equals(kind)) {
      modules.add(
          new ModuleOccurrenceDto(
              "occ_out_" + actionId,
              matched.summary().scope(),
              actionId,
              "module.scheduler",
              "SYSTEM",
              "RUN_SETTLED",
              List.of(),
              List.of(),
              List.of(),
              "v1"));
    }

    if ("TOOL_EXECUTION".equals(kind) && matched.summary().args().get("toolName") instanceof String name
        && java.util.List.of(dev.workbench.domain.ToolKind.SUBAGENT_READONLY_EXPLORE,
            dev.workbench.domain.ToolKind.MCP, dev.workbench.domain.ToolKind.SKILL_MANUAL_READ)
            .stream().anyMatch(tool -> tool.recordName().equals(name) || tool.name().equals(name))) {
      modules.add(new ModuleOccurrenceDto("occ_ext_" + actionId, matched.summary().scope(),
          actionId, "module.extension", "SYSTEM", "EXTENSION_TOOL", inputBlockRefs,
          List.of(), outputBlockRefs, "v1"));
    }
    var opportunities = selectOpportunities(facts, matched, refs);

    return new ActionDetailDto(
        matched.summary(),
        refs,
        modules,
        edges,
        List.of(),
        opportunities,
        recordSummaries,
        List.of(),
        List.copyOf(gaps));
  }

  /**
   * 严格按首课规则与实际命中证据生成单条最高优先级问题（03 §3 & 首课 §1.3 / §3）：
   * 仅对 {@code shipping-v1} 生成；{@code activities-v1} 迁移测验不附带题目提示或推荐高亮。
   */
  private static List<TeachingOpportunityDto> selectOpportunities(
      RunReaderFacts facts, NormalizedAction matched, List<RefDto> refs) {
    if (!"shipping-v1".equals(facts.lessonTemplateId())) return List.of();
    var targetRefs =
        refs.isEmpty() ? List.<String>of() : List.of(refs.getFirst().ref());
    String kind = matched.summary().kind();
    String state = matched.summary().state();
    var args = matched.summary().args();
    if ("TOOL_EXECUTION".equals(kind)) {
      if ("REJECTED".equals(state) || "FAILED".equals(state) || "CANCELLED".equals(state)) {
        return List.of(
            new TeachingOpportunityDto(
                "shipping-v1",
                "lesson.q.whyBlocked",
                10,
                targetRefs,
                "E02",
                null));
      }
      if ("WRITE".equals(args.get("effect"))) {
        if (!(args.get("writeFacts") instanceof Map<?,?> wf) || !"PASS".equals(wf.get("gate"))) return List.of();
        return List.of(
            new TeachingOpportunityDto(
                "shipping-v1",
                "lesson.q.writeVersion",
                30,
                targetRefs,
                "E01",
                null));
      }
      if (!"READ".equals(args.get("effect"))) return List.of();
      return List.of(
          new TeachingOpportunityDto(
              "shipping-v1", "lesson.q.whoReadFile", 40, targetRefs, null, null));
    }
    if ("TOOL_REQUEST".equals(kind)) {
      return List.of(
          new TeachingOpportunityDto(
              "shipping-v1", "lesson.q.requestVsExec", 20, targetRefs, null, null));
    }
    if ("MODEL_CALL".equals(kind)) {
      boolean hasToolResult = args.containsKey("consumed");
      if (hasToolResult) {
        return List.of(
            new TeachingOpportunityDto(
                "shipping-v1",
                "lesson.q.howResultEnteredNextTurn",
                50,
                targetRefs,
                null,
                null));
      }
    }
    if ("HANDOFF".equals(kind) || "NODE".equals(kind)) {
      return List.of(
          new TeachingOpportunityDto(
              "shipping-v1", "lesson.q.whoCanReadVsWrite", 60, targetRefs, "E02", null));
    }
    if ("OUTCOME".equals(kind)) {
      return List.of(
          new TeachingOpportunityDto(
              "shipping-v1", "lesson.q.whatIsProven", 70, targetRefs, null, null));
    }
    return List.of();
  }
}
