package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.domain.StopCause;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** 终态与停止原因（T01）及纯文字保底边界（B01）教学规则。 */
final class TeachingOutcomeBoundaryRules {
  private TeachingOutcomeBoundaryRules() {}

  // ---------------------------------------------------------------------------------------------
  // T01 · 终态与直接绑定的停止原因
  // ---------------------------------------------------------------------------------------------

  static void addT01(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var run = index.snapshot.run();
    if (run.status().canCancel()) return;
    String status = run.status().name();
    StopCause cause = null;
    String rawCause = index.snapshot.stopCause();
    if (rawCause != null && !rawCause.isBlank()) {
      try {
        var candidate = StopCause.valueOf(rawCause);
        if (candidate.status() == run.status()) cause = candidate;
      } catch (IllegalArgumentException ignored) {
        // 非法或与状态不匹配的停止原因不作为直接原因，只保留状态。
      }
    }
    var action = index.outcomeAction();
    var statusBasis = eventBasis(action, "run.status", "RUN_STATUS", "COMPLETE");
    var draft =
        new Draft(
                "T01",
                TeachingCodec.join("T01", index.runId, status),
                "terminalStateAndBoundCause",
                "main",
                action.actionId(),
                0,
                false,
                false,
                false,
                null)
            .addBase(statusBasis);
    draft.proof("run", index.runId, status);
    draft.relatedActionIds.add(action.actionId());
    String titleKey = "teaching.t01.title." + status.toLowerCase(Locale.ROOT);
    List<SlotDto> titleSlots = List.of();
    var statusSlot = slot("status", "ENUM", status, List.of(statusBasis.id()));
    draft.title = keyed(titleKey, titleSlots.toArray(SlotDto[]::new));
    draft.facts.add(keyed("teaching.t01.fact.status", statusSlot));
    if (cause != null) {
      var causeBasis = eventBasis(action, "run.stopCause", "STOP_CAUSE", "COMPLETE");
      draft.addBase(causeBasis);
      draft.facts.add(
          keyed(
              "teaching.t01.fact.cause",
              slot("cause", "ENUM", cause.name(), List.of(causeBasis.id()))));
    } else {
      draft.limits.add(keyed("teaching.t01.limit.noCauseBound"));
    }
    boolean reviewOnly = cause == StopCause.USER_REVIEW || cause == StopCause.HUMAN_REVIEW_REQUIRED;
    // 只有与终态直接绑定的拒绝/失败/取消/限制原因获得最高顺位；正常完成与等待复核不压过待验证缺口。
    draft.priority = cause != null && !reviewOnly && !"COMPLETED".equals(status) ? 0 : 6;
    draft.targetDirect = cause != null && !reviewOnly;
    draft.ready = true;
    draft.proof("cause", cause == null ? "NONE" : cause.name());
    draft.limits.add(keyed("teaching.t01.limit.stopCauseScope"));
    draft.principleKey = "teaching.t01.principle";
    draft.mechanismKeys.add("teaching.mechanism.t01");
    out.add(draft.build());
  }

  // ---------------------------------------------------------------------------------------------
  // B01 · 只有文字时的保底：区分出现过的话与独立核实
  // ---------------------------------------------------------------------------------------------

