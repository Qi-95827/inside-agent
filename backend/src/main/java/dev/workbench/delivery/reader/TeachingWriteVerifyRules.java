package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.delivery.reader.TeachingRules.WriteObservation;
import dev.workbench.delivery.reader.TeachingRules.WriteSummary;
import dev.workbench.framework.trace.GlassboxModels.ToolCallTrace;
import dev.workbench.persistence.repository.view.ToolData;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** 写入变化（W01）与目标版本验证边界（V01）教学规则。 */
final class TeachingWriteVerifyRules {
  private TeachingWriteVerifyRules() {}

  static void addWriteAndVerify(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var groups = writeGroups(index);
    addW01(index, out, groups);
    addV01(index, out, groups);
  }

  // ---------------------------------------------------------------------------------------------
  // W01 / V01 · 写入、实际变化与目标版本验证缺口
  // ---------------------------------------------------------------------------------------------

  private record WriteProbe(
      ToolData tool,
      ActionRef action,
      String branch,
      String resource,
      boolean successful,
      boolean atomicCommit,
      boolean conflict,
      boolean comparable,
      String before,
      String after,
      String readback,
      boolean hasPostWriteCheck) {}

  private record WriteGroup(String branch, List<WriteProbe> members, WriteSummary summary) {}

  private static List<WriteProbe> analyzeWriteProbes(TeachingEvidenceIndex index) {
    var probes = new ArrayList<WriteProbe>();
    for (var tool : index.tools.values()) {
      if (index.ambiguousToolIds.contains(tool.id())) continue;
      if (!"WRITE".equals(TeachingProjection.effect(tool.toolName()))) continue;
      var action = index.toolAction(tool.id());
      var checks = index.gatewayChecksByTool.getOrDefault(tool.id(), List.of());
      var trace =
          new ToolCallTrace(
              null,
              checks,
              null,
              false,
              tool.modelCallId(),
              tool.providerToolCallId(),
              tool.requestRef());
      boolean completed = "COMPLETED".equals(tool.status());
      Map<String, Object> facts = TeachingProjection.writeFacts(trace, completed);
      var commit = TeachingProjection.unique(trace, "ATOMIC_WRITE_COMMIT");
      boolean atomic =
          completed
              && commit != null
              && "PASS".equals(commit.status())
              && commit.evidence() != null
              && Boolean.TRUE.equals(commit.evidence().get("atomicReplace"));
      boolean conflict = Boolean.TRUE.equals(facts.get("conflictingEvidence"));
      String before = facts.get("before") instanceof String s ? s : null;
      String after = facts.get("after") instanceof String s ? s : null;
      boolean comparable = before != null && after != null && !conflict;
      String readback = facts.get("readback") instanceof String s ? s : null;
      boolean postWriteCheck = TeachingProjection.unique(trace, "POST_WRITE_VERIFY") != null;
      String resource = null;
      if (commit != null && commit.evidence() != null) {
        Object path = commit.evidence().get("targetPath");
        if (path instanceof String s && !s.isBlank()) resource = s;
      }
      probes.add(
          new WriteProbe(
              tool,
              action,
              TeachingEvidenceIndex.branch(action.scope()),
              resource,
              completed,
              atomic,
              conflict,
              comparable,
              before,
              after,
              readback,
              postWriteCheck));
    }
    return probes;
  }

  private static List<WriteGroup> writeGroups(TeachingEvidenceIndex index) {
    var probes = analyzeWriteProbes(index);
    var grouped = new LinkedHashMap<String, List<WriteProbe>>();
    for (var probe : probes) {
      // 资源身份缺失时按执行拆开，绝不把未知资源跨执行混算。
      String resourceKey =
          probe.resource() == null ? "\u0000unknown:" + probe.tool().id() : probe.resource();
      String key = TeachingCodec.join("group", probe.branch(), resourceKey);
      grouped.computeIfAbsent(key, k -> new ArrayList<>()).add(probe);
    }
    var result = new ArrayList<WriteGroup>();
    var order =
        Comparator.comparing(
                (WriteProbe p) -> p.tool().createdAt() == null ? "\uffff" : p.tool().createdAt(),
                TeachingRules::compareUtf8)
            .thenComparing(
                p -> p.tool().id() == null ? "" : p.tool().id(), TeachingRules::compareUtf8);
    for (var members : grouped.values()) {
      members.sort(order);
      var observations = new ArrayList<WriteObservation>();
      for (var probe : members) {
        observations.add(
            new WriteObservation(
                probe.tool().id(),
                probe.successful(),
                probe.atomicCommit(),
                probe.comparable(),
                probe.before(),
                probe.after(),
                probe.conflict()));
      }
      result.add(
          new WriteGroup(
              members.getFirst().branch(),
              List.copyOf(members),
              TeachingRules.summarizeWrites(observations)));
    }
    return result;
  }

