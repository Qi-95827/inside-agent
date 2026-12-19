package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionsPageDto;
import dev.workbench.delivery.reader.ReaderDtos.BlockMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.BlocksPageDto;
import dev.workbench.delivery.reader.ReaderDtos.ChangeItemDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareEligibilityDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.FieldAnchorDto;
import dev.workbench.delivery.reader.ReaderDtos.FlowEdgeDto;
import dev.workbench.delivery.reader.ReaderDtos.ModuleOccurrenceDto;
import dev.workbench.delivery.reader.ReaderDtos.ReaderOverviewDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.RefDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationAnchorInputDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationEdgeItemDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationNodeEndpointDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.delivery.reader.ReaderDtos.SearchResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.SnapshotWatermarkDto;
import dev.workbench.delivery.reader.ReaderDtos.TeachingOpportunityDto;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Objects;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.dao.EmptyResultDataAccessException;

/**
 * 纯无状态阅读投影器（不直接访问任何数据库或 Repository，仅基于 {@link RunReaderFacts} 做确定性投影与反查）。
 */
final class ReaderProjector {
  private ReaderProjector() {}

  private record NormalizedAction(
      ActionSummaryDto summary,
      String sortTime,
      int sortRank,
      List<RecordView> records) {}

  static MechanismCatalog.RunMechanismIndex projectMechanisms(
      RunReaderFacts facts, String locale) {
    List<NormalizedAction> all = buildActions(facts);
    var details = new ArrayList<ActionDetailDto>(all.size());
    for (NormalizedAction action : all) {
      details.add(buildActionDetail(facts, action));
    }
    return MechanismCatalog.projectForRun(facts, details, locale);
  }

  static ReaderOverviewDto projectOverview(
      RunReaderFacts facts,
      String principal,
      ReaderCursorCodec codec,
      String aroundAction,
      int limit) {
    return projectOverview(facts, principal, codec, null, aroundAction, limit);
  }

  static ReaderOverviewDto projectOverview(
      RunReaderFacts facts,
      String principal,
      ReaderCursorCodec codec,
      ReaderDecisionTokenService tokenService,
      String aroundAction,
      int limit) {
    return projectOverview(
        facts, principal, codec, tokenService, aroundAction, limit, false);
  }

