package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

/** 模型输入来源绑定与工具请求（S04）教学规则。 */
final class TeachingModelOriginRules {
  private TeachingModelOriginRules() {}

  /**
   * TOOL_REQUEST 是模型输出中真实存在的 TOOL_USE 块，也是用户可单独选中的动作。S04 既要能解释
   * 随后的工具回执进入下一次输入，也要在首次派发尚无工具回执时说明「模型提出了请求」本身。 只读模型输出块与派发身份，不把请求当作工具执行，也不捏造不存在的工具结果来源。
   */
  static void addS04ToolRequests(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var md : dispatches(index)) {
      if (md.ambiguous() || md.output() == null) continue;
      for (var block : index.blocks(md.output().recordId(), md.output().revision())) {
        if (!"TOOL_USE".equals(block.blockKind())) continue;
        var requestAction = index.requestAction(md.callId(), md.ordinal(), block.blockId());
        var draft =
            new Draft(
                "S04",
                TeachingCodec.join(
                    "S04.toolRequest",
                    index.runId,
                    md.callId(),
                    Integer.toString(md.ordinal()),
                    md.output().recordId(),
                    Integer.toString(md.output().revision()),
                    block.blockId()),
                "modelDispatchToolRequest",
                index.branch(md.output()),
                requestAction.actionId(),
                8,
                true,
                false,
                false,
                md.output().createdAt());
        draft.proof(
            "toolRequestBlock",
            md.output().recordId(),
            Integer.toString(md.output().revision()),
            block.blockId());
        draft.relation = "EXACT";
        draft.dispatch = "RESPONDED";
        draft.ready = true;
        draft.title = keyed("teaching.s04.toolRequestTitle");
        draft.principleKey = "teaching.s04.toolRequestPrinciple";
        draft.mechanismKeys.add("teaching.mechanism.s04");
        draft.relatedActionIds.add(index.modelAction(md.callId(), md.ordinal()).actionId());
        blockMaterial(
            draft,
            md.output(),
            block,
            requestAction,
            "toolRequestUseBlock",
            "teaching.s04.material.toolRequest",
            "CODE");
        draft.facts.add(keyed("teaching.s04.fact.toolRequestRecorded"));
        draft.facts.add(keyed("teaching.s04.fact.toolRequestNotExecution"));
        draft.limits.add(keyed("teaching.s04.limit.toolRequestNotExecution"));
        out.add(draft.build());
      }
    }
  }

  /**
   * 同一个派发的 S04 卡说明「输入如何准备了这次决定」；该派发真实提出的工具请求因此也可直达它。 只是把已有的同派发候选加入 relatedActionIds，不移动其锚点、不新增因果边。
   */
  static void associateS04WithRequests(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (int i = 0; i < out.size(); i++) {
      var candidate = out.get(i);
      if (!"S04".equals(candidate.ruleKey()) || !candidate.anchorActionId().startsWith("act_mc_"))
        continue;
      var requests = index.requestActionIdsFor(candidate.anchorActionId());
      if (requests.isEmpty()) continue;
      var related = new LinkedHashSet<>(candidate.relatedActionIds());
      related.addAll(requests);
      out.set(
          i,
          new TeachingGenerator.Candidate(
              candidate.ruleKey(),
              candidate.ruleVersion(),
              candidate.semanticKey(),
              candidate.subjectKey(),
              candidate.branchId(),
              candidate.anchorActionId(),
              Set.copyOf(related),
              candidate.priority(),
              candidate.targetDirect(),
              candidate.twoSided(),
              candidate.concreteDiff(),
              candidate.observedOrder(),
              candidate.guided(),
              candidate.independent(),
              candidate.promptPlan(),
              candidate.ready()));
    }
  }

  // ---------------------------------------------------------------------------------------------
  // S04 · 输入来源与派发：精确绑定、派生、冲突或仅见形态
  // ---------------------------------------------------------------------------------------------

  static void addS04(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var md : dispatches(index)) {
      if (md.ambiguous() || md.input() == null) continue;
      var modelAction = index.modelAction(md.callId(), md.ordinal());
      for (var block : index.blocks(md.input().recordId(), md.input().revision())) {
        if (!"TOOL_RESULT".equals(block.blockKind())
            && !"SUMMARY_DERIVED".equals(block.blockKind())) continue;
        var bindings = new ArrayList<Binding>();
        for (var link : index.validLinks) {
          if (!link.toRecordId().equals(md.input().recordId())
              || link.toRevision() != md.input().revision()
              || !block.blockId().equals(link.toBlockId())) continue;
          resolveInbound(index, md.input(), block, link).ifPresent(bindings::add);
        }
        bindings.sort(
            Comparator.comparing(
                (Binding b) -> b.link().linkId() == null ? "" : b.link().linkId(),
                TeachingRules::compareUtf8));
        if (bindings.size() == 1) {
          out.add(s04Exact(index, md, modelAction, block, bindings.getFirst()));
        } else if (bindings.size() > 1) {
          out.add(s04Conflict(index, md, modelAction, block, bindings));
        } else {
          out.add(s04Unbound(index, md, modelAction, block));
        }
      }
    }
  }

  private static TeachingGenerator.Candidate s04Exact(
      TeachingEvidenceIndex index,
      Md md,
      ActionRef modelAction,
      BlockView targetBlock,
      Binding binding) {
    var sourceRecord = binding.sourceRecord();
    var sourceBlock = binding.sourceBlock();
    var tool = binding.tool();
    var toolAction = index.toolAction(tool.id());
    boolean derived = "DERIVED_FROM".equals(binding.link().kind());
    String relation = derived ? "DERIVED_FROM" : "EXACT";
    var origin = TeachingRules.origin(0, true, md.responded() ? 0 : null);
    String dispatch = origin.dispatch().name();
    String subjectKey =
        TeachingCodec.join(
            "S04",
            index.runId,
            md.callId(),
            Integer.toString(md.ordinal()),
            md.input().recordId(),
            Integer.toString(md.input().revision()),
            targetBlock.blockId());
    var draft =
        new Draft(
            "S04",
            subjectKey,
            "toolResultEnteredPreparedInput",
            index.branch(md.input()),
            modelAction.actionId(),
            5,
            true,
            true,
            true,
            md.input().createdAt());
    draft.proof(
        "sourceBlock",
        sourceRecord.recordId(),
        Integer.toString(sourceRecord.revision()),
        sourceBlock.blockId());
    draft.proof(
        "targetBlock",
        md.input().recordId(),
        Integer.toString(md.input().revision()),
        targetBlock.blockId());
    draft.proof(
        "link",
        binding.link().linkId() == null ? "" : binding.link().linkId(),
        binding.link().kind());
    draft.relatedActionIds.add(toolAction.actionId());
    draft.relatedActionIds.add(modelAction.actionId());
    draft.relation = relation;
    draft.dispatch = dispatch;
    draft.ready = true;
    draft.title =
        keyed(
            derived
                ? "teaching.s04.derivedTitle"
                : md.responded()
                    ? "teaching.s04.respondedTitle"
                    : "teaching.s04.inputPreparedTitle");
    var sourceMaterial =
        blockMaterial(
            draft,
            sourceRecord,
            sourceBlock,
            toolAction,
            "sourceToolResult",
            "teaching.material.toolReceipt",
            "CODE");
    var targetMaterial =
        blockMaterial(
            draft,
            md.input(),
            targetBlock,
            modelAction,
            "targetInputBlock",
            derived ? "teaching.material.summaryDerived" : "teaching.material.inputToolResult",
            derived ? "TREE" : "CODE");
    draft.facts.add(keyed("teaching.s04.fact.inputPrepared"));
    if (derived) draft.facts.add(keyed("teaching.s04.fact.derived"));
    if (md.responded()) draft.facts.add(keyed("teaching.s04.fact.responded"));
    if (md.partialOutput()) draft.limits.add(keyed("teaching.s04.limit.partialResponse"));
    draft.limits.add(keyed("teaching.s04.limit.inputReconstruction"));
    draft.limits.add(
        keyed(
            md.responded()
                ? "teaching.s04.limit.respondedNotAdoption"
                : "teaching.s04.limit.preparedOnly"));
    if (derived) draft.limits.add(keyed("teaching.s04.limit.derivedNotOriginal"));
    draft.principleKey = "teaching.s04.principle";
    draft.mechanismKeys.add("teaching.mechanism.s04");
    draft.occurrenceIds.add("occ_ctx_" + modelAction.actionId());
    draft.occurrenceIds.add("occ_gw_" + toolAction.actionId());
    String sourceBasis = sourceMaterial.basisIds().getFirst();
    String targetBasis = targetMaterial.basisIds().getFirst();
    String semanticBase =
        TeachingCodec.join(
            "prompt.S04.v1",
            subjectKey,
            binding.link().linkId() == null ? "" : binding.link().linkId(),
            sourceRecord.recordId(),
            Integer.toString(sourceRecord.revision()),
            sourceBlock.blockId(),
            targetBlock.blockId(),
            dispatch);
    var correct =
        List.of(
            keyed(
                derived
                    ? "teaching.s04.feedback.correctDerived"
                    : "teaching.s04.feedback.correct"));
    var pair =
        TeachingPromptSupport.build(
            semanticBase,
            RULE_VERSION,
            "LOCATE",
            keyed("teaching.s04.question"),
            List.of(
                new Option(
                    "targetInput",
                    "teaching.choice.s04.targetInput",
                    List.of(),
                    List.of(targetMaterial.id()),
                    List.of(targetBasis)),
                new Option(
                    "sourceResult",
                    "teaching.choice.s04.sourceResult",
                    List.of(),
                    List.of(sourceMaterial.id()),
                    List.of(sourceBasis))),
            "targetInput",
            null,
            correct,
            Map.of("sourceResult", List.of(keyed("teaching.s04.feedback.wrongSource"))),
            List.of(),
            correct,
            List.of(targetBasis, sourceBasis));
    draft.plan = pair.plan();
    draft.guidedPrompt = pair.guided();
    draft.independentPrompt = pair.independent();
    return draft.build();
  }

  private static TeachingGenerator.Candidate s04Conflict(
      TeachingEvidenceIndex index,
      Md md,
      ActionRef modelAction,
      BlockView targetBlock,
      List<Binding> bindings) {
    String subjectKey =
        TeachingCodec.join(
            "S04.conflict",
            index.runId,
            md.callId(),
            Integer.toString(md.ordinal()),
            md.input().recordId(),
            Integer.toString(md.input().revision()),
            targetBlock.blockId());
    var draft =
        new Draft(
            "S04",
            subjectKey,
            "inputOriginConflict",
            index.branch(md.input()),
            modelAction.actionId(),
            1,
            true,
            true,
            true,
            md.input().createdAt());
    draft.proof(
        "targetBlock",
        md.input().recordId(),
        Integer.toString(md.input().revision()),
        targetBlock.blockId());
    draft.relatedActionIds.add(modelAction.actionId());
    draft.relation = "CONFLICT";
    draft.dispatch = "UNKNOWN";
    draft.ready = true;
    draft.title = keyed("teaching.s04.conflictTitle");
    blockMaterial(
        draft,
        md.input(),
        targetBlock,
        modelAction,
        "conflictTarget",
        "teaching.material.inputToolResult",
        "CODE");
    for (var binding : bindings) {
      draft.relatedActionIds.add(index.toolAction(binding.tool().id()).actionId());
      blockMaterial(
          draft,
          binding.sourceRecord(),
          binding.sourceBlock(),
          index.toolAction(binding.tool().id()),
          "conflictSource:" + binding.link().linkId(),
          "teaching.material.toolReceipt",
          "CODE");
      draft.proof(
          "sourceLink",
          binding.link().linkId() == null ? "" : binding.link().linkId(),
          binding.sourceRecord().recordId(),
          Integer.toString(binding.sourceRecord().revision()),
          binding.sourceBlock().blockId());
    }
    draft.facts.add(keyed("teaching.s04.fact.conflict"));
    draft.limits.add(keyed("teaching.s04.limit.conflict"));
    draft.limits.add(keyed("teaching.s04.limit.inputReconstruction"));
    draft.mechanismKeys.add("teaching.mechanism.s04");
    return draft.build();
  }

  private static TeachingGenerator.Candidate s04Unbound(
      TeachingEvidenceIndex index, Md md, ActionRef modelAction, BlockView block) {
    boolean derivedShape = "SUMMARY_DERIVED".equals(block.blockKind());
    var origin = TeachingRules.origin(0, false, md.responded() ? 0 : null);
    String subjectKey =
        TeachingCodec.join(
            "S04.unbound",
            index.runId,
            md.callId(),
            Integer.toString(md.ordinal()),
            md.input().recordId(),
            Integer.toString(md.input().revision()),
            block.blockId());
    var draft =
        new Draft(
            "S04",
            subjectKey,
            "inputToolResultBinding",
            index.branch(md.input()),
            modelAction.actionId(),
            6,
            false,
            false,
            false,
            md.input().createdAt());
    draft.proof(
        "unboundBlock",
        md.input().recordId(),
        Integer.toString(md.input().revision()),
        block.blockId());
    draft.relatedActionIds.add(modelAction.actionId());
    draft.relation = origin.relation().name();
    draft.dispatch = origin.dispatch().name();
    draft.ready = false;
    draft.title = keyed("teaching.s04.unboundTitle");
    blockMaterial(
        draft,
        md.input(),
        block,
        modelAction,
        "unboundInputBlock",
        derivedShape
            ? "teaching.material.summaryDerived"
            : "teaching.material.inputToolResultUnbound",
        derivedShape ? "TREE" : "CODE");
    draft.facts.add(keyed("teaching.s04.fact.unbound"));
    if (!derivedShape && "UNKNOWN".equalsIgnoreCase(String.valueOf(block.coverage()))) {
      draft.limits.add(keyed("teaching.s04.limit.coverageUnknown"));
    }
    draft.limits.add(keyed("teaching.s04.limit.unbound"));
    draft.limits.add(keyed("teaching.s04.limit.inputReconstruction"));
    draft.mechanismKeys.add("teaching.mechanism.s04");
    draft.occurrenceIds.add("occ_ctx_" + modelAction.actionId());
    return draft.build();
  }

  static Optional<Binding> resolveInbound(
      TeachingEvidenceIndex index, RecordView targetRecord, BlockView targetBlock, LinkView link) {
    if (!"RESULT_INCLUDED".equals(link.kind()) && !"DERIVED_FROM".equals(link.kind())) {
      return Optional.empty();
    }
    if (!"RESULT_INCLUDED".equals(link.kind()) || !"TOOL_RESULT".equals(targetBlock.blockKind())) {
      if (!"DERIVED_FROM".equals(link.kind())
          || !"SUMMARY_DERIVED".equals(targetBlock.blockKind())) {
        return Optional.empty();
      }
    }
    if (link.fromBlockId() == null || link.fromBlockId().isBlank()) return Optional.empty();
    var sourceRecord = index.record(link.fromRecordId(), link.fromRevision());
    if (sourceRecord == null) return Optional.empty();
    if (!"TOOL_CALL".equals(sourceRecord.sourceKind())
        || !"RESULT".equals(sourceRecord.direction())) {
      return Optional.empty();
    }
    var sourceBlock =
        index.block(sourceRecord.recordId(), sourceRecord.revision(), link.fromBlockId());
    if (sourceBlock == null || !"TOOL_RESULT".equals(sourceBlock.blockKind()))
      return Optional.empty();
    String sourceCallId = sourceBlock.sourceToolCallId();
    if (sourceCallId == null || sourceCallId.isBlank()) return Optional.empty();
    if (!sourceCallId.equals(sourceRecord.sourceId())) return Optional.empty();
    if (targetBlock.sourceToolCallId() == null
        || !sourceCallId.equals(targetBlock.sourceToolCallId())) return Optional.empty();
    if (index.ambiguousToolIds.contains(sourceCallId)) return Optional.empty();
    var tool = index.tools.get(sourceCallId);
    if (tool == null || !index.runId.equals(tool.runId())) return Optional.empty();
    if (!TeachingEvidenceIndex.sameScope(targetRecord, sourceRecord)) {
      // 同一派发的重建输入与工具结果位于同一运行作用域；跨节点材料只能作为独立材料，不能成为直接输入边。
      return Optional.empty();
    }
    return Optional.of(new Binding(link, sourceRecord, sourceBlock, targetBlock, tool));
  }

  record Binding(
      LinkView link,
      RecordView sourceRecord,
      BlockView sourceBlock,
      BlockView targetBlock,
      ToolData tool) {}
}
