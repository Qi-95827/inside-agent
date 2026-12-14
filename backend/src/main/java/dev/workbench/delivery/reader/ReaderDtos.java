package dev.workbench.delivery.reader;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonInclude.Include;
import java.util.List;
import java.util.Map;

/**
 * InsideAgent 2.0 证据阅读器公共传输契约（严格对齐详细设计 03 §1–2）。
 *
 * <p>长整型 ID/序号/字节位置/版本号统一序列化为十进制字符串；局部 {@code revision} 使用安全正整数；
 * 正文切片区间为脱敏保存文本的 UTF-8 字节左闭右开 {@code [startByte, endByte)}。
 */
public final class ReaderDtos {
  private ReaderDtos() {}

  public record ScopeDto(
      String planVersionId, String nodeId, String attemptId, String agentId, String branchId) {}

  public record RefDto(
      String ref,
      String recordId,
      int revision,
      String direction,
      String blockId,
      String coverage,
      boolean referenceIntact) {}

  public record FieldAnchorDto(
      String ref,
      String recordId,
      int revision,
      String direction,
      String blockId,
      String coverage,
      boolean referenceIntact,
      String path,
      List<Integer> keyOrdinals,
      String startByte,
      String endByte,
      String semanticKey) {
    public FieldAnchorDto {
      keyOrdinals = keyOrdinals == null ? List.of() : List.copyOf(keyOrdinals);
    }
  }

  public record ModuleOccurrenceDto(
      String occurrenceId,
      ScopeDto scope,
      String actionId,
      String moduleKey,
      String role,
      String reactionKey,
      List<String> inputRefs,
      List<String> decisionRefs,
      List<String> outputRefs,
      String ruleVersion) {
    public ModuleOccurrenceDto {
      inputRefs = inputRefs == null ? List.of() : List.copyOf(inputRefs);
      decisionRefs = decisionRefs == null ? List.of() : List.copyOf(decisionRefs);
      outputRefs = outputRefs == null ? List.of() : List.copyOf(outputRefs);
    }
  }

  public record FlowEdgeDto(
      String from,
      String to,
      String kind,
      List<String> basisRefs,
      String visibility,
      String gap,
      String orderBasis) {
    public FlowEdgeDto {
      basisRefs = basisRefs == null ? List.of() : List.copyOf(basisRefs);
    }
  }

  public record ChangeItemDto(
      FieldAnchorDto left,
      FieldAnchorDto right,
      String kind,
      List<String> basisRefs,
      ScopeDto scope,
      String coverage,
      boolean decisive) {
    public ChangeItemDto {
      basisRefs = basisRefs == null ? List.of() : List.copyOf(basisRefs);
    }
  }

  public record TeachingOpportunityDto(
      String templateId,
      String questionKey,
      int priority,
      List<String> targetRefs,
      String experiment,
      String unavailableReason) {
    public TeachingOpportunityDto {
      targetRefs = targetRefs == null ? List.of() : List.copyOf(targetRefs);
    }
  }

  public record ActionSummaryDto(
      String actionId,
      int revision,
      ScopeDto scope,
      String kind,
      String titleKey,
      Map<String, Object> args,
      String state,
      List<String> gapCodes) {
    public ActionSummaryDto {
      if (args == null) {
        args = Map.of();
      } else {
        var clean = new java.util.LinkedHashMap<String, Object>();
        args.forEach(
            (k, v) -> {
              if (k != null && v != null) clean.put(k, v);
            });
        args = java.util.Collections.unmodifiableMap(clean);
      }
      gapCodes = gapCodes == null ? List.of() : List.copyOf(gapCodes);
    }
  }

  public record SnapshotWatermarkDto(String evidenceVersion, String lastRunSeq, int totalActions) {}

  public record ActionsPageDto(
      List<ActionSummaryDto> items,
      String prev,
      String next,
      SnapshotWatermarkDto snapshot) {
    public ActionsPageDto {
      items = items == null ? List.of() : List.copyOf(items);
    }
  }