  static ReaderOverviewDto projectOverview(
      RunReaderFacts facts,
      String principal,
      ReaderCursorCodec codec,
      ReaderDecisionTokenService tokenService,
      String aroundAction,
      int limit,
      boolean teachingEnabled) {
    ActionsPageDto page =
        projectActionsPage(facts, principal, codec, null, null, aroundAction, limit);
    var workspaceScope = new LinkedHashMap<String, Object>();
    workspaceScope.put("workspaceId", facts.task().workspaceId());
    workspaceScope.put("fileScopes", facts.task().fileScopes());
    workspaceScope.put("writeEnabled", facts.task().writeEnabled());

    var capabilities = new LinkedHashMap<String, Object>();
    capabilities.put("hasStructuredEvidence", !facts.records().isEmpty());
    capabilities.put("contentChunked", true);
    capabilities.put("relationsSupported", true);
    capabilities.put("searchSupported", true);
    capabilities.put("compareSupported", true);
    capabilities.put("commandsSupported", true);
    capabilities.put("experimentsSupported", true);
    if (teachingEnabled) capabilities.put("teachingContrastV1", true);
    if (facts.lessonTemplateId() != null) {
      capabilities.put("lessonTemplateId", facts.lessonTemplateId());
      capabilities.put("lessonLaunchId", facts.lessonLaunchId());
    }
    if (facts.planNodes() != null && !facts.planNodes().isEmpty()) {
      capabilities.put(
          "planStages",
          facts.planNodes().stream()
              .map(
                  n -> {
                    var stage = new LinkedHashMap<String, Object>();
                    stage.put("nodeId", n.nodeId());
                    stage.put("sequence", n.sequence());
                    stage.put("key", n.key());
                    stage.put("label", n.label());
                    stage.put("phase", n.phase());
                    stage.put("role", n.role());
                    stage.put("status", n.status());
                    stage.put("workspaceRead", n.workspaceRead());
                    stage.put("workspaceWrite", n.workspaceWrite());
                    return java.util.Collections.unmodifiableMap(stage);
                  })
              .toList());
    }

    var branches = new LinkedHashSet<String>();
    branches.add("main");
    for (var item : page.items()) {
      if (item.scope() != null && item.scope().branchId() != null && !item.scope().branchId().isBlank()) {
        branches.add(item.scope().branchId());
      }
    }

    var pending = new ArrayList<Map<String, Object>>();
    String runId = facts.run().id().toString();
    String policyDigest =
        ReaderDecisionTokenService.sha256Hex(
            String.valueOf(facts.task().workspaceId())
                + ":"
                + String.valueOf(facts.task().writeEnabled())
                + ":"
                + String.valueOf(facts.task().fileScopes()));

    if (facts.pendingApprovals() != null) {
      for (var pa : facts.pendingApprovals()) {
        var entry = new LinkedHashMap<String, Object>();
        entry.put("kind", "TOOL_APPROVAL");
        entry.put("id", pa.id());
        entry.put("branchId", "main");
        entry.put("attempt", 1);
        entry.put("expectedRevision", 1);
        entry.put("toolName", pa.toolName());
        entry.put("riskLevel", pa.riskLevel());
        entry.put("riskReason", pa.riskReason());
        entry.put("argsSummary", summarizeArgs(pa.originalArgsJson()));
        entry.put("expiresAt", pa.expiresAt());
        entry.put("allowedDecisions", List.of("APPROVE", "EDIT_AND_APPROVE", "REJECT"));
        entry.put("scope", new ScopeDto(null, pa.nodeId(), null, pa.agentId(), "main"));
        if (tokenService != null) {
          java.time.Instant exp = safeParseInstant(pa.expiresAt());
          String argsDigest = ReaderDecisionTokenService.sha256Hex(pa.originalArgsJson());
          entry.put(
              "decisionToken",
              tokenService.sign(
                  principal, runId, "TOOL_APPROVAL", pa.id(), 1, argsDigest, policyDigest, exp));
        }
        pending.add(java.util.Collections.unmodifiableMap(entry));
      }
    }

    String activePlanVersionId =
        facts.planNodes() == null
            ? null
            : facts.planNodes().stream()
                .map(PlanNodeFact::planVersionId)
                .filter(Objects::nonNull)
                .findFirst()
                .orElse(null);
    if ("WAITING_PLAN_APPROVAL".equals(facts.run().status().name())
        && activePlanVersionId != null) {
      String planVersionId = activePlanVersionId;
      var entry = new LinkedHashMap<String, Object>();
      entry.put("kind", "PLAN_CONFIRMATION");
      entry.put("id", planVersionId);
      entry.put("branchId", "main");
      entry.put("attempt", 1);
      entry.put("expectedRevision", 1);
      entry.put("expiresAt", java.time.Instant.now().plusSeconds(3600).toString());
      entry.put("allowedDecisions", List.of("APPROVE", "REJECT"));
      entry.put("argsSummary", "待确认执行计划 v" + planVersionId.substring(0, Math.min(8, planVersionId.length())));
      entry.put("scope", new ScopeDto(planVersionId, null, null, null, "main"));
      if (tokenService != null) {
        entry.put(
            "decisionToken",
            tokenService.sign(
                principal,
                runId,
                "PLAN_CONFIRMATION",
                planVersionId,
                1,
                ReaderDecisionTokenService.sha256Hex(planVersionId),
                policyDigest,
                java.time.Instant.now().plusSeconds(3600)));
      }
      pending.add(java.util.Collections.unmodifiableMap(entry));
    }

    return new ReaderOverviewDto(
        runId,
        facts.task().goal(),
        facts.run().status().name(),
        workspaceScope,
        Long.toString(facts.lastRunSeq()),
        Long.toString(facts.evidenceVersion()),
        List.copyOf(branches),
        List.copyOf(pending),
        page,
        capabilities);
  }

