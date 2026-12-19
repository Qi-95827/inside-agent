package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.TeachingSnapshot;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;

/** 独立材料对照（S03）与跨 Agent 交接（S03 HANDOFF）教学规则。 */
final class TeachingHandoffRules {
  private TeachingHandoffRules() {}

  // ---------------------------------------------------------------------------------------------
  // S03 · 工具执行回执与请求中的用户文字：两份独立材料并看，不宣称内容传递
  // ---------------------------------------------------------------------------------------------

  static void addS03(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var md : dispatches(index)) {
      if (md.ambiguous() || md.input() == null) continue;
      var user = lastUserText(index, md.input());
      if (user == null) continue;
      var modelAction = index.modelAction(md.callId(), md.ordinal());
      var bindings = new ArrayList<TeachingModelOriginRules.Binding>();
      for (var link : index.validLinks) {
        if (!link.toRecordId().equals(md.input().recordId())
            || link.toRevision() != md.input().revision()
            || link.toBlockId() == null) continue;
        var block = index.block(md.input().recordId(), md.input().revision(), link.toBlockId());
        if (block == null) continue;
        TeachingModelOriginRules.resolveInbound(index, md.input(), block, link).ifPresent(bindings::add);
      }
      bindings.sort(
          Comparator.comparing(
                  (TeachingModelOriginRules.Binding b) -> b.link().linkId() == null ? "" : b.link().linkId(),
                  TeachingRules::compareUtf8)
              .thenComparing(b -> b.targetBlock().blockId(), TeachingRules::compareUtf8));
      for (var binding : bindings) {
        if (!TeachingEvidenceIndex.branch(binding.sourceRecord())
            .equals(index.branch(md.input()))) {
          continue;
        }
        var sourceRecord = binding.sourceRecord();
        var sourceBlock = binding.sourceBlock();
        var tool = binding.tool();
        var toolAction = index.toolAction(tool.id());
        String subjectKey =
            TeachingCodec.join(
                "S03",
                index.runId,
                md.callId(),
                Integer.toString(md.ordinal()),
                binding.link().linkId() == null ? "" : binding.link().linkId(),
                sourceRecord.recordId(),
                Integer.toString(sourceRecord.revision()),
                sourceBlock.blockId(),
                md.input().recordId(),
                Integer.toString(md.input().revision()),
                user.blockId());
        var draft =
            new Draft(
                "S03",
                subjectKey,
                "independentMaterialForms",
                index.branch(md.input()),
                modelAction.actionId(),
                2,
                false,
                true,
                true,
                md.input().createdAt());
        draft.proof(
            "toolBlock",
            sourceRecord.recordId(),
            Integer.toString(sourceRecord.revision()),
            sourceBlock.blockId());
        draft.proof(
            "userBlock",
            md.input().recordId(),
            Integer.toString(md.input().revision()),
            user.blockId());
        draft.relatedActionIds.add(toolAction.actionId());
        draft.relatedActionIds.add(modelAction.actionId());
        draft.relation = "UNBOUND";
        draft.ready = true;
        draft.title = keyed("teaching.s03.title");
        var toolMaterial =
            blockMaterial(
                draft,
                sourceRecord,
                sourceBlock,
                toolAction,
                "sourceToolReceipt",
                "teaching.material.toolReceipt",
                "CODE");
        var userMaterial =
            blockMaterial(
                draft,
                md.input(),
                user,
                modelAction,
                "inputUserText",
                "teaching.material.userText",
                "TEXT");
        draft.facts.add(keyed("teaching.s03.fact.twoForms"));
        draft.limits.add(keyed("teaching.s03.limit.noTransfer"));
        draft.principleKey = "teaching.s03.principle";
        draft.mechanismKeys.add("teaching.mechanism.s03");
        String semanticBase =
            TeachingCodec.join(
                "prompt.S03.v1",
                subjectKey,
                sourceRecord.recordId(),
                Integer.toString(sourceRecord.revision()),
                sourceBlock.blockId(),
                md.input().recordId(),
                Integer.toString(md.input().revision()),
                user.blockId());
        String toolBasis = toolMaterial.basisIds().getFirst();
        String userBasis = userMaterial.basisIds().getFirst();
        var correct = List.of(keyed("teaching.s03.feedback.correct"));
        var pair =
            TeachingPromptSupport.build(
                semanticBase,
                RULE_VERSION,
                "LOCATE",
                keyed("teaching.s03.question"),
                List.of(
                    new Option(
                        "toolSourceReceipt",
                        "teaching.choice.s03.toolSource",
                        List.of(),
                        List.of(toolMaterial.id()),
                        List.of(toolBasis)),
                    new Option(
                        "userText",
                        "teaching.choice.s03.userText",
                        List.of(),
                        List.of(userMaterial.id()),
                        List.of(userBasis))),
                "toolSourceReceipt",
                null,
                correct,
                Map.of("userText", List.of(keyed("teaching.s03.feedback.wrongUser"))),
                List.of(),
                correct,
                List.of(toolBasis));
        draft.plan = pair.plan();
        draft.guidedPrompt = pair.guided();
        draft.independentPrompt = pair.independent();
        out.add(draft.build());
      }
    }
  }

  /**
   * S03 的 HANDOFF 对象：用户选中一次交接时，必须看到发送材料的来源记录、接收尝试的实际输入块，以及两者 是否被真实来源行连接。旧运行没有来源行时只并列已授权材料并明确
   * UNBOUND，绝不拿同轮用户目标文字 或正文相似度补边。来源行仅证明输入块标注为依赖派生，不证明模型采纳、结果正确或下游取得工具权限。
   */
  static void addS03Handoffs(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    int handoffIndex = 0;
    for (var handoff : index.snapshot.handoffs()) {
      handoffIndex++;
      if (handoff == null
          || handoff.receiverAttempt() == null
          || handoff.receiverAttempt().isBlank()
          || handoff.senderAttempt() == null
          || handoff.senderAttempt().isBlank()
          || handoff.dependencyId() == null
          || handoff.dependencyId().isBlank()) continue;
      var handoffAction = index.handoffAction(handoffIndex, handoff);
      var branch = branchForAttempt(index, handoff.receiverAttempt());
      var handoffBasis =
          eventBasis(
              handoffAction,
              "handoff:" + handoff.receiverAttempt() + ":" + handoff.dependencyId(),
              "HANDOFF_DELIVERED",
              COVERAGE_COMPLETE);

      var originsByTarget = new LinkedHashMap<String, List<TeachingSnapshot.InputOriginFact>>();
      var toolOrigins = new ArrayList<TeachingSnapshot.InputOriginFact>();
      for (var origin : index.snapshot.inputOrigins()) {
        if (origin == null
            || !index.runId.equals(origin.runId())
            || origin.schemaVersion() != 1
            || (!"DERIVED_FROM".equals(origin.relationKind())
                && !"CONFLICT".equals(origin.relationKind()))
            || origin.revision() < 1
            || origin.inputOrdinal() < 0
            || origin.recordId() == null
            || origin.blockId() == null
            || !handoff.receiverAttempt().equals(origin.receiverAttemptId())
            || !handoff.dependencyId().equals(origin.dependencyNodeId())) continue;
        var rec = index.record(origin.recordId(), origin.revision());
        var block =
            rec == null ? null : index.block(rec.recordId(), rec.revision(), origin.blockId());
        if (rec == null
            || block == null
            || !handoff.receiverAttempt().equals(rec.attemptId())
            || !"USER".equals(block.role())
            || !"TEXT".equals(block.blockKind())) continue;
        if ("TOOL_EVIDENCE".equals(origin.fieldKind())) {
          // 工具引用独立成行，只证明装配资料携带回执身份，不进入文本结果派生对照。
          if ("TOOL_CALL".equals(origin.sourceKind())
              && origin.sourceExecutionId() != null
              && !origin.sourceExecutionId().isBlank()) toolOrigins.add(origin);
          continue;
        }
        if (!"RESULT".equals(origin.fieldKind()) && !"EVIDENCE".equals(origin.fieldKind()))
          continue;
        boolean textSource =
            "SYSTEM_CHECK".equals(origin.sourceKind())
                || ("WORKFLOW_ATTEMPT".equals(origin.sourceKind())
                    && handoff.senderAttempt().equals(origin.sourceExecutionId()));
        if (!textSource) continue;
        originsByTarget
            .computeIfAbsent(
                rec.recordId() + "#" + rec.revision() + "#" + block.blockId(),
                ignored -> new ArrayList<>())
            .add(origin);
      }
      toolOrigins.sort(Comparator.comparing(TeachingSnapshot.InputOriginFact::originKey));

      if (!originsByTarget.isEmpty()) {
        for (var entry : originsByTarget.entrySet()) {
          var origins = new ArrayList<>(entry.getValue());
          origins.sort(Comparator.comparing(TeachingSnapshot.InputOriginFact::originKey));
          var first = origins.getFirst();
          var rec = index.record(first.recordId(), first.revision());
          var block = index.block(rec.recordId(), rec.revision(), first.blockId());
          if (rec == null || block == null) continue;
          boolean hasConflict =
              origins.stream().anyMatch(o -> "CONFLICT".equals(o.relationKind()))
                  || toolOrigins.stream().anyMatch(o -> "CONFLICT".equals(o.relationKind()));
          var targetAction = index.modelAction(rec.sourceId(), rec.dispatchOrdinal());
          var keys = new String[origins.size() + 4];
          keys[0] = hasConflict ? "S03.handoffConflict" : "S03.handoffBound";
          keys[1] = handoffAction.actionId();
          keys[2] = rec.recordId();
          keys[3] = block.blockId();
          for (int i = 0; i < origins.size(); i++) keys[4 + i] = origins.get(i).originKey();
          var draft =
              new Draft(
                  "S03",
                  TeachingCodec.join(keys),
                  hasConflict ? "handoffInputOriginConflict" : "handoffBoundDerivedReceiverInput",
                  index.branch(rec),
                  handoffAction.actionId(),
                  32,
                  true,
                  true,
                  false,
                  null);
          draft.proof(
              hasConflict ? "handoffConflict" : "handoffDelivered",
              handoff.receiverAttempt(),
              handoff.senderAttempt(),
              handoff.dependencyId());
          draft.relation = hasConflict ? "CONFLICT" : "DERIVED_FROM";
          if (hasConflict) draft.dispatch = "UNKNOWN";
          draft.ready = true;
          draft.title =
              keyed(
                  hasConflict ? "teaching.s04.conflictTitle" : "teaching.s03.handoff.boundTitle");
          draft.principleKey = "teaching.s03.handoff.principle";
          draft.mechanismKeys.add("teaching.mechanism.s03");
          draft.addBase(handoffBasis);
          var targetActionId = targetAction.actionId();
          draft.relatedActionIds.add(targetActionId);
          var receiverMaterial =
              blockMaterial(
                  draft,
                  rec,
                  block,
                  targetAction,
                  hasConflict
                      ? "handoffConflictReceiverInput:" + block.blockId()
                      : "handoffReceiverInput:" + block.blockId(),
                  "teaching.s03.handoff.material.receiverInput",
                  "TEXT");
          for (var origin : origins) {
            draft.proof(
                hasConflict ? "handoffConflictingInputOrigin" : "handoffInputOrigin",
                origin.originKey(),
                origin.fieldKind(),
                origin.sourceKind(),
                origin.sourceExecutionId());
            var originBasis = handoffOriginBasis(handoffAction, origin);
            draft.addBase(originBasis);
            if (!"CONFLICT".equals(origin.relationKind())) {
              draft.facts.add(
                  new KeyedDto(
                      "teaching.s03.handoff.fact.resultDerived",
                      List.of(
                          new SlotDto(
                              "ordinal",
                              "COUNT",
                              Integer.toString(origin.inputOrdinal()),
                              List.of(originBasis.id())),
                          new SlotDto(
                              "field", "ENUM", origin.fieldKind(), List.of(originBasis.id())))));
            }
          }
          addHandoffSharedMaterials(draft, index, handoff, handoffBasis);
          addHandoffToolReferenceFacts(
              draft, index, handoff, handoffAction, handoffBasis, toolOrigins);
          if (hasConflict) {
            for (var origin : toolOrigins) {
              if ("CONFLICT".equals(origin.relationKind())) {
                draft.proof(
                    "handoffConflictingToolOrigin",
                    origin.originKey(),
                    origin.fieldKind(),
                    origin.sourceKind(),
                    origin.sourceExecutionId());
                draft.addBase(handoffOriginBasis(handoffAction, origin));
              }
            }
            draft.facts.add(keyed("teaching.s04.fact.conflict"));
            draft.limits.add(keyed("teaching.s04.limit.conflict"));
            draft.limits.add(keyed("teaching.s03.handoff.limit.inputReconstruction"));
          } else {
            draft.facts.add(keyed("teaching.s03.handoff.fact.bindingScope"));
            draft.limits.add(keyed("teaching.s03.handoff.limit.boundNotAdoption"));
            draft.limits.add(keyed("teaching.s03.handoff.limit.inputReconstruction"));
            draft.limits.add(keyed("teaching.s03.handoff.limit.senderPayloadDerived"));
          }
          if (receiverMaterial != null) out.add(draft.build());
        }
        continue;
      }

      boolean hasToolConflict =
          toolOrigins.stream().anyMatch(o -> "CONFLICT".equals(o.relationKind()));
      // 没有任何同接收尝试、同依赖、同块的来源行。可从受权快照并列材料，但不得推断传递。
      RecordView receiverRecord = null;
      BlockView receiverBlock = null;
      if (hasToolConflict) {
        for (var origin : toolOrigins) {
          if (!"CONFLICT".equals(origin.relationKind())) continue;
          var rec = index.record(origin.recordId(), origin.revision());
          var block =
              rec == null ? null : index.block(rec.recordId(), rec.revision(), origin.blockId());
          if (rec != null && block != null) {
            receiverRecord = rec;
            receiverBlock = block;
            break;
          }
        }
      }
      if (receiverBlock == null) {
        for (var rec : index.recordsInTrustedOrder) {
          if (!handoff.receiverAttempt().equals(rec.attemptId())
              || !"MODEL_CALL".equals(rec.sourceKind())
              || !"INPUT".equals(rec.direction())) continue;
          for (var block : index.blocks(rec.recordId(), rec.revision())) {
            if (!"USER".equals(block.role()) || !"TEXT".equals(block.blockKind())) continue;
            receiverRecord = rec;
            receiverBlock = block;
            break;
          }
          if (receiverBlock != null) break;
        }
      }
      boolean hasRecordedSource =
          handoff.sourceResult() != null && !handoff.sourceResult().isBlank();
      if (!hasToolConflict && !hasRecordedSource && receiverBlock == null) continue;
      var draft =
          new Draft(
              "S03",
              TeachingCodec.join(
                  hasToolConflict ? "S03.handoffToolConflict" : "S03.handoffUnbound",
                  handoffAction.actionId(),
                  handoff.receiverAttempt(),
                  handoff.dependencyId(),
                  handoff.acceptedAt() == null ? "" : handoff.acceptedAt()),
              hasToolConflict
                  ? "handoffToolOriginConflict"
                  : "handoffIndependentUnboundMaterials",
              branch,
              handoffAction.actionId(),
              32,
              true,
              receiverBlock != null && hasRecordedSource,
              false,
              null);
      draft.proof(
          hasToolConflict ? "handoffToolOriginConflict" : "handoffDeliveredWithoutBlockOrigin",
          handoff.receiverAttempt(),
          handoff.senderAttempt(),
          handoff.dependencyId());
      draft.relation = hasToolConflict ? "CONFLICT" : "UNBOUND";
      if (hasToolConflict) draft.dispatch = "UNKNOWN";
      draft.ready = true;
      draft.title =
          keyed(
              hasToolConflict
                  ? "teaching.s04.conflictTitle"
                  : "teaching.s03.handoff.unboundTitle");
      draft.principleKey = "teaching.s03.handoff.principle";
      draft.mechanismKeys.add("teaching.mechanism.s03");
      draft.addBase(handoffBasis);
      if (receiverBlock != null) {
        var targetAction =
            index.modelAction(receiverRecord.sourceId(), receiverRecord.dispatchOrdinal());
        draft.relatedActionIds.add(targetAction.actionId());
        blockMaterial(
            draft,
            receiverRecord,
            receiverBlock,
            targetAction,
            hasToolConflict
                ? "handoffConflictReceiverInput:" + receiverBlock.blockId()
                : "handoffUnboundReceiverInput:" + receiverBlock.blockId(),
            "teaching.s03.handoff.material.receiverUnbound",
            "TEXT");
        if (!hasToolConflict) {
          draft.facts.add(keyed("teaching.s03.handoff.fact.receiverUnbound"));
        }
      }
      addHandoffSharedMaterials(draft, index, handoff, handoffBasis);
      addHandoffToolReferenceFacts(draft, index, handoff, handoffAction, handoffBasis, toolOrigins);
      if (hasToolConflict) {
        for (var origin : toolOrigins) {
          if ("CONFLICT".equals(origin.relationKind())) {
            draft.proof(
                "handoffConflictingToolOrigin",
                origin.originKey(),
                origin.fieldKind(),
                origin.sourceKind(),
                origin.sourceExecutionId());
            draft.addBase(handoffOriginBasis(handoffAction, origin));
          }
        }
        draft.facts.add(keyed("teaching.s04.fact.conflict"));
        draft.limits.add(keyed("teaching.s04.limit.conflict"));
        draft.limits.add(keyed("teaching.s03.handoff.limit.inputReconstruction"));
      } else {
        draft.facts.add(keyed("teaching.s03.handoff.fact.unbound"));
        draft.limits.add(keyed("teaching.s03.handoff.limit.unbound"));
        draft.limits.add(keyed("teaching.s03.handoff.limit.inputReconstruction"));
      }
      if (!draft.materials.isEmpty()) out.add(draft.build());
    }
  }

  /** 已接受交接在来源记录里的文本是上游整理后可读的内容；另把发送尝试的一条实际模型文本块作为独立原文入口， 但不宣称后者就是交接字段的逐字全文。两处都只引用快照内已发布的受权记录。 */
  private static void addHandoffSharedMaterials(
      Draft draft, TeachingEvidenceIndex index, HandoffFact handoff, BasisDto handoffBasis) {
    String source = handoff.sourceResult();
    if (source != null && !source.isBlank()) {
      String preview = TeachingCodec.shortValue(source, 240);
      var material =
          new MaterialDto(
              draft.materialId("handoffRecordedSourceResult"),
              "ASSISTANT",
              keyed("teaching.s03.handoff.material.senderRecorded"),
              new KeyedDto(
                  "teaching.preview.excerpt",
                  List.of(new SlotDto("text", "TEXT", preview, List.of(handoffBasis.id())))),
              List.of(handoffBasis.id()),
              "TEXT");
      draft.addMaterial(material);
      draft.facts.add(keyed("teaching.s03.handoff.fact.senderRecorded"));
    }
    RecordView lastSenderOutput = null;
    BlockView lastSenderText = null;
    for (var rec : index.recordsInTrustedOrder) {
      if (!handoff.senderAttempt().equals(rec.attemptId())
          || !"MODEL_CALL".equals(rec.sourceKind())
          || !"OUTPUT".equals(rec.direction())) continue;
      for (var block : index.blocks(rec.recordId(), rec.revision())) {
        if (!"ASSISTANT".equals(block.role()) || !"TEXT".equals(block.blockKind())) continue;
        lastSenderOutput = rec;
        lastSenderText = block;
      }
    }
    if (lastSenderOutput != null) {
      var senderAction =
          index.modelAction(lastSenderOutput.sourceId(), lastSenderOutput.dispatchOrdinal());
      draft.relatedActionIds.add(senderAction.actionId());
      blockMaterial(
          draft,
          lastSenderOutput,
          lastSenderText,
          senderAction,
          "handoffSenderOutput:" + lastSenderText.blockId(),
          "teaching.s03.handoff.material.senderRaw",
          "TEXT");
      draft.facts.add(keyed("teaching.s03.handoff.fact.senderRawIndependent"));
      draft.limits.add(keyed("teaching.s03.handoff.limit.rawNotExactPayload"));
    }
  }

  /** 展示交接附带引用及输入来源行对引用的定位；二者都不能被说成接收方执行了工具。 */
  private static void addHandoffToolReferenceFacts(
      Draft draft,
      TeachingEvidenceIndex index,
      HandoffFact handoff,
      ActionRef handoffAction,
      BasisDto handoffBasis,
      List<TeachingSnapshot.InputOriginFact> toolOrigins) {
    var seen = new LinkedHashSet<String>();
    for (var evidence : handoff.toolEvidence()) {
      if (evidence == null || evidence.toolId() == null || !seen.add(evidence.toolId())) continue;
      String label = toolLabel(index, evidence.toolId(), evidence.kind());
      draft.facts.add(
          new KeyedDto(
              "teaching.s03.handoff.fact.toolReference",
              List.of(
                  new SlotDto("tool", "TEXT", label, List.of(handoffBasis.id())),
                  new SlotDto(
                      "version",
                      "VERSION",
                      Integer.toString(evidence.version()),
                      List.of(handoffBasis.id())))));
    }
    var seenLocated = new LinkedHashSet<String>();
    for (var origin : toolOrigins) {
      if ("CONFLICT".equals(origin.relationKind())) continue;
      if (origin.sourceExecutionId() == null || !seenLocated.add(origin.sourceExecutionId()))
        continue;
      String label = toolLabel(index, origin.sourceExecutionId(), null);
      var originBasis = handoffOriginBasis(handoffAction, origin);
      draft.addBase(originBasis);
      draft.facts.add(
          new KeyedDto(
              "teaching.s03.handoff.fact.toolReferenceLocated",
              List.of(new SlotDto("tool", "TEXT", label, List.of(originBasis.id())))));
    }
    if (seen.isEmpty() && toolOrigins.isEmpty()) {
      draft.facts.add(keyed("teaching.s03.handoff.fact.noToolReference"));
    } else if (!toolOrigins.isEmpty()) {
      draft.facts.add(keyed("teaching.s03.handoff.fact.referenceNotExecution"));
    }
  }

  private static String toolLabel(TeachingEvidenceIndex index, String toolId, String fallbackKind) {
    var tool = toolId == null ? null : index.tools.get(toolId);
    if (tool != null && tool.toolName() != null && !tool.toolName().isBlank())
      return tool.toolName();
    if (fallbackKind != null && !fallbackKind.isBlank()) return fallbackKind;
    return toolId == null ? "UNKNOWN" : toolId;
  }

  private static BasisDto handoffOriginBasis(
      ActionRef action, TeachingSnapshot.InputOriginFact origin) {
    return new BasisDto(
        "b_org_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.origin.v1",
                origin.originKey(),
                action.actionId(),
                Integer.toString(action.revision())),
        action.actionId(),
        action.revision(),
        action.scope(),
        "ORIGIN",
        origin.originKey(),
        null,
        null,
        "RELATION",
        origin.relationKind(),
        COVERAGE_COMPLETE);
  }

  private static String branchForAttempt(TeachingEvidenceIndex index, String attemptId) {
    for (var rec : index.recordsInTrustedOrder) {
      if (attemptId.equals(rec.attemptId())) return TeachingEvidenceIndex.branch(rec);
    }
    return "main";
  }
}
