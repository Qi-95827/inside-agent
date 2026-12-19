package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.ReaderProjectorSupport.*;
import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionSummaryDto;
import dev.workbench.delivery.reader.ReaderDtos.ActionsPageDto;
import dev.workbench.delivery.reader.ReaderDtos.BlockMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.BlocksPageDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.ReaderOverviewDto;
import dev.workbench.delivery.reader.ReaderDtos.RecordMetaDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.ScopeDto;
import dev.workbench.delivery.reader.ReaderDtos.SearchResponseDto;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayList;
import java.util.Objects;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/**
 * 纯无状态阅读投影器（不直接访问任何数据库或 Repository，仅基于 {@link RunReaderFacts} 做确定性投影与反查）。
 */
final class ReaderProjector {
  private ReaderProjector() {}

  static MechanismCatalog.RunMechanismIndex projectMechanisms(
      RunReaderFacts facts, String locale) {
    List<NormalizedAction> all = buildActions(facts);
    var details = new ArrayList<ActionDetailDto>(all.size());
    for (NormalizedAction action : all) {
      details.add(ReaderActionProjector.buildActionDetail(facts, action));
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
        filtered.subList(start, end).stream().map(ReaderProjectorSupport::toBlockMetaDto).toList();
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

  static ActionsPageDto projectActionsPage(
      RunReaderFacts facts,
      String principal,
      ReaderCursorCodec codec,
      String cursor,
      String branch,
      String aroundAction,
      int limit) {
    return ReaderActionProjector.projectActionsPage(
        facts, principal, codec, cursor, branch, aroundAction, limit);
  }

  static ActionDetailDto projectActionDetail(RunReaderFacts facts, String actionId) {
    return ReaderActionProjector.projectActionDetail(facts, actionId);
  }

  static ActionDetailDto projectActionDetail(
      RunReaderFacts facts,
      String actionId,
      String section,
      String cursor,
      int limit,
      String principal,
      ReaderCursorCodec codec) {
    return ReaderActionProjector.projectActionDetail(
        facts, actionId, section, cursor, limit, principal, codec);
  }

  static RelationsResponseDto projectRelations(RunReaderFacts facts, RelationsRequestDto request) {
    return ReaderRelationSearchProjector.projectRelations(facts, request);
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
    return ReaderRelationSearchProjector.projectSearchResponse(
        runId, recordId, revision, literal, limit, evidenceVersion, principal, codec, result);
  }

  static CompareResponseDto projectCompare(
      RunReaderFacts facts,
      CompareRequestDto request,
      String principal,
      ReaderCursorCodec codec,
      int limit) {
    return ReaderRelationSearchProjector.projectCompare(facts, request, principal, codec, limit);
  }

  static boolean isWriteToolName(String toolName) {
    return ReaderProjectorSupport.isWriteToolName(toolName);
  }
}
