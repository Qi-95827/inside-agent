package dev.workbench.store;

import dev.workbench.store.EvidenceLedgerService.BlockDraft;
import dev.workbench.store.EvidenceLedgerService.LinkDraft;
import dev.workbench.store.EvidenceLedgerService.PublishRequest;
import dev.workbench.framework.trace.EvidenceCaptureModels;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.Scope;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.TraceCorrelation.OriginStatus;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import dev.workbench.persistence.entity.EvidenceBlockEntity;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;

/** 模型输入/输出与工具调用证据采集及关联边补建协作者。 */
final class EvidenceLedgerCaptureHelper {
  private EvidenceLedgerCaptureHelper() {}

  /** 采集模型单次派发的完整输入快照，并依据显式 {@link InboundToolResultOrigin} 建立消费或派生边。 */
  static void recordModelInputEvidence(
      EvidenceLedgerService ledger,
      Scope scope,
      EvidenceCaptureModels.ModelDeliveryEvidence input,
      List<InboundToolResultOrigin> inboundOrigins) {
    if (!ledger.settings.isCaptureEnabled()
        || scope == null
        || scope.runId() == null
        || input == null
        || input.dispatch() == null
        || input.dispatch().modelCallId() == null) return;
    var blockDrafts = EvidenceLedgerSupport.toBlockDrafts(input.blocks());
    var publishedOpt =
        ledger.captureAndPublish(
            new PublishRequest(
                scope.runId(),
                scope.planVersionId(),
                scope.nodeId(),
                scope.attemptId(),
                scope.agentId(),
                scope.branchId(),
                "MODEL_CALL",
                input.dispatch().modelCallId(),
                input.dispatch().dispatchOrdinal(),
                "INPUT",
                input.format(),
                input.representation(),
                input.serializedContent(),
                input.gapCode(),
                blockDrafts,
                List.of(),
                input.origins()));
    if (publishedOpt.isEmpty()) return;
    var published = publishedOpt.get();
    var extraLinks = new ArrayList<LinkDraft>();
    var blockByPos = new LinkedHashMap<String, EvidenceBlockEntity>();
    for (var blk : published.blocks()) {
      blockByPos.put(blk.getMessageIndex() + ":" + blk.getBlockIndex(), blk);
    }

    if (inboundOrigins != null) {
      for (var inbound : inboundOrigins) {
        if (inbound == null) continue;
        String srcToolCallId = inbound.sourceToolCallId();
        if (srcToolCallId == null || srcToolCallId.isBlank()) continue;
        String linkKind =
            inbound.status() == OriginStatus.VERIFIED
                ? "RESULT_INCLUDED"
                : inbound.status() == OriginStatus.DERIVED_FROM ? "DERIVED_FROM" : null;
        if (linkKind == null) continue;
        var targetBlock = blockByPos.get(inbound.messageIndex() + ":" + inbound.blockIndex());
        if (targetBlock == null) continue;
        var toolResRecords =
            ledger.records.findPublishedBySourceAndDirection(
                scope.runId(), "TOOL_CALL", srcToolCallId, "RESULT");
        if (toolResRecords.isEmpty()) continue;
        var srcRec = toolResRecords.getFirst();
        var srcBlocks =
            ledger.blocks.findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(
                srcRec.getRecordId(), srcRec.getRevision());
        String srcBlockId = srcBlocks.isEmpty() ? null : srcBlocks.getFirst().getBlockId();
        String reqRef =
            inbound.requestRef() == null ? "" : EvidenceLedgerSupport.safe(inbound.requestRef().requestRef());
        String basis =
            (inbound.status() == OriginStatus.VERIFIED ? "tool_origin:" : "compaction_derived:")
                + srcToolCallId
                + ":"
                + reqRef;
        extraLinks.add(
            new LinkDraft(
                srcRec.getRecordId(),
                srcRec.getRevision(),
                srcBlockId,
                published.recordId(),
                published.revision(),
                targetBlock.getBlockId(),
                linkKind,
                basis));
      }
    }

    // L2 摘要消息携带的 SUMMARY_DERIVED 块也建立确定性 DERIVED_FROM 边
    for (var blk : published.blocks()) {
      if (!"SUMMARY_DERIVED".equals(blk.getBlockKind())
          || blk.getSourceToolCallId() == null
          || blk.getSourceToolCallId().isBlank()) continue;
      var toolResRecords =
          ledger.records.findPublishedBySourceAndDirection(
              scope.runId(), "TOOL_CALL", blk.getSourceToolCallId(), "RESULT");
      if (toolResRecords.isEmpty()) continue;
      var srcRec = toolResRecords.getFirst();
      var srcBlocks =
          ledger.blocks.findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(
              srcRec.getRecordId(), srcRec.getRevision());
      String srcBlockId = srcBlocks.isEmpty() ? null : srcBlocks.getFirst().getBlockId();
      extraLinks.add(
          new LinkDraft(
              srcRec.getRecordId(),
              srcRec.getRevision(),
              srcBlockId,
              published.recordId(),
              published.revision(),
              blk.getBlockId(),
              "DERIVED_FROM",
              "l2_summary_derived:" + blk.getSourceToolCallId()));
    }
    if (!extraLinks.isEmpty()) ledger.linkEvidence(scope.runId(), extraLinks);
  }

