package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.RoleBudget;
import dev.workbench.domain.StopCause;
import dev.workbench.domain.ToolKind;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 预算、费用与停止原因（S08）及子任务账本（S09）教学规则。 */
final class TeachingBudgetSubagentRules {
  private TeachingBudgetSubagentRules() {}

  // ---------------------------------------------------------------------------------------------
  // S08 · 预算/停止（只读运行快照已记录的设置、计数与 stopCause；不推算余额，不伪造费用）
  // ---------------------------------------------------------------------------------------------

  static void addS08(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var run = index.snapshot.run();
    if (run == null) return;
    String stop = index.snapshot.stopCause();
    var task = index.snapshot.task();
    Map<AgentRole, RoleBudget> roleBudgets =
        task == null || task.roleBudgets() == null ? Map.of() : task.roleBudgets();
    Map<ToolKind, Integer> toolBudgets =
        task == null || task.toolBudgets() == null ? Map.of() : task.toolBudgets();
    var costReservations = index.snapshot.costReservations();
    var costLimit = index.snapshot.costLimit();
    boolean hasCostLedger = costLimit != null || !costReservations.isEmpty();
    var checkpointRows = index.snapshot.checkpoints();
    boolean hasCheckpointRows = !checkpointRows.isEmpty();
    var recoveryEvents = index.snapshot.recoveryEvents();
    boolean hasRecoveryEvents = !recoveryEvents.isEmpty();
    boolean hasLimit =
        run.maxRounds() != null
            || run.maxTools() != null
            || run.maxPerTool() != null
            || run.maxReportedTokens() != null
            || run.maxSeconds() != null
            || run.maxAgentRounds() != null
            || run.maxAgentTools() != null
            || run.maxIdenticalTools() != null
            || !roleBudgets.isEmpty()
            || !toolBudgets.isEmpty()
            || hasCostLedger
            || hasCheckpointRows;
    if (!hasLimit && (stop == null || stop.isBlank())) return;
    // 预算/停机是运行级事实。已经结束的运行有真实终点可承载全部运行级事实；进行中的运行尚无终点动作，
    // 只能借用已真实存在的一条动作作为展示位置（不把它说成触发者）；连展示动作都没有时，不出无锚点的卡。
    var anchor = s08Anchor(index);
    if (anchor == null) return;
    String basisId =
        "b_s08_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.s08.v1",
                index.runId,
                run.status().name(),
                stop == null ? "" : stop);
    var basis =
        new BasisDto(
            basisId,
            anchor.actionId(),
            anchor.revision(),
            anchor.scope(),
            "RUN_LIMITS",
            "run:" + index.runId + ":limits",
            null,
            null,
            "ACTION",
            "RUN_SNAPSHOT",
            COVERAGE_COMPLETE);
    var draft =
        new Draft(
            "S08",
            TeachingCodec.join(
                "S08",
                "v1",
                index.runId,
                run.status().name(),
                stop == null ? "" : stop,
                run.rounds() + "",
                run.tools() + ""),
            "recordedRunLimitsAndStopCause",
            TeachingEvidenceIndex.branch(anchor.scope()),
            anchor.actionId(),
            6,
            false,
            false,
            false,
            null);
    draft.relatedActionIds.add(anchor.actionId());
    draft.addBase(basis);
    draft.relation = "OBSERVED";
    draft.dispatch = "UNKNOWN";
    draft.principleKey = "teaching.s08.principle";
    draft.mechanismKeys.add("teaching.mechanism.s08");
    draft.occurrenceIds.add("occ_s08_" + index.runId);
    draft.title = keyed("teaching.s08.title.recordedLimits");
    draft.limits.add(keyed("teaching.s08.limit.noRemaining"));
    draft.facts.add(
        keyed(
            "teaching.s08.fact.runStatus",
            slot("status", "ENUM", run.status().name(), List.of(basisId))));
    if (run.maxRounds() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxRounds",
              slot("used", "COUNT", Integer.toString(run.rounds()), List.of(basisId)),
              slot("max", "COUNT", Integer.toString(run.maxRounds()), List.of(basisId))));
    }
    if (run.maxTools() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxTools",
              slot("used", "COUNT", Integer.toString(run.tools()), List.of(basisId)),
              slot("max", "COUNT", Integer.toString(run.maxTools()), List.of(basisId))));
    }
    if (run.maxPerTool() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxPerTool",
              slot("max", "COUNT", Integer.toString(run.maxPerTool()), List.of(basisId))));
    }
    if (run.maxReportedTokens() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxReportedTokens",
              slot("max", "COUNT", Long.toString(run.maxReportedTokens()), List.of(basisId))));
    }
    if (run.maxSeconds() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxSeconds",
              slot("max", "COUNT", Integer.toString(run.maxSeconds()), List.of(basisId)),
              slot("elapsedMs", "COUNT", Long.toString(run.elapsedMs()), List.of(basisId))));
    }
    if (run.maxAgentRounds() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxAgentRounds",
              slot("max", "COUNT", Integer.toString(run.maxAgentRounds()), List.of(basisId))));
    }
    if (run.maxAgentTools() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxAgentTools",
              slot("max", "COUNT", Integer.toString(run.maxAgentTools()), List.of(basisId))));
    }
    if (run.maxIdenticalTools() != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.maxIdenticalTools",
              slot("max", "COUNT", Integer.toString(run.maxIdenticalTools()), List.of(basisId))));
    }
    if (!roleBudgets.isEmpty()) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.roleBudgets",
              slot("budgets", "TEXT", s08RoleBudgets(roleBudgets), List.of(basisId))));
    }
    if (!toolBudgets.isEmpty()) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.toolBudgets",
              slot("budgets", "TEXT", s08ToolBudgets(toolBudgets), List.of(basisId))));
    }
    if (costLimit != null) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.costLimitCumulative",
              slot("max", "COUNT", Long.toString(costLimit.maxCostMicros()), List.of(basisId)),
              slot(
                  "reserved", "COUNT", Long.toString(costLimit.reservedMicros()), List.of(basisId)),
              slot("settled", "COUNT", Long.toString(costLimit.settledMicros()), List.of(basisId)),
              slot(
                  "unknownCalls",
                  "COUNT",
                  Integer.toString(costLimit.unknownCalls()),
                  List.of(basisId)),
              slot(
                  "overage", "COUNT", Long.toString(costLimit.overageMicros()), List.of(basisId))));
    }
    if (costReservations.isEmpty()) {
      if (hasCostLedger) draft.facts.add(keyed("teaching.s08.fact.costReservationRowsAbsent"));
    } else {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.costReservationRowsCount",
              slot("count", "COUNT", Integer.toString(costReservations.size()), List.of(basisId))));
      int reservationOrdinal = 0;
      for (var reservation : costReservations) {
        reservationOrdinal++;
        String reservationStatus =
            reservation.status() == null || reservation.status().isBlank()
                ? "UNKNOWN"
                : reservation.status();
        draft.facts.add(
            keyed(
                "teaching.s08.fact.costReservationRow",
                slot("ordinal", "COUNT", Integer.toString(reservationOrdinal), List.of(basisId)),
                slot("status", "ENUM", reservationStatus, List.of(basisId)),
                slot(
                    "reserved",
                    "COUNT",
                    Long.toString(reservation.reservedMicros()),
                    List.of(basisId)),
                slot(
                    "settled",
                    "COUNT",
                    reservation.settledMicros() == null
                        ? "UNKNOWN"
                        : Long.toString(reservation.settledMicros()),
                    List.of(basisId)),
                slot(
                    "overBudget",
                    "COUNT",
                    Long.toString(reservation.overBudgetMicros()),
                    List.of(basisId))));
      }
    }
    if (hasCheckpointRows) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.checkpointsSavedCount",
              slot("count", "COUNT", Integer.toString(checkpointRows.size()), List.of(basisId))));
      int checkpointOrdinal = 0;
      for (var checkpoint : checkpointRows) {
        checkpointOrdinal++;
        draft.facts.add(
            keyed(
                "teaching.s08.fact.checkpointSavedRow",
                slot("ordinal", "COUNT", Integer.toString(checkpointOrdinal), List.of(basisId)),
                slot(
                    "stage",
                    "ENUM",
                    checkpoint.stage() == null || checkpoint.stage().isBlank()
                        ? "UNKNOWN"
                        : checkpoint.stage(),
                    List.of(basisId)),
                slot(
                    "engine",
                    "ENUM",
                    checkpoint.engine() == null || checkpoint.engine().isBlank()
                        ? "UNKNOWN"
                        : checkpoint.engine(),
                    List.of(basisId)),
                slot(
                    "version",
                    "COUNT",
                    checkpoint.version() == null
                        ? "UNKNOWN"
                        : Integer.toString(checkpoint.version()),
                    List.of(basisId)),
                slot(
                    "rounds",
                    "COUNT",
                    checkpoint.rounds() == null ? "UNKNOWN" : Integer.toString(checkpoint.rounds()),
                    List.of(basisId)),
                slot(
                    "tools",
                    "COUNT",
                    checkpoint.tools() == null ? "UNKNOWN" : Integer.toString(checkpoint.tools()),
                    List.of(basisId)),
                slot(
                    "elapsedMs",
                    "COUNT",
                    checkpoint.elapsedMs() == null
                        ? "UNKNOWN"
                        : Long.toString(checkpoint.elapsedMs()),
                    List.of(basisId))));
      }
    }
    if (hasRecoveryEvents) {
      int savedEvents = 0;
      int skippedEvents = 0;
      int resumedEvents = 0;
      int recoveryStartedEvents = 0;
      for (var event : recoveryEvents) {
        switch (event.eventType() == null ? "" : event.eventType()) {
          case "CHECKPOINT_SAVED" -> savedEvents++;
          case "CHECKPOINT_SKIPPED" -> skippedEvents++;
          case "RESUMED" -> resumedEvents++;
          case "RECOVERY_STARTED" -> recoveryStartedEvents++;
          default -> {}
        }
      }
      draft.facts.add(
          keyed(
              "teaching.s08.fact.recoveryEventCounts",
              slot("savedEvents", "COUNT", Integer.toString(savedEvents), List.of(basisId)),
              slot("skippedEvents", "COUNT", Integer.toString(skippedEvents), List.of(basisId)),
              slot("resumedEvents", "COUNT", Integer.toString(resumedEvents), List.of(basisId)),
              slot(
                  "recoveryStartedEvents",
                  "COUNT",
                  Integer.toString(recoveryStartedEvents),
                  List.of(basisId)),
              slot(
                  "savedCheckpointRows",
                  "COUNT",
                  Integer.toString(checkpointRows.size()),
                  List.of(basisId))));
      if (hasRecoveryEvents) {
        draft.facts.add(keyed("teaching.s08.fact.recoveryEventsBoundary"));
        int eventOrdinal = 0;
        for (var event : recoveryEvents) {
          eventOrdinal++;
          String eventType =
              event.eventType() == null || event.eventType().isBlank()
                  ? "UNKNOWN"
                  : event.eventType();
          String reason =
              event.reasonCode() == null || event.reasonCode().isBlank()
                  ? "NOT_RECORDED"
                  : event.reasonCode();
          String sequence = event.runSeq() == null ? "NOT_RECORDED" : Long.toString(event.runSeq());
          draft.facts.add(
              keyed(
                  "teaching.s08.fact.recoveryEventRow",
                  slot("ordinal", "COUNT", Integer.toString(eventOrdinal), List.of(basisId)),
                  slot("eventType", "ENUM", eventType, List.of(basisId)),
                  slot("runSeq", "COUNT", sequence, List.of(basisId)),
                  slot("reasonCode", "ENUM", reason, List.of(basisId))));
        }
      }
    }
    if (stop != null && !stop.isBlank()) {
      draft.facts.add(
          keyed(
              "teaching.s08.fact.stopCauseRecorded",
              slot("cause", "ENUM", stop, List.of(basisId))));
    } else {
      draft.facts.add(keyed("teaching.s08.fact.stopCauseMissing"));
    }
    if (!hasCostLedger && !hasCheckpointRows && !hasRecoveryEvents) {
      draft.facts.add(keyed("teaching.s08.fact.noCostOrCheckpointEvidence"));
      draft.limits.add(keyed("teaching.s08.limit.noReservationOrCheckpoint"));
    } else {
      if (hasCostLedger) {
        draft.facts.add(keyed("teaching.s08.fact.costLedgerBoundary"));
        draft.limits.add(keyed("teaching.s08.limit.costLedgerNotRemaining"));
      } else {
        draft.facts.add(keyed("teaching.s08.fact.noCostLedgerEvidence"));
        draft.limits.add(keyed("teaching.s08.limit.noCostLedger"));
      }
      if (hasCheckpointRows) {
        draft.facts.add(keyed("teaching.s08.fact.checkpointSavedBoundary"));
        draft.limits.add(keyed("teaching.s08.limit.checkpointRecoveryNotProven"));
      }
      if (hasRecoveryEvents) {
        draft.limits.add(keyed("teaching.s08.limit.recoveryEventNotProof"));
      }
      if (!hasCheckpointRows && !hasRecoveryEvents) {
        draft.limits.add(keyed("teaching.s08.limit.checkpointRecoveryMissing"));
      } else {
        // 已读到任一种相关证据：不再声称完全未加载，具体未证明内容由以上边界给出。
      }
    }
    draft.ready = true;
    out.add(draft.build());
  }

  private static ActionRef s08Anchor(TeachingEvidenceIndex index) {
    var run = index.snapshot.run();
    if (!run.status().canCancel()) return index.outcomeAction();
    for (var model : index.models) {
      if (model != null && model.id() != null && !model.id().isBlank()) {
        return index.modelAction(model.id(), 0);
      }
    }
    for (var node : index.snapshot.planNodes()) {
      if (node == null || node.nodeId() == null || node.nodeId().isBlank()) continue;
      if (node.startedAt() != null || node.finishedAt() != null) return index.nodeAction(node);
    }
    return null;
  }

  private static String s08RoleBudgets(Map<AgentRole, RoleBudget> budgets) {
    var entries = new ArrayList<>(budgets.entrySet());
    entries.sort(Comparator.comparing(entry -> entry.getKey().name()));
    var text = new StringBuilder();
    for (var entry : entries) {
      if (!text.isEmpty()) text.append(", ");
      var limit = entry.getValue();
      text.append(entry.getKey().name()).append('(');
      boolean first = true;
      if (limit.maxModelCalls() != null) {
        text.append("maxModelCalls=").append(limit.maxModelCalls());
        first = false;
      }
      if (limit.maxToolCalls() != null) {
        if (!first) text.append(", ");
        text.append("maxToolCalls=").append(limit.maxToolCalls());
      }
      text.append(')');
    }
    return text.toString();
  }

  private static String s08ToolBudgets(Map<ToolKind, Integer> budgets) {
    var entries = new ArrayList<>(budgets.entrySet());
    entries.sort(Comparator.comparing(entry -> entry.getKey().name()));
    var text = new StringBuilder();
    for (var entry : entries) {
      if (!text.isEmpty()) text.append(", ");
      text.append(entry.getKey().name()).append('=').append(entry.getValue());
    }
    return text.toString();
  }

  // ---------------------------------------------------------------------------------------------
  // S09 · 子任务（只投影真实 subagent_ledger 行；不声明结果被主任务采用或授权继承细节）
  // ---------------------------------------------------------------------------------------------

  static void addS09(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var ledger = index.snapshot.subagentLedger();
    if (ledger == null || ledger.isEmpty()) return;
    int ordinal = 0;
    for (var entry : ledger) {
      if (entry == null || entry.id() == null || entry.id().isBlank()) continue;
      ordinal++;
      // 账本明确记录了派发父节点（旧数据可能回落为父实例标识）。优先唯一定位真实计划节点；节点不唯一时
      // 只能回到确实属于该父实例的模型调用。仍不能解析时，已终止运行记在终点，进行中宁可不生成错误关联。
      var anchor = s09ParentAnchor(index, entry.parentNodeId());
      if (anchor == null) continue;
      String basisId =
          "b_s09_"
              + TeachingCodec.shortHash(
                  24,
                  "teaching.basis.s09.v1",
                  index.runId,
                  entry.id(),
                  entry.subagentCallId() == null ? "" : entry.subagentCallId(),
                  entry.status() == null ? "" : entry.status());
      var basis =
          new BasisDto(
              basisId,
              anchor.actionId(),
              anchor.revision(),
              anchor.scope(),
              "SUBAGENT_LEDGER",
              "subagent:" + entry.id(),
              null,
              null,
              "ACTION",
              "SUBAGENT_LEDGER_ROW",
              COVERAGE_COMPLETE);
      var draft =
          new Draft(
              "S09",
              TeachingCodec.join(
                  "S09",
                  "v1",
                  index.runId,
                  entry.id(),
                  entry.subagentCallId() == null ? "" : entry.subagentCallId(),
                  entry.status() == null ? "" : entry.status()),
              "subagentLedgerRecorded",
              TeachingEvidenceIndex.branch(anchor.scope()),
              anchor.actionId(),
              5 + Math.min(ordinal - 1, 2),
              false,
              false,
              false,
              entry.createdAt());
      draft.relatedActionIds.add(anchor.actionId());
      draft.addBase(basis);
      draft.relation = "OBSERVED";
      draft.dispatch = "UNKNOWN";
      draft.principleKey = "teaching.s09.principle";
      draft.mechanismKeys.add("teaching.mechanism.s09");
      draft.occurrenceIds.add("occ_sub_" + entry.id());
      draft.title =
          keyed(
              "teaching.s09.title.ledgerRow",
              slot(
                  "call",
                  "TEXT",
                  entry.subagentCallId() == null ? "UNKNOWN" : entry.subagentCallId(),
                  List.of(basisId)));
      draft.facts.add(
          keyed(
              "teaching.s09.fact.subagentCall",
              slot(
                  "call",
                  "TEXT",
                  entry.subagentCallId() == null ? "UNKNOWN" : entry.subagentCallId(),
                  List.of(basisId))));
      if (entry.purpose() != null && !entry.purpose().isBlank()) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.purpose",
                slot("purpose", "TEXT", entry.purpose(), List.of(basisId))));
      } else {
        draft.facts.add(keyed("teaching.s09.fact.purposeMissing"));
      }
      draft.facts.add(
          keyed(
              "teaching.s09.fact.status",
              slot(
                  "status",
                  "ENUM",
                  entry.status() == null ? "UNKNOWN" : entry.status(),
                  List.of(basisId))));
      draft.facts.add(
          keyed(
              "teaching.s09.fact.depth",
              slot("depth", "COUNT", Integer.toString(entry.depth()), List.of(basisId))));
      draft.facts.add(
          keyed(
              "teaching.s09.fact.toolCalls",
              slot("count", "COUNT", Integer.toString(entry.toolCalls()), List.of(basisId))));
      if (entry.parentSavedTokensEst() != null) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.parentSavedEstimate",
                slot(
                    "tokens",
                    "COUNT",
                    Integer.toString(entry.parentSavedTokensEst()),
                    List.of(basisId))));
      }
      if (entry.subagentInputTokens() != null || entry.subagentOutputTokens() != null) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.subagentTokens",
                slot(
                    "input",
                    "COUNT",
                    entry.subagentInputTokens() == null
                        ? "UNKNOWN"
                        : Integer.toString(entry.subagentInputTokens()),
                    List.of(basisId)),
                slot(
                    "output",
                    "COUNT",
                    entry.subagentOutputTokens() == null
                        ? "UNKNOWN"
                        : Integer.toString(entry.subagentOutputTokens()),
                    List.of(basisId))));
      }
      if (entry.subagentCostMicros() != null) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.subagentCost",
                slot(
                    "micros",
                    "COUNT",
                    Long.toString(entry.subagentCostMicros()),
                    List.of(basisId))));
      }
      draft.facts.add(keyed("teaching.s09.fact.reliabilityBoundary"));
      var audit = findSubagentAudit(index, entry);
      boolean hasGrantAudit =
          audit != null
              && audit.grantedToolsJson() != null
              && !audit.grantedToolsJson().isBlank();
      boolean hasExcerptAudit =
          audit != null
              && ((audit.inputExcerpt() != null && !audit.inputExcerpt().isBlank())
                  || (audit.outputExcerpt() != null && !audit.outputExcerpt().isBlank()));
      if (hasGrantAudit) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.grantedTools",
                slot("tools", "TEXT", audit.grantedToolsJson(), List.of(basisId))));
      }
      if (audit != null && audit.inputExcerpt() != null && !audit.inputExcerpt().isBlank()) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.inputExcerpt",
                slot("excerpt", "TEXT", audit.inputExcerpt(), List.of(basisId))));
      }
      if (audit != null && audit.outputExcerpt() != null && !audit.outputExcerpt().isBlank()) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.outputExcerpt",
                slot("excerpt", "TEXT", audit.outputExcerpt(), List.of(basisId))));
      }
      String adoptionRef = verifiedSubagentAdoptionRef(index, entry.subagentCallId());
      if (adoptionRef != null) {
        draft.facts.add(
            keyed(
                "teaching.s09.fact.parentAdoptionObserved",
                slot("ref", "TEXT", adoptionRef, List.of(basisId))));
      } else {
        draft.facts.add(keyed("teaching.s09.fact.parentAdoptionUnverified"));
      }
      if (!hasExcerptAudit) draft.limits.add(keyed("teaching.s09.limit.noInputOrReturn"));
      if (!hasGrantAudit) draft.limits.add(keyed("teaching.s09.limit.noGrantInheritance"));
      if (adoptionRef == null) draft.limits.add(keyed("teaching.s09.limit.successNotAdoption"));
      var options =
          List.of(
              new Option(
                  "LEDGER_ONLY", "teaching.s09.choice.ledgerOnly", List.of(), List.of(), List.of()),
              new Option(
                  "SUCCESS_MEANS_ADOPTED",
                  "teaching.s09.choice.successMeansAdopted",
                  List.of(),
                  List.of(),
                  List.of()),
              new Option(
                  "PURPOSE_IS_MOTIVE",
                  "teaching.s09.choice.purposeIsMotive",
                  List.of(),
                  List.of(),
                  List.of()));
      var correct = List.of(keyed("teaching.s09.feedback.ledgerOnlyCorrect"));
      var wrong = new LinkedHashMap<String, List<KeyedDto>>();
      for (var key : List.of("SUCCESS_MEANS_ADOPTED", "PURPOSE_IS_MOTIVE")) {
        wrong.put(key, List.of(keyed("teaching.s09.feedback.ledgerOnlyWrong")));
      }
      var pair =
          TeachingPromptSupport.build(
              TeachingCodec.join("prompt.S09.v1", index.runId, entry.id()),
              RULE_VERSION,
              "LOCATE",
              keyed("teaching.s09.question.whatLedgerProves"),
              options,
              "LEDGER_ONLY",
              null,
              correct,
              wrong,
              List.of(),
              correct,
              List.of(basisId));
      draft.plan = pair.plan();
      draft.guidedPrompt = pair.guided();
      draft.independentPrompt = pair.independent();
      draft.ready = true;
      out.add(draft.build());
    }
  }

  private static dev.workbench.store.TeachingSnapshot.SubagentDelegationAuditFact
      findSubagentAudit(TeachingEvidenceIndex index, dev.workbench.store.SubagentLedgerStore.Entry entry) {
    var audits = index.snapshot.subagentAudits();
    if (audits == null || audits.isEmpty() || entry == null) return null;
    for (var audit : audits) {
      if (audit == null) continue;
      if (entry.id() != null && entry.id().equals(audit.subagentLedgerId())) return audit;
    }
    for (var audit : audits) {
      if (audit == null) continue;
      if (entry.subagentCallId() != null
          && !entry.subagentCallId().isBlank()
          && entry.subagentCallId().equals(audit.subagentCallId())) {
        return audit;
      }
    }
    return null;
  }

  /**
   * 仅基于已验证的证据块与证据链接判断子任务回执是否真正流入父模型输入；绝不靠正文相似度猜测采纳。
   */
  private static String verifiedSubagentAdoptionRef(
      TeachingEvidenceIndex index, String subagentCallId) {
    if (subagentCallId == null || subagentCallId.isBlank()) return null;
    for (var rec : index.recordsInTrustedOrder) {
      if (!"MODEL_CALL".equals(rec.sourceKind()) || !"INPUT".equals(rec.direction())) continue;
      for (var block : index.blocks(rec.recordId(), rec.revision())) {
        if ("TOOL_RESULT".equals(block.blockKind())
            && subagentCallId.equals(block.sourceToolCallId())) {
          return rec.recordId() + "#" + block.blockId();
        }
      }
    }
    for (var link : index.validLinks) {
      var src = index.record(link.fromRecordId(), link.fromRevision());
      var dst = index.record(link.toRecordId(), link.toRevision());
      if (src != null
          && dst != null
          && "TOOL_CALL".equals(src.sourceKind())
          && subagentCallId.equals(src.sourceId())
          && "MODEL_CALL".equals(dst.sourceKind())
          && "INPUT".equals(dst.direction())
          && link.toBlockId() != null) {
        return dst.recordId() + "#" + link.toBlockId();
      }
    }
    return null;
  }

  private static ActionRef s09ParentAnchor(TeachingEvidenceIndex index, String parentNodeId) {
    if (parentNodeId == null || parentNodeId.isBlank()) return index.outcomeAction();
    var nodes = index.snapshot.planNodes();
    for (var node : nodes) {
      if (node != null && parentNodeId.equals(node.nodeId())) return index.nodeAction(node);
    }
    var legacyMatches =
        nodes.stream().filter(node -> node != null && parentNodeId.equals(node.agentId())).toList();
    // 仅有父实例标识的旧账本只有在当前运行该实例唯一对应一个计划节点时才可定位；多节点共用/重放时不猜。
    if (legacyMatches.size() == 1) return index.nodeAction(legacyMatches.getFirst());
    var parentModels =
        index.models.stream()
            .filter(
                model ->
                    model != null
                        && model.id() != null
                        && !model.id().isBlank()
                        && parentNodeId.equals(model.agentId()))
            .toList();
    if (!parentModels.isEmpty()) return index.modelAction(parentModels.getFirst().id(), 0);
    // 已终止的运行有真实运行终点可承载“来源未能唯一解析”的账本事实；进行中的运行若连同实例模型记录也不存在，
    // 则暂不能给出可信的可达动作，宁可不生成关联也不把某条无关调用冒充派发者。
    return index.snapshot.run().status().canCancel() ? null : index.outcomeAction();
  }
}
