package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.ReaderProjectorSupport.*;
import dev.workbench.delivery.reader.ReaderDtos.ChangeItemDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareEligibilityDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.CompareResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.FieldAnchorDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationAnchorInputDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationEdgeItemDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationNodeEndpointDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsRequestDto;
import dev.workbench.delivery.reader.ReaderDtos.RelationsResponseDto;
import dev.workbench.delivery.reader.ReaderDtos.SearchResponseDto;
import dev.workbench.store.ReaderProjectionStore;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Objects;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.dao.EmptyResultDataAccessException;

/** 证据链关系遍历、搜索命中与对比投影协作者。 */
final class ReaderRelationSearchProjector {
  private ReaderRelationSearchProjector() {}

  /**
   * 服务端严格核验并追踪因果/派生链（03 §2 & 06 §1 第 4 步）：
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