  /** 采集模型响应与工具请求块；若同运行工具输入已落库则幂等补建 {@code REQUESTED} 边。 */
  static void recordModelOutputEvidence(
      EvidenceLedgerService ledger,
      Scope scope, EvidenceCaptureModels.ModelOutputEvidence output) {
    if (!ledger.settings.isCaptureEnabled()
        || scope == null
        || scope.runId() == null
        || output == null
        || output.dispatch() == null
        || output.dispatch().modelCallId() == null) return;
    var publishedOpt =
        ledger.captureAndPublish(
            new PublishRequest(
                scope.runId(),
                scope.planVersionId(),
                scope.nodeId(),
                scope.attemptId(),
                scope.agentId(),
                scope.branchId(),
                "MODEL_CALL",
                output.dispatch().modelCallId(),
                output.dispatch().dispatchOrdinal(),
                "OUTPUT",
                output.format(),
                output.representation(),
                output.serializedContent(),
                output.gapCode(),
                EvidenceLedgerSupport.toBlockDrafts(output.blocks()),
                List.of()));
    if (publishedOpt.isEmpty()) return;
    var published = publishedOpt.get();
    var reqLinks = new ArrayList<LinkDraft>();
    for (var outBlk : published.blocks()) {
      if (!"TOOL_USE".equals(outBlk.getBlockKind())
          || outBlk.getRequestRef() == null
          || outBlk.getRequestRef().isBlank()) continue;
      var matchingBlocks =
          ledger.blocks.findPublishedByRunIdAndRequestRef(scope.runId(), outBlk.getRequestRef());
      for (var candidate : matchingBlocks) {
        if ("TOOL_ARGS".equals(candidate.getBlockKind())) {
          reqLinks.add(
              new LinkDraft(
                  published.recordId(),
                  published.revision(),
                  outBlk.getBlockId(),
                  candidate.getRecordId(),
                  candidate.getRevision(),
                  candidate.getBlockId(),
                  "REQUESTED",
                  "request_ref:" + outBlk.getRequestRef()));
        }
      }
    }
    if (!reqLinks.isEmpty()) ledger.linkEvidence(scope.runId(), reqLinks);
  }