  private static String summarizeArgs(String rawJson) {
    if (rawJson == null || rawJson.isBlank()) return "{}";
    String compact = rawJson.replaceAll("\\s+", " ").trim();
    return compact.length() > 160 ? compact.substring(0, 157) + "..." : compact;
  }

  private static java.time.Instant safeParseInstant(String raw) {
    try {
      return java.time.Instant.parse(raw);
    } catch (Exception e) {
      return java.time.Instant.now().plusSeconds(300);
    }
  }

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

  private static ActionDetailDto buildActionDetail(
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

  static RecordMetaDto projectRecordMeta(
      String runId,
      RecordView rec,
      List<BlockView> blocks,
      String filterBlockId,
      String principal,
      ReaderCursorCodec codec,
      long evidenceVersion,
      int cursorOffset,
      int pageLimit) {
    List<BlockView> filtered =
        filterBlockId == null || filterBlockId.isBlank()
            ? blocks
            : blocks.stream().filter(b -> filterBlockId.equals(b.blockId())).toList();
    int start = Math.max(0, Math.min(filtered.size(), cursorOffset));
    int end = Math.min(filtered.size(), start + pageLimit);
    List<BlockMetaDto> pageItems =
        filtered.subList(start, end).stream().map(ReaderProjector::toBlockMetaDto).toList();
    String nextBlockCursor =
        end < filtered.size()
            ? codec.encode(
                "RECORD_BLOCKS",
                principal,
                runId,
                ReaderCursorCodec.filterDigest(rec.recordId(), Integer.toString(rec.revision())),
                evidenceVersion,
                end)
            : null;
    // 未发布（WRITING）仅可见采集中状态，严禁下发正文游标
    String contentCursor =
        !"WRITING".equals(rec.captureState())
                && !"TOMBSTONED".equals(rec.captureState())
                && rec.storedBytes() > 0L
            ? codec.encode(
                "RECORD_CONTENT",
                principal,
                runId,
                ReaderCursorCodec.filterDigest(rec.recordId(), Integer.toString(rec.revision())),
                evidenceVersion,
                0L)
            : null;
    var gaps = new ArrayList<String>();
    if (rec.gapCode() != null && !rec.gapCode().isBlank()) gaps.add(rec.gapCode());
    return new RecordMetaDto(
        rec.recordId(),
        rec.revision(),
        rec.representation(),
        rec.format(),
        rec.captureState(),
        rec.maskVersion(),
        Long.toString(rec.storedBytes()),
        rec.originalBytes() == null ? null : Long.toString(rec.originalBytes()),
        new BlocksPageDto(pageItems, nextBlockCursor, filtered.size()),
        contentCursor,
        gaps);
  }

  /**
   * 服务端严格核验并追踪因果/派生链（03 §2 & 06 §1 第 4 步）：
   * 绝不信任客户端传来的语义或字段值；按 {@code anchor(recordId, revision, blockId?)} 沿 {@code evidence_links}
   * 双向或单向展开确定因果路径。缺失结构边时不按时间接近回退。
   */
  static RelationsResponseDto projectRelations(RunReaderFacts facts, RelationsRequestDto request) {
    if (request == null || request.anchor() == null || request.anchor().recordId() == null) {
      throw new IllegalArgumentException("anchor.recordId 不能为空。");
    }
    RelationAnchorInputDto anchor = request.anchor();
    int anchorRev = anchor.revision() == null ? 1 : anchor.revision();
    if (anchorRev <= 0) throw new IllegalArgumentException("anchor.revision 必须为正整数。");

    String dir =
        request.direction() == null || request.direction().isBlank()
            ? "BOTH"
            : request.direction().strip().toUpperCase(java.util.Locale.ROOT);
    if (!List.of("UPSTREAM", "DOWNSTREAM", "BOTH").contains(dir)) {
      throw new IllegalArgumentException("不支持的关系查询方向: " + request.direction());
    }
    String kindFilter =
        request.kind() == null || request.kind().isBlank()
            ? null
            : request.kind().strip().toUpperCase(java.util.Locale.ROOT);

    var recordMap = new HashMap<String, RecordView>();
    for (RecordView r : facts.records()) {
      recordMap.put(r.recordId() + "#" + r.revision(), r);
    }
    RecordView anchorRec = recordMap.get(anchor.recordId() + "#" + anchorRev);
    if (anchorRec == null) {
      // 跨运行或不存在记录统一 404，防止越权探测
      throw new EmptyResultDataAccessException(1);
    }
    var blocksByRecord = indexBlocks(facts.blocks());
    var blockMap = new HashMap<String, BlockView>();
    for (BlockView b : facts.blocks()) {
      blockMap.put(b.recordId() + "#" + b.revision() + "#" + b.blockId(), b);
    }

    String resolvedBlockId = anchor.blockId();
    if (resolvedBlockId != null && !resolvedBlockId.isBlank()) {
      if (!blockMap.containsKey(anchor.recordId() + "#" + anchorRev + "#" + resolvedBlockId)) {
        throw new EmptyResultDataAccessException(1);
      }
    } else {
      List<BlockView> blks =
          blocksByRecord.getOrDefault(anchor.recordId() + "#" + anchorRev, List.of());
      if (blks.size() == 1) resolvedBlockId = blks.getFirst().blockId();
    }

    RelationNodeEndpointDto resolvedAnchor =
        endpointFor(anchorRec, resolvedBlockId, blockMap);

    var outEdgesByNode = new HashMap<String, List<LinkView>>();
    var inEdgesByNode = new HashMap<String, List<LinkView>>();
    var outEdgesByRecord = new HashMap<String, List<LinkView>>();
    var inEdgesByRecord = new HashMap<String, List<LinkView>>();
    for (LinkView l : facts.links()) {
      outEdgesByNode
          .computeIfAbsent(nodeKey(l.fromRecordId(), l.fromRevision(), l.fromBlockId()), k -> new ArrayList<>())
          .add(l);
      inEdgesByNode
          .computeIfAbsent(nodeKey(l.toRecordId(), l.toRevision(), l.toBlockId()), k -> new ArrayList<>())
          .add(l);
      outEdgesByRecord
          .computeIfAbsent(l.fromRecordId() + "#" + l.fromRevision(), k -> new ArrayList<>())
          .add(l);
      inEdgesByRecord
          .computeIfAbsent(l.toRecordId() + "#" + l.toRevision(), k -> new ArrayList<>())
          .add(l);
    }

    var confirmed = new ArrayList<RelationEdgeItemDto>();
    var seenLinks = new HashSet<String>();

    if ("UPSTREAM".equals(dir) || "BOTH".equals(dir)) {
      traverse(
          nodeKey(anchor.recordId(), anchorRev, resolvedBlockId),
          true,
          kindFilter,
          recordMap,
          blockMap,
          inEdgesByNode,
          inEdgesByRecord,
          outEdgesByNode,
          outEdgesByRecord,
          seenLinks,
          confirmed);
    }
    if ("DOWNSTREAM".equals(dir) || "BOTH".equals(dir)) {
      traverse(
          nodeKey(anchor.recordId(), anchorRev, resolvedBlockId),
          false,
          kindFilter,
          recordMap,
          blockMap,
          inEdgesByNode,
          inEdgesByRecord,
          outEdgesByNode,
          outEdgesByRecord,
          seenLinks,
          confirmed);
    }

    var gaps = new LinkedHashSet<String>();
    if (anchorRec.gapCode() != null && !anchorRec.gapCode().isBlank()) {
      gaps.add(anchorRec.gapCode());
    }
    if ("PARTIAL".equals(anchorRec.captureState())) gaps.add("PARTIAL_CAPTURE");
    if (confirmed.isEmpty() && gaps.isEmpty()) {
      gaps.add("MISSING_STRUCTURAL_LINK");
    }

    return new RelationsResponseDto(
        resolvedAnchor, confirmed, List.of(), List.copyOf(gaps), null);
  }

  private static void traverse(
      String startKey,
      boolean upstream,
      String kindFilter,
      Map<String, RecordView> recordMap,
      Map<String, BlockView> blockMap,
      Map<String, List<LinkView>> inByNode,
      Map<String, List<LinkView>> inByRec,
      Map<String, List<LinkView>> outByNode,
      Map<String, List<LinkView>> outByRec,
      Set<String> seenLinks,
      List<RelationEdgeItemDto> sink) {
    record QueueNode(String key, int hop) {}
    var queue = new ArrayDeque<QueueNode>();
    var visitedNodes = new HashSet<String>();
    queue.add(new QueueNode(startKey, 1));
    visitedNodes.add(startKey);

    while (!queue.isEmpty()) {
      var cur = queue.poll();
      if (cur.hop() > 16) break;
      String[] parts = cur.key().split("#", 3);
      String recKey = parts[0] + "#" + parts[1];
      List<LinkView> candidates =
          upstream
              ? (parts.length == 3 && !parts[2].isBlank()
                  ? inByNode.getOrDefault(cur.key(), List.of())
                  : inByRec.getOrDefault(recKey, List.of()))
              : (parts.length == 3 && !parts[2].isBlank()
                  ? outByNode.getOrDefault(cur.key(), List.of())
                  : outByRec.getOrDefault(recKey, List.of()));
      // 若块级无直接入/出边，补充同记录级边的兜底（不跨越记录边界外，仍是确定性外键边）
      if (candidates.isEmpty() && parts.length == 3 && !parts[2].isBlank()) {
        candidates =
            upstream
                ? inByRec.getOrDefault(recKey, List.of())
                : outByRec.getOrDefault(recKey, List.of());
      }
      for (LinkView l : candidates) {
        if (kindFilter != null && !kindFilter.equals(l.kind())) continue;
        if (seenLinks.add(l.linkId())) {
          RecordView fromRec = recordMap.get(l.fromRecordId() + "#" + l.fromRevision());
          RecordView toRec = recordMap.get(l.toRecordId() + "#" + l.toRevision());
          if (fromRec != null && toRec != null) {
            sink.add(
                new RelationEdgeItemDto(
                    cur.hop(),
                    l.linkId(),
                    l.kind(),
                    l.basisRef(),
                    l.ruleVersion(),
                    endpointFor(fromRec, l.fromBlockId(), blockMap),
                    endpointFor(toRec, l.toBlockId(), blockMap)));
          }
        }
        String nextKey =
            upstream
                ? nodeKey(l.fromRecordId(), l.fromRevision(), l.fromBlockId())
                : nodeKey(l.toRecordId(), l.toRevision(), l.toBlockId());
        if (visitedNodes.add(nextKey)) {
          queue.add(new QueueNode(nextKey, cur.hop() + 1));
        }
      }
    }
  }

  private static RelationNodeEndpointDto endpointFor(
      RecordView rec, String blockId, Map<String, BlockView> blockMap) {
    BlockView blk =
        blockId == null ? null : blockMap.get(rec.recordId() + "#" + rec.revision() + "#" + blockId);
    return new RelationNodeEndpointDto(
        rec.recordId(),
        rec.revision(),
        blockId,
        rec.sourceKind(),
        rec.sourceId(),
        rec.dispatchOrdinal(),
        rec.direction(),
        blk == null ? null : blk.blockKind(),
        blk == null ? null : blk.requestRef(),
        blk == null ? null : blk.providerToolCallId(),
        blk == null ? null : blk.sourceToolCallId(),
        rec.captureState(),
        blk != null ? blk.coverage() : recordCoverage(rec),
        !"TOMBSTONED".equals(rec.captureState()));
  }

  private static List<NormalizedAction> buildActions(RunReaderFacts facts) {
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

  private static Map<String, List<BlockView>> indexBlocks(List<BlockView> all) {
    var map = new HashMap<String, List<BlockView>>();
    for (BlockView b : all) {
      map.computeIfAbsent(b.recordId() + "#" + b.revision(), k -> new ArrayList<>()).add(b);
    }
    map.values().forEach(items->items.sort(Comparator.comparingInt(BlockView::messageIndex).thenComparingInt(BlockView::blockIndex)));
    return map;
  }

  private static BlockMetaDto toBlockMetaDto(BlockView blk) {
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

  private static String nodeKey(String recordId, int revision, String blockId) {
    return recordId + "#" + revision + "#" + (blockId == null ? "" : blockId);
  }

  private static String refId(String recordId, int revision, String blockId) {
    return blockId == null || blockId.isBlank()
        ? recordId + "@" + revision
        : recordId + "@" + revision + "#" + blockId;
  }

  private static String recordCoverage(RecordView rec) {
    if ("COMPLETE".equals(rec.captureState())) return "COMPLETE";
    if ("PARTIAL".equals(rec.captureState())) return "PARTIAL";
    return "UNKNOWN";
  }

  static boolean isWriteToolName(String toolName) {
    return "WRITE".equals(TeachingProjection.effect(toolName));
  }

  static SearchResponseDto projectSearchResponse(
      String runId,
      String recordId,
      int revision,
      String literal,
      int limit,
      long evidenceVersion,
      String principal,
      ReaderCursorCodec codec,
      ReaderProjectionStore.SearchResult result) {
    var hits = new ArrayList<FieldAnchorDto>(result.hits().size());
    for (var h : result.hits()) {
      String ref = refId(recordId, revision, h.blockId());
      hits.add(
          new FieldAnchorDto(
              ref,
              recordId,
              revision,
              "STORED",
              h.blockId(),
              h.coverage(),
              !"UNKNOWN".equals(h.coverage()),
              h.path(),
              List.of(),
              Long.toString(h.startByte()),
              Long.toString(h.endByte()),
              null));
    }
    String next =
        result.nextOffset() == null
            ? null
            : codec.encode(
                "SEARCH",
                principal,
                runId,
                ReaderCursorCodec.filterDigest(
                    recordId, Integer.toString(revision), literal, Integer.toString(limit)),
                evidenceVersion,
                result.nextOffset());
    return new SearchResponseDto(
        hits, result.scannedRanges(), next, result.scanComplete(), result.coverage());
  }

  /**
   * 03 §4 相邻有效输入对比与公共前缀折叠：
   * 严格校验同会话/同分支/同尝试/有序且左早右晚，绝不默认左侧为最新轮次；
   * 公共前缀在遇到首个差异或非 COMPLETE（PARTIAL/UNKNOWN）空洞时立即停止累计。
   */
  static CompareResponseDto projectCompare(
      RunReaderFacts facts,
      CompareRequestDto request,
      String principal,
      ReaderCursorCodec codec,
      int limit) {
    if (request == null || request.left() == null || request.right() == null) {
      throw new IllegalArgumentException("left 与 right 参数不能为空。");
    }
    String leftActionId = request.left().actionId();
    String rightActionId = request.right().actionId();
    if (leftActionId == null || rightActionId == null) {
      throw new IllegalArgumentException("left.actionId 与 right.actionId 不能为空。");
    }
    List<NormalizedAction> all = buildActions(facts);
    int leftIdx = -1;
    int rightIdx = -1;
    for (int i = 0; i < all.size(); i++) {
      String id = all.get(i).summary().actionId();
      if (leftActionId.equals(id)) leftIdx = i;
      if (rightActionId.equals(id)) rightIdx = i;
    }
    if (leftIdx < 0 || rightIdx < 0) {
      throw new EmptyResultDataAccessException(1);
    }
    NormalizedAction leftAct = all.get(leftIdx);
    NormalizedAction rightAct = all.get(rightIdx);

    if (!"MODEL_CALL".equals(leftAct.summary().kind())
        || !"MODEL_CALL".equals(rightAct.summary().kind())) {
      return new CompareResponseDto(
          new CompareEligibilityDto(false, "INELIGIBLE_KIND", leftActionId, rightActionId),
          null,
          List.of(),
          "UNKNOWN",
          null);
    }
    String leftBranch = Objects.requireNonNullElse(leftAct.summary().scope().branchId(), "main");
    String rightBranch = Objects.requireNonNullElse(rightAct.summary().scope().branchId(), "main");
    if (!leftBranch.equals(rightBranch)
        || !Objects.equals(leftAct.summary().scope().agentId(),rightAct.summary().scope().agentId())
        || !Objects.equals(leftAct.summary().scope().nodeId(),rightAct.summary().scope().nodeId())
        || !Objects.equals(leftAct.summary().scope().attemptId(),rightAct.summary().scope().attemptId())) {
      return new CompareResponseDto(
          new CompareEligibilityDto(false, "INELIGIBLE_BRANCH", leftActionId, rightActionId),
          null,
          List.of(),
          "UNKNOWN",
          null);
    }
    if (leftIdx >= rightIdx) {
      return new CompareResponseDto(
          new CompareEligibilityDto(false, "INELIGIBLE_ORDER", leftActionId, rightActionId),
          null,
          List.of(),
          "UNKNOWN",
          null);
    }

    RecordView leftRec = selectInputRecord(leftAct, request.left().recordId(), request.left().recordRevision());
    RecordView rightRec = selectInputRecord(rightAct, request.right().recordId(), request.right().recordRevision());
    if (leftRec == null || rightRec == null) {
      return new CompareResponseDto(
          new CompareEligibilityDto(false, "MISSING_INPUT_RECORD", leftActionId, rightActionId),
          null,
          List.of(),
          "UNKNOWN",
          null);
    }

    var blocksByRecord = indexBlocks(facts.blocks());
    List<BlockView> leftBlocks =
        blocksByRecord.getOrDefault(leftRec.recordId() + "#" + leftRec.revision(), List.of());
    List<BlockView> rightBlocks =
        blocksByRecord.getOrDefault(rightRec.recordId() + "#" + rightRec.revision(), List.of());

    boolean leftIntact = "COMPLETE".equals(leftRec.captureState());
    boolean rightIntact = "COMPLETE".equals(rightRec.captureState());
    String overallCov = (leftIntact && rightIntact) ? "COMPLETE" : "PARTIAL";

    int maxLen = Math.max(leftBlocks.size(), rightBlocks.size());

    int prefixCount = 0;
    boolean prefixOpen = leftIntact && rightIntact
        && Objects.equals(leftRec.maskVersion(), rightRec.maskVersion());
    List<ChangeItemDto> allChanges = new ArrayList<>();

    for (int i = 0; i < maxLen; i++) {
      BlockView lb = i < leftBlocks.size() ? leftBlocks.get(i) : null;
      BlockView rb = i < rightBlocks.size() ? rightBlocks.get(i) : null;
      FieldAnchorDto la = lb == null ? null : toFieldAnchor(leftRec, lb);
      FieldAnchorDto ra = rb == null ? null : toFieldAnchor(rightRec, rb);

      if (lb != null && rb != null) {
        boolean sameKindRole =
            Objects.equals(lb.role(), rb.role())
                && Objects.equals(lb.blockKind(), rb.blockKind())
                && Objects.equals(lb.messageIndex(), rb.messageIndex());
        boolean bothComplete = "COMPLETE".equals(lb.coverage()) && "COMPLETE".equals(rb.coverage());
        boolean sameDigest = lb.digest()!=null && !lb.digest().isBlank() && Objects.equals(lb.digest(), rb.digest());

        if (!bothComplete || !Objects.equals(leftRec.maskVersion(),rightRec.maskVersion()) || lb.digest()==null || rb.digest()==null) {
          prefixOpen = false;
          allChanges.add(
              new ChangeItemDto(
                  la,
                  ra,
                  "UNKNOWN",
                  List.of(la.ref(), ra.ref()),
                  rightAct.summary().scope(),
                  "PARTIAL",
                  true));
        } else if (sameKindRole && sameDigest && Objects.equals(leftRec.maskVersion(), rightRec.maskVersion())) {
          if (prefixOpen) prefixCount++;
          allChanges.add(
              new ChangeItemDto(
                  la,
                  ra,
                  "SAME",
                  List.of(la.ref(), ra.ref()),
                  rightAct.summary().scope(),
                  "COMPLETE",
                  false));
        } else if (sameKindRole) {
          prefixOpen = false;
          allChanges.add(
              new ChangeItemDto(
                  la,
                  ra,
                  "MODIFIED",
                  List.of(la.ref(), ra.ref()),
                  rightAct.summary().scope(),
                  "COMPLETE",
                  true));
        } else {
          prefixOpen = false;
          allChanges.add(
              new ChangeItemDto(
                  la,
                  ra,
                  "UNALIGNED",
                  List.of(la.ref(), ra.ref()),
                  rightAct.summary().scope(),
                  "COMPLETE",
                  true));
        }
      } else if (rb != null) {
        String kind = !leftIntact || !rightIntact || !"COMPLETE".equals(rb.coverage()) ? "UNKNOWN" : prefixOpen ? "ADDED" : "UNALIGNED";
        allChanges.add(
            new ChangeItemDto(
                null,
                ra,
                kind,
                List.of(ra.ref()),
                rightAct.summary().scope(),
                rb.coverage(),
                true));
      } else {
        prefixOpen = false;
        allChanges.add(
            new ChangeItemDto(
                la,
                null,
                !rightIntact || !leftIntact ? "UNKNOWN" : "UNALIGNED",
                List.of(la.ref()),
                leftAct.summary().scope(),
                lb.coverage(),
                true));
      }
    }

    boolean hideUnchanged = Boolean.TRUE.equals(request.hideUnchanged());
    List<ChangeItemDto> filtered =
        hideUnchanged ? allChanges.stream().filter(ChangeItemDto::decisive).toList() : allChanges;

    String runId = facts.run().id().toString();
    String filterDigest =
        ReaderCursorCodec.filterDigest(
            leftActionId, rightActionId, Boolean.toString(hideUnchanged), Integer.toString(limit));
    int start = 0;
    if (request.cursor() != null && !request.cursor().isBlank()) {
      var decoded =
          codec.decodeAndVerify(
              request.cursor(), "COMPARE", principal, runId, filterDigest, facts.evidenceVersion());
      start = (int) Math.max(0L, Math.min(filtered.size(), decoded.position()));
    }
    int end = Math.min(filtered.size(), start + limit);
    String next =
        end < filtered.size()
            ? codec.encode(
                "COMPARE", principal, runId, filterDigest, facts.evidenceVersion(), end)
            : null;
    return new CompareResponseDto(
        new CompareEligibilityDto(true, "COMPARABLE", leftActionId, rightActionId),
        prefixCount,
        filtered.subList(start, end),
        overallCov,
        next);
  }

  private static RecordView selectInputRecord(
      NormalizedAction act, String explicitId, Integer explicitRev) {
    for (RecordView rec : act.records()) {
      if (explicitId != null && !explicitId.isBlank()) {
        if (explicitId.equals(rec.recordId())
            && (explicitRev == null || explicitRev == rec.revision())) {
          return rec;
        }
      } else if ("INPUT".equals(rec.direction())) {
        return rec;
      }
    }
    return null;
  }

  private static FieldAnchorDto toFieldAnchor(RecordView rec, BlockView blk) {
    return new FieldAnchorDto(
        refId(rec.recordId(), rec.revision(), blk.blockId()),
        rec.recordId(),
        rec.revision(),
        rec.direction(),
        blk.blockId(),
        blk.coverage(),
        !"UNKNOWN".equals(blk.coverage()),
        "/" + blk.messageIndex() + "/" + blk.blockIndex(),
        List.of(),
        blk.startByte()==null?null:Long.toString(blk.startByte()),
        blk.endByte()==null?null:Long.toString(blk.endByte()),
        null);
  }
}
