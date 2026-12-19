package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.domain.ToolKind;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 计划依赖结构（S01）与工具装配权限（S02）教学规则。 */
final class TeachingScheduleAssemblyRules {
  private TeachingScheduleAssemblyRules() {}

  // ---------------------------------------------------------------------------------------------
  // S01 · 计划节点、直接依赖边与等待状态（只陈述计划记录，不伪造调度原因）
  // ---------------------------------------------------------------------------------------------

  /**
   * S01 的第一版保守规则：只从本轮已记录的 planNodes（dependencyIds、status、sequence）读依赖结构。
   * 不从节点顺序、开始时间或时间间隔倒推调度原因，也不宣称并发已经发生；没有调度原因记录时明确说明边界。
   */
  static void addS01(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    var nodes = new ArrayList<dev.workbench.store.ReaderProjectionStore.PlanNodeFact>();
    for (var node : index.snapshot.planNodes()) {
      if (node != null && node.nodeId() != null && !node.nodeId().isBlank()) nodes.add(node);
    }
    if (nodes.isEmpty()) return;
    nodes.sort(
        Comparator.comparingInt(dev.workbench.store.ReaderProjectionStore.PlanNodeFact::sequence)
            .thenComparing(
                dev.workbench.store.ReaderProjectionStore.PlanNodeFact::nodeId,
                TeachingRules::compareUtf8));
    var byId = new LinkedHashMap<String, dev.workbench.store.ReaderProjectionStore.PlanNodeFact>();
    for (var node : nodes) byId.putIfAbsent(node.nodeId(), node);
    dev.workbench.store.ReaderProjectionStore.PlanNodeFact target = null;
    for (var node : nodes) {
      if (node.dependencyIds() == null || node.dependencyIds().isEmpty()) continue;
      boolean allKnown = true;
      for (var dependencyId : node.dependencyIds())
        if (!byId.containsKey(dependencyId)) allKnown = false;
      if (!allKnown) continue;
      if (target == null
          || ("PENDING".equals(node.status()) && !"PENDING".equals(target.status()))) {
        target = node;
      }
      if ("PENDING".equals(target.status())) break;
    }
    if (target == null) target = nodes.getFirst();
    ActionRef anchor = s01Anchor(index, nodes, target);
    if (anchor == null) return;
    var dependencies = new ArrayList<String>();
    if (target.dependencyIds() != null) {
      for (var dependencyId : target.dependencyIds()) {
        if (byId.containsKey(dependencyId) && !dependencies.contains(dependencyId)) {
          dependencies.add(dependencyId);
        }
      }
    }
    String targetName = s01NodeName(target);
    String subject =
        TeachingCodec.join(
            "S01",
            "v1",
            index.runId,
            target.nodeId(),
            target.status() == null ? "" : target.status(),
            String.join(",", dependencies));
    var basis =
        new BasisDto(
            "b_plan_"
                + TeachingCodec.shortHash(
                    24,
                    "teaching.basis.plan.v1",
                    index.runId,
                    target.nodeId(),
                    target.status() == null ? "" : target.status(),
                    String.join(",", dependencies)),
            anchor.actionId(),
            anchor.revision(),
            anchor.scope(),
            "PLAN",
            "plan:" + target.nodeId(),
            null,
            null,
            "RELATION",
            "DEPENDS_ON",
            COVERAGE_COMPLETE);
    String basisId = basis.id();
    var draft =
        new Draft(
            "S01",
            subject,
            "planDependencyStructure",
            TeachingEvidenceIndex.branch(anchor.scope()),
            anchor.actionId(),
            6,
            false,
            false,
            false,
            target.startedAt());
    draft.relatedActionIds.add(anchor.actionId());
    for (var node : nodes) {
      if (node.startedAt() != null || node.finishedAt() != null) {
        draft.relatedActionIds.add("act_node_" + node.nodeId());
      }
    }
    draft.addBase(basis);
    draft.relation = "DEPENDS_ON";
    draft.dispatch = "UNKNOWN";
    draft.principleKey = "teaching.s01.principle";
    draft.mechanismKeys.add("teaching.mechanism.s01");
    draft.occurrenceIds.add("occ_plan_" + target.nodeId());
    var nodeSlot = slot("node", "TEXT", targetName, List.of(basisId));
    String depsPreview = "-";
    if (!dependencies.isEmpty()) {
      var previewNames = new ArrayList<String>();
      for (var dependencyId : dependencies) previewNames.add(s01NodeName(byId.get(dependencyId)));
      depsPreview = TeachingCodec.shortValue(String.join(", ", previewNames), 240);
    }
    draft.addMaterial(
        new MaterialDto(
            draft.materialId("planNode"),
            "PLAN",
            keyed("teaching.material.planNode", nodeSlot),
            keyed(
                "teaching.preview.planNode",
                nodeSlot,
                slot(
                    "status",
                    "ENUM",
                    target.status() == null || target.status().isBlank()
                        ? "UNKNOWN"
                        : target.status(),
                    List.of(basisId)),
                slot("deps", "TEXT", depsPreview, List.of(basisId))),
            List.of(basisId),
            "RELATION"));
    draft.title = keyed("teaching.s01.title.dependencyNode", nodeSlot);
    draft.facts.add(
        keyed(
            "teaching.s01.fact.nodeStatus",
            nodeSlot,
            slot(
                "status",
                "ENUM",
                target.status() == null || target.status().isBlank() ? "UNKNOWN" : target.status(),
                List.of(basisId))));
    if (dependencies.isEmpty()) {
      draft.facts.add(keyed("teaching.s01.fact.noDependencies", nodeSlot));
    } else {
      var labels = new ArrayList<String>();
      for (var dependencyId : dependencies) labels.add(s01NodeName(byId.get(dependencyId)));
      draft.facts.add(
          keyed(
              "teaching.s01.fact.directDependencies",
              nodeSlot,
              slot(
                  "deps",
                  "TEXT",
                  TeachingCodec.shortValue(String.join(", ", labels), 240),
                  List.of(basisId))));
      for (var dependencyId : dependencies) {
        var dependency = byId.get(dependencyId);
        draft.facts.add(
            keyed(
                "teaching.s01.fact.dependencyStatus",
                nodeSlot,
                slot("dep", "TEXT", s01NodeName(dependency), List.of(basisId)),
                slot(
                    "status",
                    "ENUM",
                    dependency.status() == null || dependency.status().isBlank()
                        ? "UNKNOWN"
                        : dependency.status(),
                    List.of(basisId))));
      }
      if ("PENDING".equals(target.status())) {
        draft.facts.add(keyed("teaching.s01.fact.pendingMeaning"));
      }
    }
    // 结构上互不依赖的一对节点：只说明计划没有规定先后，不宣称已并发执行。
    var reachable = s01Reachable(nodes, byId);
    String unrelatedA = null;
    String unrelatedB = null;
    for (int i = 0; i < nodes.size() && unrelatedA == null; i++) {
      for (int j = i + 1; j < nodes.size(); j++) {
        var a = nodes.get(i);
        var b = nodes.get(j);
        if (reachable.getOrDefault(a.nodeId(), Set.of()).contains(b.nodeId())
            || reachable.getOrDefault(b.nodeId(), Set.of()).contains(a.nodeId())) continue;
        unrelatedA = a.nodeId();
        unrelatedB = b.nodeId();
        break;
      }
    }
    if (unrelatedA != null) {
      draft.facts.add(
          keyed(
              "teaching.s01.fact.noOrderConstraint",
              slot("a", "TEXT", s01NodeName(byId.get(unrelatedA)), List.of(basisId)),
              slot("b", "TEXT", s01NodeName(byId.get(unrelatedB)), List.of(basisId))));
    }
    draft.limits.add(keyed("teaching.s01.limit.noSchedulerReason"));
    draft.limits.add(keyed("teaching.s01.limit.dependencyScope"));
    if (unrelatedA != null) draft.limits.add(keyed("teaching.s01.limit.parallelNotExecuted"));

    if (!dependencies.isEmpty()) {
      var distractors = new ArrayList<String>();
      var related = reachable.getOrDefault(target.nodeId(), Set.of());
      for (var node : nodes) {
        String id = node.nodeId();
        if (id.equals(target.nodeId()) || dependencies.contains(id)) continue;
        if (related.contains(id)) continue;
        boolean reachesTarget = false;
        for (var dependencyId : dependencies) {
          if (reachable.getOrDefault(id, Set.of()).contains(dependencyId)) reachesTarget = true;
        }
        if (reachesTarget || reachable.getOrDefault(id, Set.of()).contains(target.nodeId()))
          continue;
        distractors.add(id);
      }
      if (distractors.size() >= 2) {
        String focusDep = dependencies.getFirst();
        var question = keyed("teaching.s01.question.directDependency", nodeSlot);
        String correctKey = "DEP:" + focusDep;
        var options = new ArrayList<Option>();
        options.add(
            new Option(
                correctKey,
                "teaching.s01.choice.directDependency",
                List.of(slot("node", "TEXT", s01NodeName(byId.get(focusDep)), List.of(basisId))),
                List.of(),
                List.of()));
        var wrongBy = new LinkedHashMap<String, List<KeyedDto>>();
        for (int i = 0; i < 2; i++) {
          String id = distractors.get(i);
          String key = "OTHER:" + id;
          options.add(
              new Option(
                  key,
                  "teaching.s01.choice.unrelatedNode",
                  List.of(slot("node", "TEXT", s01NodeName(byId.get(id)), List.of(basisId))),
                  List.of(),
                  List.of()));
          wrongBy.put(
              key,
              List.of(
                  keyed(
                      "teaching.s01.feedback.wrongDependency",
                      slot("node", "TEXT", s01NodeName(byId.get(id)), List.of(basisId)),
                      nodeSlot)));
        }
        var correct =
            List.of(
                keyed(
                    "teaching.s01.feedback.correctDependency",
                    nodeSlot,
                    slot("dep", "TEXT", s01NodeName(byId.get(focusDep)), List.of(basisId))));
        var pair =
            TeachingPromptSupport.build(
                TeachingCodec.join("prompt.S01.v1", index.runId, target.nodeId(), focusDep),
                RULE_VERSION,
                "LOCATE",
                question,
                options,
                correctKey,
                null,
                correct,
                wrongBy,
                List.of(),
                correct,
                List.of(basisId));
        draft.plan = pair.plan();
        draft.guidedPrompt = pair.guided();
        draft.independentPrompt = pair.independent();
      }
    }
    draft.ready = true;
    out.add(draft.build());
  }