  /** 采集工具真实入参、全量结果与网关规则快照，并基于 {@link RequestRef} 与 {@code callId} 建立确定性因果边。 */
  static void recordToolCallEvidence(
      EvidenceLedgerService ledger,
      Scope scope,
      UUID callId,
      RequestRef requestRef,
      String fullMaskedArgs,
      String fullMaskedResult,
      String gatewayChecksJson) {
    if (!ledger.settings.isCaptureEnabled() || scope == null || scope.runId() == null || callId == null)
      return;
    String callIdText = callId.toString();
    String reqRefText =
        requestRef == null || requestRef.requestRef() == null || requestRef.requestRef().isBlank()
            ? null
            : requestRef.requestRef();
    String providerId =
        requestRef == null ? null : SensitiveDataMasker.mask(requestRef.providerToolCallId());
    String safeArgs = fullMaskedArgs == null ? "{}" : fullMaskedArgs;
    String safeResult = fullMaskedResult == null ? "" : fullMaskedResult;
    String safeChecks = gatewayChecksJson == null ? "[]" : gatewayChecksJson;

    long argsBytes = Utf8CodepointChunker.utf8LengthLong(safeArgs);
    var inputPub =
        ledger.captureAndPublish(
            new PublishRequest(
                scope.runId(),
                scope.planVersionId(),
                scope.nodeId(),
                scope.attemptId(),
                scope.agentId(),
                scope.branchId(),
                "TOOL_CALL",
                callIdText,
                -1,
                "INPUT",
                "JSON",
                "CAPTURED",
                safeArgs,
                null,
                List.of(
                    new BlockDraft(
                        -1,
                        0,
                        "TOOL",
                        "TOOL_ARGS",
                        reqRefText,
                        providerId,
                        callIdText,
                        Utf8CodepointChunker.sha256Utf8(safeArgs),
                        0L,
                        argsBytes,
                        "COMPLETE")),
                List.of()));

    long resBytes = Utf8CodepointChunker.utf8LengthLong(safeResult);
    var resPub =
        ledger.captureAndPublish(
            new PublishRequest(
                scope.runId(),
                scope.planVersionId(),
                scope.nodeId(),
                scope.attemptId(),
                scope.agentId(),
                scope.branchId(),
                "TOOL_CALL",
                callIdText,
                -1,
                "RESULT",
                "JSON",
                "CAPTURED",
                safeResult,
                null,
                List.of(
                    new BlockDraft(
                        -1,
                        0,
                        "TOOL",
                        "TOOL_RESULT",
                        reqRefText,
                        providerId,
                        callIdText,
                        Utf8CodepointChunker.sha256Utf8(safeResult),
                        0L,
                        resBytes,
                        "COMPLETE")),
                List.of()));

    long snapBytes = Utf8CodepointChunker.utf8LengthLong(safeChecks);
    var snapPub =
        ledger.captureAndPublish(
            new PublishRequest(
                scope.runId(),
                scope.planVersionId(),
                scope.nodeId(),
                scope.attemptId(),
                scope.agentId(),
                scope.branchId(),
                "GATEWAY_SNAPSHOT",
                callIdText,
                -1,
                "SNAPSHOT",
                "JSON",
                "CAPTURED",
                safeChecks,
                null,
                List.of(
                    new BlockDraft(
                        -1,
                        0,
                        "SYSTEM",
                        "GATEWAY_CHECKS",
                        reqRefText,
                        providerId,
                        callIdText,
                        Utf8CodepointChunker.sha256Utf8(safeChecks),
                        0L,
                        snapBytes,
                        "COMPLETE")),
                List.of()));

    var edgeDrafts = new ArrayList<LinkDraft>();
    if (inputPub.isPresent()) {
      var inRec = inputPub.get();
      String inBlockId = inRec.blocks().isEmpty() ? null : inRec.blocks().getFirst().getBlockId();
      if (reqRefText != null) {
        for (var candidate : ledger.blocks.findPublishedByRunIdAndRequestRef(scope.runId(), reqRefText)) {
          if ("TOOL_USE".equals(candidate.getBlockKind())) {
            edgeDrafts.add(
                new LinkDraft(
                    candidate.getRecordId(),
                    candidate.getRevision(),
                    candidate.getBlockId(),
                    inRec.recordId(),
                    inRec.revision(),
                    inBlockId,
                    "REQUESTED",
                    "request_ref:" + reqRefText));
          }
        }
      }
      if (resPub.isPresent()) {
        var rRec = resPub.get();
        String rBlockId = rRec.blocks().isEmpty() ? null : rRec.blocks().getFirst().getBlockId();
        edgeDrafts.add(
            new LinkDraft(
                inRec.recordId(),
                inRec.revision(),
                inBlockId,
                rRec.recordId(),
                rRec.revision(),
                rBlockId,
                "EXECUTED",
                "tool_call_id:" + callIdText));
      }
      if (snapPub.isPresent()) {
        var sRec = snapPub.get();
        String sBlockId = sRec.blocks().isEmpty() ? null : sRec.blocks().getFirst().getBlockId();
        edgeDrafts.add(
            new LinkDraft(
                inRec.recordId(),
                inRec.revision(),
                inBlockId,
                sRec.recordId(),
                sRec.revision(),
                sBlockId,
                "OBSERVED",
                "gateway_checks:" + callIdText));
      }
    }
    if (!edgeDrafts.isEmpty()) ledger.linkEvidence(scope.runId(), edgeDrafts);
  }
}