  private static List<WriteProbe> activeWrites(WriteGroup group, WriteSummary summary) {
    var byExecution = new HashMap<String, WriteProbe>();
    for (var probe : group.members()) byExecution.put(probe.tool().id(), probe);
    var ordered = new ArrayList<WriteProbe>();
    for (var write : summary.distinctWrites()) {
      if (!write.successful() || !write.atomicCommit()) continue;
      var probe = byExecution.get(write.executionId());
      if (probe != null) ordered.add(probe);
    }
    return ordered;
  }

  private static void addW01(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out, List<WriteGroup> groups) {
    for (var group : groups) {
      var summary = group.summary();
      var active = activeWrites(group, summary);
      if (summary.successful() == 0 || active.isEmpty()) continue;
      boolean conflict =
          summary.distinctWrites().stream()
              .anyMatch(w -> w.successful() && w.atomicCommit() && w.conflicted());
      var activeIds = new ArrayList<String>();
      for (var probe : active) activeIds.add(probe.tool().id());
      var sortedIds = new ArrayList<>(activeIds);
      sortedIds.sort(TeachingRules::compareUtf8);
      String[] proof = new String[sortedIds.size() + 2];
      proof[0] = "W01";
      proof[1] = index.runId;
      System.arraycopy(sortedIds.toArray(String[]::new), 0, proof, 2, sortedIds.size());
      String subjectKey = TeachingCodec.join(proof);
      var latest = active.getLast();
      var outcomeAction = index.outcomeAction();
      var draft =
          new Draft(
              "W01",
              subjectKey,
              "atomicWritesByExecution",
              group.branch(),
              latest.action().actionId(),
              3,
              false,
              active.size() > 1,
              summary.changed() > 0 || summary.same() > 0,
              active.getFirst().tool().createdAt());
      for (var id : sortedIds) draft.proof("writeExecution", id);
      for (var probe : active) {
        draft.relatedActionIds.add(probe.action().actionId());
        var basis = checkBasis(probe.action(), "ATOMIC_WRITE_COMMIT");
        draft.addBase(basis);
      }
      draft.relatedActionIds.add(outcomeAction.actionId());
      var writeBasisByExecution = new HashMap<String, String>();
      for (var probe : active) {
        String basisId = checkBasis(probe.action(), "ATOMIC_WRITE_COMMIT").id();
        writeBasisByExecution.put(probe.tool().id(), basisId);
        KeyedDto preview = null;
        if (probe.comparable() && !probe.conflict()) {
          preview =
              keyed(
                  "teaching.preview.writeDigests",
                  slot(
                      "before",
                      "VERSION",
                      TeachingCodec.digestPrefix(probe.before(), 12),
                      List.of(basisId)),
                  slot(
                      "after",
                      "VERSION",
                      TeachingCodec.digestPrefix(probe.after(), 12),
                      List.of(basisId)));
        }
        var material =
            new MaterialDto(
                draft.materialId("write:" + probe.tool().id()),
                "TOOL",
                keyed("teaching.material.write"),
                preview,
                List.of(basisId),
                "ACTION");
        draft.addMaterial(material);
      }
      if (latest.comparable() && !latest.conflict()) {
        attachWriteDiffMaterials(
            draft, index, latest.tool(), latest.action(), latest.before(), latest.resource());
      }
      var allBasis = new ArrayList<String>();
      for (var probe : active) allBasis.add(writeBasisByExecution.get(probe.tool().id()));
      List<String> proofBasis = List.copyOf(allBasis);
      if (conflict) {
        draft.title = keyed("teaching.w01.title.conflict");
      } else if (summary.incomparable() == 0) {
        draft.title =
            keyed(
                "teaching.w01.title.complete",
                slot("successful", "COUNT", Integer.toString(summary.successful()), proofBasis),
                slot("changed", "COUNT", Integer.toString(summary.changed()), proofBasis),
                slot("same", "COUNT", Integer.toString(summary.same()), proofBasis));
      } else {
        draft.title =
            keyed(
                "teaching.w01.title.incomplete",
                slot("successful", "COUNT", Integer.toString(summary.successful()), proofBasis),
                slot("unknown", "COUNT", Integer.toString(summary.incomparable()), proofBasis));
      }
      draft.facts.add(
          keyed(
              "teaching.w01.fact.successful",
              slot("count", "COUNT", Integer.toString(summary.successful()), proofBasis)));
      draft.facts.add(
          keyed(
              "teaching.w01.fact.changed",
              slot("count", "COUNT", Integer.toString(summary.changed()), proofBasis)));
      draft.facts.add(
          keyed(
              "teaching.w01.fact.same",
              slot("count", "COUNT", Integer.toString(summary.same()), proofBasis)));
      draft.facts.add(
          keyed(
              "teaching.w01.fact.incomparable",
              slot("count", "COUNT", Integer.toString(summary.incomparable()), proofBasis)));
      int readbackMatches = 0;
      int readbackMismatches = 0;
      var readbackBasis = new ArrayList<String>();
      for (var probe : group.members()) {
        if (probe.readback() == null) continue;
        if ("MATCH".equals(probe.readback())) readbackMatches++;
        if ("MISMATCH".equals(probe.readback())) readbackMismatches++;
        if (probe.hasPostWriteCheck()) {
          var basis = checkBasis(probe.action(), "POST_WRITE_VERIFY");
          draft.addBase(basis);
          readbackBasis.add(basis.id());
        }
      }
      if (!readbackBasis.isEmpty() && readbackMatches > 0) {
        draft.facts.add(
            keyed(
                "teaching.w01.fact.readbackMatch",
                slot("count", "COUNT", Integer.toString(readbackMatches), readbackBasis)));
      }
      if (!readbackBasis.isEmpty() && readbackMismatches > 0) {
        draft.facts.add(
            keyed(
                "teaching.w01.fact.readbackMismatch",
                slot("count", "COUNT", Integer.toString(readbackMismatches), readbackBasis)));
      }
      draft.limits.add(keyed("teaching.w01.limit.readbackNotBehavior"));
      draft.limits.add(keyed("teaching.w01.limit.atomicScope"));
      if (conflict) {
        draft.facts.add(keyed("teaching.w01.fact.conflict"));
        draft.limits.add(keyed("teaching.w01.limit.conflict"));
      } else if (summary.incomparable() > 0) {
        draft.limits.add(
            keyed(
                "teaching.w01.limit.incomplete",
                slot("count", "COUNT", Integer.toString(summary.incomparable()), proofBasis)));
      }
      draft.relation = conflict ? "CONFLICT" : "NOT_APPLICABLE";
      draft.ready = true;
      draft.principleKey = "teaching.w01.principle";
      draft.mechanismKeys.add("teaching.mechanism.w01");
      for (var probe : active) draft.occurrenceIds.add("occ_gw_" + probe.action().actionId());
      String semanticBase =
          TeachingCodec.join(
              "prompt.W01.v1",
              subjectKey,
              Integer.toString(summary.successful()),
              Integer.toString(summary.changed()),
              Integer.toString(summary.same()),
              Integer.toString(summary.incomparable()),
              conflict ? "CONFLICT" : "COUNTS");
      if (!conflict) {
        if (summary.canAskTotal()) {
          var correct =
              List.of(
                  keyed(
                      "teaching.w01.feedback.countCorrect",
                      slot("changed", "COUNT", Integer.toString(summary.changed()), proofBasis),
                      slot(
                          "successful",
                          "COUNT",
                          Integer.toString(summary.successful()),
                          proofBasis)));
          var pair =
              TeachingPromptSupport.build(
                  semanticBase,
                  RULE_VERSION,
                  "COMPARE",
                  keyed("teaching.w01.question.count"),
                  List.of(),
                  null,
                  summary.changed(),
                  correct,
                  Map.of(),
                  List.of(
                      keyed(
                          "teaching.w01.feedback.countWrong",
                          slot("changed", "COUNT", Integer.toString(summary.changed()), proofBasis),
                          slot(
                              "successful",
                              "COUNT",
                              Integer.toString(summary.successful()),
                              proofBasis))),
                  correct,
                  proofBasis);
          draft.plan = pair.plan();
          draft.guidedPrompt = pair.guided();
          draft.independentPrompt = pair.independent();
        } else {
          var unknownSlot =
              slot("unknown", "COUNT", Integer.toString(summary.incomparable()), proofBasis);
          var correct =
              List.of(keyed("teaching.w01.feedback.insufficientTotalCorrect", unknownSlot));
          var pair =
              TeachingPromptSupport.build(
                  semanticBase,
                  RULE_VERSION,
                  "BOUNDARY",
                  keyed("teaching.w01.question.canConfirmTotal"),
                  List.of(
                      new Option(
                          "ENOUGH_TOTAL",
                          "teaching.choice.enoughTotal",
                          List.of(),
                          List.of(),
                          List.of()),
                      new Option(
                          "INSUFFICIENT_TOTAL",
                          "teaching.choice.insufficientTotal",
                          List.of(),
                          List.of(),
                          List.of())),
                  "INSUFFICIENT_TOTAL",
                  null,
                  correct,
                  Map.of(
                      "ENOUGH_TOTAL",
                      List.of(keyed("teaching.w01.feedback.insufficientTotalWrong", unknownSlot))),
                  List.of(),
                  correct,
                  proofBasis);
          draft.plan = pair.plan();
          draft.guidedPrompt = pair.guided();
          draft.independentPrompt = pair.independent();
        }
      }
      out.add(draft.build());
    }
  }