  static void addB01(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var dispatches = dispatches(index);
    boolean anyDual = false;
    for (var md : dispatches) {
      if (md.ambiguous()) continue;
      BlockView user = md.input() == null ? null : lastUserText(index, md.input());
      BlockView assistant = md.output() == null ? null : firstAssistantText(index, md.output());
      if (user == null || assistant == null) continue;
      anyDual = true;
      out.add(b01Dual(index, md, user, assistant));
    }
    if (anyDual) return;
    for (var md : dispatches) {
      if (md.ambiguous()) continue;
      BlockView user = md.input() == null ? null : lastUserText(index, md.input());
      BlockView assistant = md.output() == null ? null : firstAssistantText(index, md.output());
      if (user == null && assistant == null) continue;
      var action = index.modelAction(md.callId(), md.ordinal());
      RecordView record = user != null ? md.input() : md.output();
      BlockView block = user != null ? user : assistant;
      String sideName = user != null ? "userText" : "assistantText";
      String subjectKey =
          TeachingCodec.join(
              "B01.single", index.runId, md.callId(), Integer.toString(md.ordinal()), sideName);
      var draft =
          new Draft(
              "B01",
              subjectKey,
              "singleTextMaterial",
              index.branch(record),
              action.actionId(),
              6,
              false,
              false,
              false,
              record.createdAt());
      draft.proof(
          "textBlock", record.recordId(), Integer.toString(record.revision()), block.blockId());
      draft.relatedActionIds.add(action.actionId());
      draft.relation = "NOT_APPLICABLE";
      draft.ready = false;
      draft.title = keyed("teaching.b01.singleTitle");
      blockMaterial(
          draft,
          record,
          block,
          action,
          sideName,
          "USER".equalsIgnoreCase(block.role())
              ? "teaching.material.userText"
              : "teaching.material.assistantText",
          "TEXT");
      draft.limits.add(keyed("teaching.b01.limit.singleSide"));
      draft.principleKey = "teaching.b01.principle";
      draft.mechanismKeys.add("teaching.mechanism.b01");
      out.add(draft.build());
      break;
    }
  }

  private static TeachingGenerator.Candidate b01Dual(
      TeachingEvidenceIndex index, Md md, BlockView user, BlockView assistant) {
    var action = index.modelAction(md.callId(), md.ordinal());
    String subjectKey =
        TeachingCodec.join("B01.dual", index.runId, md.callId(), Integer.toString(md.ordinal()));
    RecordView input = md.input();
    RecordView output = md.output();
    var draft =
        new Draft(
            "B01",
            subjectKey,
            "textMaterialsOnly",
            index.branch(input),
            action.actionId(),
            6,
            false,
            true,
            true,
            output.createdAt() != null ? output.createdAt() : input.createdAt());
    draft.proof("userBlock", input.recordId(), Integer.toString(input.revision()), user.blockId());
    draft.proof(
        "assistantBlock",
        output.recordId(),
        Integer.toString(output.revision()),
        assistant.blockId());
    draft.relatedActionIds.add(action.actionId());
    draft.relation = "NOT_APPLICABLE";
    draft.ready = true;
    draft.title = keyed("teaching.b01.title");
    var userMaterial =
        blockMaterial(draft, input, user, action, "userText", "teaching.material.userText", "TEXT");
    var assistantMaterial =
        blockMaterial(
            draft,
            output,
            assistant,
            action,
            "assistantText",
            "teaching.material.assistantText",
            "TEXT");
    draft.limits.add(keyed("teaching.b01.limit.textOnly"));
    draft.principleKey = "teaching.b01.principle";
    draft.mechanismKeys.add("teaching.mechanism.b01");
    String semanticBase =
        TeachingCodec.join(
            "prompt.B01.v1",
            subjectKey,
            input.recordId(),
            Integer.toString(input.revision()),
            user.blockId(),
            output.recordId(),
            Integer.toString(output.revision()),
            assistant.blockId());
    String userBasis = userMaterial.basisIds().getFirst();
    String assistantBasis = assistantMaterial.basisIds().getFirst();
    var correct = List.of(keyed("teaching.b01.feedback.insufficient"));
    var pair =
        TeachingPromptSupport.build(
            semanticBase,
            RULE_VERSION,
            "BOUNDARY",
            keyed("teaching.b01.question"),
            List.of(
                new Option("ENOUGH", "teaching.choice.enough", List.of(), List.of(), List.of()),
                new Option(
                    "INSUFFICIENT",
                    "teaching.choice.insufficient",
                    List.of(),
                    List.of(),
                    List.of())),
            "INSUFFICIENT",
            null,
            correct,
            Map.of("ENOUGH", List.of(keyed("teaching.b01.feedback.enoughWrong"))),
            List.of(),
            correct,
            List.of(userBasis, assistantBasis));
    draft.plan = pair.plan();
    draft.guidedPrompt = pair.guided();
    draft.independentPrompt = pair.independent();
    return draft.build();
  }
}