  public record ReaderOverviewDto(
      String runId,
      String goal,
      String phase,
      Map<String, Object> workspaceScope,
      String lastRunSeq,
      String evidenceVersion,
      List<String> branches,
      List<Map<String, Object>> pending,
      ActionsPageDto actionsPage,
      Map<String, Object> capabilities) {
    public ReaderOverviewDto {
      workspaceScope =
          workspaceScope == null
              ? Map.of()
              : java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(workspaceScope));
      branches = branches == null ? List.of() : List.copyOf(branches);
      pending = pending == null ? List.of() : List.copyOf(pending);
      capabilities =
          capabilities == null
              ? Map.of()
              : java.util.Collections.unmodifiableMap(new java.util.LinkedHashMap<>(capabilities));
    }
  }

  public record BlockMetaDto(
      String blockId,
      int messageIndex,
      int blockIndex,
      String role,
      String blockKind,
      String requestRef,
      String providerToolCallId,
      String sourceToolCallId,
      String digest,
      String startByte,
      String endByte,
      String coverage) {}

  public record RecordSummaryDto(
      String recordId,
      int revision,
      String sourceKind,
      String sourceId,
      int dispatchOrdinal,
      String direction,
      String representation,
      String format,
      String captureState,
      String maskVersion,
      String storedBytes,
      String originalBytes,
      String gapCode,
      List<BlockMetaDto> blocks) {
    public RecordSummaryDto {
      blocks = blocks == null ? List.of() : List.copyOf(blocks);
    }
  }

  public record ActionDetailDto(
      ActionSummaryDto summary,
      List<RefDto> refs,
      List<ModuleOccurrenceDto> modules,
      List<FlowEdgeDto> edges,
      List<ChangeItemDto> changes,
      List<TeachingOpportunityDto> opportunities,
      List<RecordSummaryDto> records,
      List<Map<String, Object>> impacts,
      List<String> gaps) {
    public ActionDetailDto {
      refs = refs == null ? List.of() : List.copyOf(refs);
      modules = modules == null ? List.of() : List.copyOf(modules);
      edges = edges == null ? List.of() : List.copyOf(edges);
      changes = changes == null ? List.of() : List.copyOf(changes);
      opportunities = opportunities == null ? List.of() : List.copyOf(opportunities);
      records = records == null ? List.of() : List.copyOf(records);
      impacts = impacts == null ? List.of() : List.copyOf(impacts);
      gaps = gaps == null ? List.of() : List.copyOf(gaps);
    }
  }

  public record BlocksPageDto(List<BlockMetaDto> items, String next, int totalBlocks) {
    public BlocksPageDto {
      items = items == null ? List.of() : List.copyOf(items);
    }
  }

  public record RecordMetaDto(
      String recordId,
      int revision,
      String representation,
      String format,
      String captureState,
      String maskVersion,
      String storedBytes,
      String originalBytes,
      BlocksPageDto blocksPage,
      String contentCursor,
      List<String> gaps) {
    public RecordMetaDto {
      gaps = gaps == null ? List.of() : List.copyOf(gaps);
    }
  }

  public record RecordContentSliceDto(
      String startByte,
      String endByte,
      String text,
      String next,
      String coverage,
      boolean atStoredEnd) {}

  public record RelationAnchorInputDto(
      String recordId, Integer revision, String blockId, String direction) {}

  public record RelationsRequestDto(
      RelationAnchorInputDto anchor, String direction, String kind, String cursor) {}

  public record RelationNodeEndpointDto(
      String recordId,
      int revision,
      String blockId,
      String sourceKind,
      String sourceId,
      int dispatchOrdinal,
      String direction,
      String blockKind,
      String requestRef,
      String providerToolCallId,
      String sourceToolCallId,
      String captureState,
      String coverage,
      boolean referenceIntact) {}

  public record RelationEdgeItemDto(
      int hop,
      String linkId,
      String kind,
      String basisRef,
      String ruleVersion,
      RelationNodeEndpointDto from,
      RelationNodeEndpointDto to) {}

  public record RelationsResponseDto(
      RelationNodeEndpointDto resolvedAnchor,
      List<RelationEdgeItemDto> confirmed,
      List<RelationEdgeItemDto> candidates,
      List<String> gaps,
      String next) {
    public RelationsResponseDto {
      confirmed = confirmed == null ? List.of() : List.copyOf(confirmed);
      candidates = candidates == null ? List.of() : List.copyOf(candidates);
      gaps = gaps == null ? List.of() : List.copyOf(gaps);
    }
  }

  @JsonInclude(Include.NON_NULL)
  public record ReaderErrorDto(
      String code, String messageKey, boolean retryable, String requestId) {}

  public record SearchRequestDto(
      String recordId, Integer revision, String literal, String cursor, Integer limit) {}

  public record SearchResponseDto(
      List<FieldAnchorDto> hits,
      List<List<String>> scannedRanges,
      String next,
      boolean scanComplete,
      String coverage) {
    public SearchResponseDto {
      hits = hits == null ? List.of() : List.copyOf(hits);
      scannedRanges = scannedRanges == null ? List.of() : List.copyOf(scannedRanges);
    }
  }

  public record CompareEndpointDto(
      String actionId, Integer revision, String recordId, Integer recordRevision) {}

  public record CompareRequestDto(
      CompareEndpointDto left,
      CompareEndpointDto right,
      String cursor,
      Boolean hideUnchanged) {}

  public record CompareEligibilityDto(
      boolean comparable, String reasonCode, String leftActionId, String rightActionId) {}

  public record CompareResponseDto(
      CompareEligibilityDto eligibility,
      Integer prefixCount,
      List<ChangeItemDto> changes,
      String coverage,
      String next) {
    public CompareResponseDto {
      changes = changes == null ? List.of() : List.copyOf(changes);
    }
  }

  public record ToolApprovalCommandRequestDto(
      Integer expectedRevision,
      String decisionToken,
      String decision,
      String editedArgsJson,
      String reason) {}

  public record PlanConfirmationCommandRequestDto(
      String planVersionId,
      Integer expectedRevision,
      String decisionToken,
      String decision) {}

  public record RunControlCommandRequestDto(
      String action, String expectedRunSeq, String expectedStatus, Boolean previewOnly) {}

  public record CommandResultDto(
      boolean accepted,
      boolean previewOnly,
      String kind,
      String targetId,
      String status,
      String lastRunSeq,
      List<String> affectedScope,
      List<String> possibleOutboundCalls,
      String reasonCode) {
    public CommandResultDto {
      affectedScope = affectedScope == null ? List.of() : List.copyOf(affectedScope);
      possibleOutboundCalls =
          possibleOutboundCalls == null ? List.of() : List.copyOf(possibleOutboundCalls);
    }
  }

  public record ExperimentRequestDto(
      String actionId,
      Integer actionRevision,
      String occurrenceId,
      String ruleVersion,
      String kind,
      String change) {}

  public record ExperimentBranchResultDto(
      String decision,
      String stopAt,
      String reasonKey,
      List<String> basisRefs,
      List<String> tools,
      Map<String, String> itemReasons) {
    public ExperimentBranchResultDto {
      basisRefs = basisRefs == null ? List.of() : List.copyOf(basisRefs);
      tools = tools == null ? List.of() : List.copyOf(tools);
      itemReasons = itemReasons == null ? Map.of() : Map.copyOf(itemReasons);
    }
  }

  public record ExperimentResponseDto(
      String actionId,
      int actionRevision,
      String ruleVersion,
      String kind,
      String boundary,
      ExperimentBranchResultDto baseline,
      ExperimentBranchResultDto alternative,
      List<String> unprovableConsequences,
      List<String> basisRefs) {
    public ExperimentResponseDto {
      unprovableConsequences =
          unprovableConsequences == null ? List.of() : List.copyOf(unprovableConsequences);
      basisRefs = basisRefs == null ? List.of() : List.copyOf(basisRefs);
    }
  }
}