  private static void addV01(
      TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out, List<WriteGroup> groups) {
    for (var group : groups) {
      var summary = group.summary();
      var active = activeWrites(group, summary);
      if (active.isEmpty()) continue;
      var latest = active.getLast();
      // 只有最终取得明确且未冲突的目标版本才产生验证缺口；版本未知时不假装存在可验证目标。
      if (!latest.comparable()
          || latest.conflict()
          || latest.before() == null
          || latest.after() == null
          || latest.after().isBlank()) {
        continue;
      }
      String targetVersion = latest.after();
      var sortedIds = new ArrayList<String>();
      for (var probe : active) sortedIds.add(probe.tool().id());
      sortedIds.sort(TeachingRules::compareUtf8);
      var subjectParts = new ArrayList<String>();
      subjectParts.add("V01");
      subjectParts.add(index.runId);
      subjectParts.add(group.branch());
      subjectParts.add(targetVersion);
      subjectParts.addAll(sortedIds);
      String subjectKey = TeachingCodec.join(subjectParts.toArray(String[]::new));
      var latestAction = latest.action();
      var targetBasis = checkBasis(latestAction, "ATOMIC_WRITE_COMMIT");
      var outcomeAction = index.outcomeAction();
      var draft =
          new Draft(
              "V01",
              subjectKey,
              "targetVersionPassesBehaviorCheck",
              group.branch(),
              latestAction.actionId(),
              1,
              true,
              false,
              false,
              latest.tool().createdAt());
      draft.addBase(targetBasis);
      draft.proof("targetVersion", targetVersion);
      for (var id : sortedIds) draft.proof("writeExecution", id);
      for (var probe : active) draft.relatedActionIds.add(probe.action().actionId());
      draft.relatedActionIds.add(outcomeAction.actionId());
      draft.relation = "NOT_APPLICABLE";
      draft.ready = true;
      draft.title = keyed("teaching.v01.title.gap");
      var material =
          new MaterialDto(
              draft.materialId("targetVersion"),
              "TOOL",
              keyed("teaching.material.targetVersion"),
              keyed(
                  "teaching.preview.targetVersion",
                  slot("version", "VERSION", targetVersion, List.of(targetBasis.id()))),
              List.of(targetBasis.id()),
              "ACTION");
      draft.addMaterial(material);
      draft.facts.add(
          keyed(
              "teaching.v01.fact.targetVersion",
              slot("version", "VERSION", targetVersion, List.of(targetBasis.id()))));
      draft.facts.add(keyed("teaching.v01.fact.noCheck"));
      draft.limits.add(keyed("teaching.v01.limit.readbackNotVerification"));
      draft.limits.add(keyed("teaching.v01.limit.noNegativeInference"));
      draft.principleKey = "teaching.v01.principle";
      draft.mechanismKeys.add("teaching.mechanism.v01");
      draft.occurrenceIds.add("occ_gw_" + latestAction.actionId());
      String semanticBase =
          TeachingCodec.join("prompt.V01.v1", subjectKey, targetVersion, "NO_CHECK");
      var targetSlot = slot("target", "VERSION", targetVersion, List.of(targetBasis.id()));
      var correct = List.of(keyed("teaching.v01.feedback.noCheck", targetSlot));
      var pair =
          TeachingPromptSupport.build(
              semanticBase,
              RULE_VERSION,
              "BOUNDARY",
              keyed("teaching.v01.question.provePass", targetSlot),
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
              Map.of("ENOUGH", List.of(keyed("teaching.v01.feedback.noCheckWrong", targetSlot))),
              List.of(),
              correct,
              List.of(targetBasis.id()));
      draft.plan = pair.plan();
      draft.guidedPrompt = pair.guided();
      draft.independentPrompt = pair.independent();
      out.add(draft.build());
    }
  }
}