  private static String s01NodeName(dev.workbench.store.ReaderProjectionStore.PlanNodeFact node) {
    if (node == null) return "UNKNOWN";
    String name = node.label();
    if (name == null || name.isBlank()) name = node.key();
    if (name == null || name.isBlank()) name = node.nodeId();
    return TeachingCodec.shortValue(name == null ? "UNKNOWN" : name, 80);
  }

  private static ActionRef s01Anchor(
      TeachingEvidenceIndex index,
      List<dev.workbench.store.ReaderProjectionStore.PlanNodeFact> nodes,
      dev.workbench.store.ReaderProjectionStore.PlanNodeFact target) {
    if (target.startedAt() != null || target.finishedAt() != null) return index.nodeAction(target);
    for (var node : nodes) {
      if (node.startedAt() != null || node.finishedAt() != null) return index.nodeAction(node);
    }
    for (var model : index.models) {
      if (model != null && model.id() != null) return index.modelAction(model.id(), 0);
    }
    for (var tool : index.tools.values()) {
      if (tool != null && tool.id() != null && !index.ambiguousToolIds.contains(tool.id())) {
        return index.toolAction(tool.id());
      }
    }
    if (!index.snapshot.run().status().canCancel()) return index.outcomeAction();
    return null;
  }

  /** 沿 dependencyIds 传递闭包（id → 全部可达前置 id），只使用已记录在 snapshot 的节点。 */
  private static Map<String, Set<String>> s01Reachable(
      List<dev.workbench.store.ReaderProjectionStore.PlanNodeFact> nodes,
      Map<String, dev.workbench.store.ReaderProjectionStore.PlanNodeFact> byId) {
    var reachable = new LinkedHashMap<String, Set<String>>();
    for (var node : nodes) {
      var seen = new LinkedHashSet<String>();
      var queue = new ArrayDeque<String>();
      if (node.dependencyIds() != null) {
        for (var dependencyId : node.dependencyIds()) {
          if (byId.containsKey(dependencyId)) queue.add(dependencyId);
        }
      }
      while (!queue.isEmpty()) {
        String id = queue.poll();
        if (!seen.add(id)) continue;
        var dependency = byId.get(id);
        if (dependency == null || dependency.dependencyIds() == null) continue;
        for (var parent : dependency.dependencyIds())
          if (byId.containsKey(parent)) queue.add(parent);
      }
      reachable.put(node.nodeId(), seen);
    }
    return reachable;
  }

  // ---------------------------------------------------------------------------------------------
  // S02 · 装配与权限：声明候选 → 授权裁剪 → 实际装入 → 实际执行
  // ---------------------------------------------------------------------------------------------

  /**
   * S02 从本轮真实的装配记录读出「声明候选、角色在当前上下文授权的工具集、按装配规则算出的有效集、
   * 最终真正装入的工具集、本轮实际执行过的工具」五个集合。历史快照没有裁剪决策时只陈述实际装入与已执行， 绝不补造裁剪理由；有决策时只用稳定原因码解释某个声明工具为什么没有进入本轮工具集。
   */
  static void addS02(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var assembly : index.snapshot.assemblies()) {
      if (assembly == null || assembly.agentId() == null || assembly.agentId().isBlank()) continue;
      ActionRef anchor = s02Anchor(index, assembly.agentId());
      if (anchor == null) continue;
      var related = new LinkedHashSet<String>();
      related.add(anchor.actionId());
      for (var model : index.models) {
        if (assembly.agentId().equals(model.agentId())) {
          related.add(index.modelAction(model.id(), 0).actionId());
        }
      }
      for (var tool : index.tools.values()) {
        if (tool != null
            && assembly.agentId().equals(tool.agentId())
            && tool.id() != null
            && !index.ambiguousToolIds.contains(tool.id())) {
          related.add(index.toolAction(tool.id()).actionId());
        }
      }
      var effective =
          assembly.effectiveToolKinds() != null
              ? assembly.effectiveToolKinds()
              : (assembly.toolNames() == null ? List.<String>of() : assembly.toolNames());
      var declared = assembly.declaredTools();
      var decisions = assembly.toolDecisions();
      var executed = new ArrayList<String>();
      for (var tool : index.tools.values()) {
        if (tool != null && assembly.agentId().equals(tool.agentId()) && tool.toolName() != null) {
          executed.add(s02ToolCode(tool.toolName()));
        }
      }
      executed.sort(TeachingRules::compareUtf8);
      var executedCodes = new LinkedHashSet<>(executed);
      boolean hasDecision = declared != null && assembly.assemblyReasonKey() != null;
      String cutTool = null;
      String cutReason = null;
      if (hasDecision) {
        for (var code : declared) {
          if (effective.contains(code)) continue;
          String reason = decisions == null ? null : decisions.get(code);
          if ("writeGrantRemoved".equals(reason)
              || "roleNotAuthorized".equals(reason)
              || "workspaceScopeMissing".equals(reason)) {
            cutTool = code;
            cutReason = reason;
            break;
          }
        }
      }
      var basis =
          new BasisDto(
              "b_asm_"
                  + TeachingCodec.shortHash(
                      24,
                      "teaching.basis.assembly.v1",
                      index.runId,
                      assembly.agentId(),
                      assembly.recordedAt() == null ? "" : assembly.recordedAt(),
                      assembly.definitionId() == null ? "" : assembly.definitionId()),
              anchor.actionId(),
              anchor.revision(),
              anchor.scope(),
              "ASSEMBLY",
              "assembly:"
                  + assembly.agentId()
                  + "@"
                  + (assembly.recordedAt() == null ? "" : assembly.recordedAt()),
              null,
              null,
              "ACTION",
              "ASSEMBLY_RECORD",
              COVERAGE_COMPLETE);
      String branch = TeachingEvidenceIndex.branch(anchor.scope());
      String subject =
          TeachingCodec.join(
              "S02",
              "v2",
              index.runId,
              assembly.agentId(),
              String.join(",", effective),
              String.join(",", executedCodes),
              cutTool == null ? "" : cutTool,
              cutReason == null ? "" : cutReason);
      boolean cut = cutTool != null;
      var draft =
          new Draft(
              "S02",
              subject,
              cut ? "toolCutAtAssembly:" + cutReason : "toolSetAssembledAndObserved",
              branch,
              anchor.actionId(),
              cut ? 4 : 5,
              false,
              cut,
              cut,
              assembly.recordedAt());
      draft.relatedActionIds.addAll(related);
      draft.addBase(basis);
      draft.relation = "NOT_APPLICABLE";
      draft.dispatch = "UNKNOWN";
      draft.mechanismKeys.add("teaching.mechanism.s02");
      draft.occurrenceIds.add("occ_asm_" + assembly.agentId());
      if (hasDecision
          && assembly.writeAuthorized()
          && declared != null
          && declared.contains("WORKSPACE_WRITE")
          && effective.contains("WORKSPACE_WRITE")
          && assembly.hasWorkspace()) {
        // 与 E02 实验前置一致：基线确有写授权且实际装配仍包含写工具；仅作为只读实验入口。
        draft.experiment = "E02";
      }
      String basisId = basis.id();
      String role =
          assembly.roleProfile() == null || assembly.roleProfile().isBlank()
              ? "UNKNOWN"
              : assembly.roleProfile();
      var roleSlot = slot("role", "ENUM", role, List.of(basisId));
      String declaredText =
          cut ? String.join(", ", declared) : (declared == null ? "" : String.join(", ", declared));
      String effectiveText = effective.isEmpty() ? "-" : String.join(", ", effective);
      String executedText = executedCodes.isEmpty() ? "-" : String.join(", ", executedCodes);
      draft.title =
          cut
              ? keyed(
                  "teaching.s02.title.cut." + cutReason,
                  slot("tool", "TEXT", cutTool, List.of(basisId)))
              : keyed(
                  hasDecision
                      ? "teaching.s02.title.assembledNoCut"
                      : "teaching.s02.title.effectiveOnlyHistorical");
      draft.principleKey =
          cut ? "teaching.s02.principle.cut." + cutReason : "teaching.s02.principle.toolSet";
      draft.addMaterial(
          new MaterialDto(
              draft.materialId("assembly"),
              "ASSEMBLY",
              keyed("teaching.material.assembly", roleSlot),
              keyed(
                  "teaching.preview.assembly",
                  slot(
                      "declared",
                      "TEXT",
                      declaredText.isEmpty() ? "-" : declaredText,
                      List.of(basisId)),
                  slot("effective", "TEXT", effectiveText, List.of(basisId)),
                  slot("executed", "TEXT", executedText, List.of(basisId))),
              List.of(basisId),
              "ACTION"));
      draft.facts.add(keyed("teaching.s02.fact.roleProfile", roleSlot));
      if (declared != null && !declared.isEmpty()) {
        draft.facts.add(
            keyed(
                "teaching.s02.fact.declaredTools",
                slot("tools", "TEXT", String.join(", ", declared), List.of(basisId))));
      } else if (declared != null) {
        draft.facts.add(keyed("teaching.s02.fact.declaredToolsEmpty"));
      }
      if (assembly.roleAuthorizedTools() != null && !assembly.roleAuthorizedTools().isEmpty()) {
        draft.facts.add(
            keyed(
                "teaching.s02.fact.roleAuthorizedTools",
                slot(
                    "tools",
                    "TEXT",
                    String.join(", ", assembly.roleAuthorizedTools()),
                    List.of(basisId))));
      }
      draft.facts.add(
          keyed(
              "teaching.s02.fact.effectiveTools",
              slot("tools", "TEXT", effectiveText, List.of(basisId))));
      if (executedCodes.isEmpty()) {
        draft.facts.add(keyed("teaching.s02.fact.noToolExecuted"));
      } else {
        draft.facts.add(
            keyed(
                "teaching.s02.fact.executedTools",
                slot("tools", "TEXT", executedText, List.of(basisId))));
      }
      if (cut) {
        var toolSlot = slot("tool", "TEXT", cutTool, List.of(basisId));
        draft.facts.add(keyed("teaching.s02.fact.cut." + cutReason, toolSlot));
        draft.facts.add(keyed("teaching.s02.fact.cutNotInvocation", toolSlot));
        draft.facts.add(keyed("teaching.s02.fact.assembledNotExecuted"));
        draft.limits.add(keyed("teaching.s02.limit.assemblyScope"));
        draft.limits.add(keyed("teaching.s02.limit.declaredCandidatesScope"));
        draft.limits.add(keyed("teaching.s02.limit.executedOnlyRecorded"));
        var correctLabel =
            switch (cutReason) {
              case "writeGrantRemoved" -> "teaching.s02.choice.cut.writeGrantRemoved";
              case "roleNotAuthorized" -> "teaching.s02.choice.cut.roleNotAuthorized";
              default -> "teaching.s02.choice.cut.workspaceScopeMissing";
            };
        var correctKey = "CUT_" + cutReason;
        var correct = List.of(keyed("teaching.s02.feedback.cutCorrect." + cutReason, toolSlot));
        var wrong = new LinkedHashMap<String, List<KeyedDto>>();
        wrong.put(
            "NOT_INVOKED", List.of(keyed("teaching.s02.feedback.cutWrongNotInvoked", toolSlot)));
        wrong.put(
            "EXECUTION_FAILED",
            List.of(keyed("teaching.s02.feedback.cutWrongExecutionFailed", toolSlot)));
        var pair =
            TeachingPromptSupport.build(
                TeachingCodec.join(
                    "prompt.S02.v2", index.runId, assembly.agentId(), cutTool, cutReason),
                RULE_VERSION,
                "LOCATE",
                keyed("teaching.s02.question.whyCut", toolSlot),
                List.of(
                    new Option(correctKey, correctLabel, List.of(), List.of(), List.of()),
                    new Option(
                        "NOT_INVOKED",
                        "teaching.s02.choice.notInvoked",
                        List.of(),
                        List.of(),
                        List.of()),
                    new Option(
                        "EXECUTION_FAILED",
                        "teaching.s02.choice.executionFailed",
                        List.of(),
                        List.of(),
                        List.of())),
                correctKey,
                null,
                correct,
                wrong,
                List.of(),
                correct,
                List.of(basisId));
        draft.plan = pair.plan();
        draft.guidedPrompt = pair.guided();
        draft.independentPrompt = pair.independent();
      } else {
        draft.facts.add(keyed("teaching.s02.fact.assembledNotExecuted"));
        if (hasDecision && declared != null) {
          draft.facts.add(keyed("teaching.s02.fact.noCutDeclared"));
        }
        if (declared == null) draft.limits.add(keyed("teaching.s02.limit.decisionMissing"));
        draft.limits.add(keyed("teaching.s02.limit.assemblyScope"));
        draft.limits.add(keyed("teaching.s02.limit.executedOnlyRecorded"));
      }
      draft.ready = true;
      out.add(draft.build());
    }
  }

  static ActionRef s02Anchor(TeachingEvidenceIndex index, String agentId) {
    for (var model : index.models) {
      if (model != null && agentId.equals(model.agentId())) {
        return index.modelAction(model.id(), 0);
      }
    }
    for (var tool : index.tools.values()) {
      if (tool != null
          && agentId.equals(tool.agentId())
          && tool.id() != null
          && !index.ambiguousToolIds.contains(tool.id())) {
        return index.toolAction(tool.id());
      }
    }
    for (var node : index.snapshot.planNodes()) {
      if (node != null
          && agentId.equals(node.agentId())
          && (node.startedAt() != null || node.finishedAt() != null)) {
        return index.nodeAction(node);
      }
    }
    if (!index.snapshot.run().status().canCancel()) return index.outcomeAction();
    return null;
  }

  private static String s02ToolCode(String recordedName) {
    if (recordedName == null) return "UNKNOWN";
    for (var kind : dev.workbench.domain.ToolKind.values()) {
      if (recordedName.equals(kind.recordName()) || recordedName.equals(kind.name())) {
        return kind.name();
      }
    }
    return recordedName;
  }
}
