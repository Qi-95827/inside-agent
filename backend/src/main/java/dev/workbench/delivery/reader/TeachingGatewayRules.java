package dev.workbench.delivery.reader;

import static dev.workbench.delivery.reader.TeachingRuleSupport.*;
import dev.workbench.delivery.reader.TeachingDtos.BasisDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.SlotDto;
import dev.workbench.delivery.reader.TeachingEvidenceIndex.ActionRef;
import dev.workbench.delivery.reader.TeachingPromptSupport.Option;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.persistence.repository.view.ToolData;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;

/** 工具安全网关检查、版本守卫与字节上限（S05）教学规则。 */
final class TeachingGatewayRules {
  private TeachingGatewayRules() {}

  // ---------------------------------------------------------------------------------------------
  // S05 · 工具安全网关：输入操作数 → 检查规则 → 实际比较 → 放行/拒绝 → 后续真实结果
  // ---------------------------------------------------------------------------------------------

  /**
   * S05 不再把「记录数 / 非 PASS 数」当作机制教学。对每次有真实网关检查记录的非歧义工具调用，
   * 先按记录顺序找第一个明确拒绝（DENY）的门；没有拒绝时，优先讲版本守卫（CAS）的操作数比较， 其次是单次写入字节上限；再没有可比较的操作数时，只陈述已记录的授权、风险与未启用门。
   *
   * <p>SKIP / NOT_ENABLED / NOT_APPLICABLE / NOT_EXECUTED / NOT_RECORDED 与风险等级都不等于拦截； 只有记录里明确写着
   * DENY 的检查才作为拒绝依据。期望版本来自模型写入参数，实际版本来自本次 写入前回执或冲突异常，两者都由网关检查的 evidence 字段给出，不从文件名、文字或时间推断。
   */
  static void addS05(TeachingEvidenceIndex index, List<TeachingGenerator.Candidate> out) {
    for (var tool : index.tools.values()) {
      if (tool == null || tool.id() == null || index.ambiguousToolIds.contains(tool.id())) continue;
      var checks = index.gatewayChecksByTool.get(tool.id());
      if (checks == null || checks.isEmpty()) continue;
      var live = new ArrayList<GatewayCheck>();
      for (var check : checks) {
        if (check != null && check.gate() != null && !check.gate().isBlank()) live.add(check);
      }
      if (live.isEmpty()) continue;
      var action = index.toolAction(tool.id());
      var bases = new ArrayList<BasisDto>();
      for (int i = 0; i < live.size(); i++) {
        bases.add(gatewayBasis(action, tool.id(), live.get(i), i));
      }
      int deny = firstGatewayDeny(live);
      var card =
          deny >= 0
              ? s05Blocked(index, tool, live.get(deny), bases.get(deny), action, live)
              : s05Allowed(index, tool, live, bases, action);
      if (card != null) out.add(card);
    }
  }

  private static TeachingGenerator.Candidate s05Blocked(
      TeachingEvidenceIndex index,
      ToolData tool,
      GatewayCheck blocked,
      BasisDto basis,
      ActionRef action,
      List<GatewayCheck> live) {
    String gate = blocked.gate();
    String status =
        blocked.status() == null || blocked.status().isBlank() ? "UNKNOWN" : blocked.status();
    String expected = evidenceText(blocked, "expectedVersion");
    String actual = evidenceText(blocked, "actualVersion");
    String branch =
        action.scope() == null || action.scope().branchId() == null
            ? "main"
            : action.scope().branchId();
    String subject =
        TeachingCodec.join(
            "S05",
            "v2",
            "blocked",
            index.runId,
            tool.id(),
            gate,
            status,
            expected == null ? "" : expected,
            actual == null ? "" : actual);
    var draft =
        new Draft(
            "S05",
            subject,
            "gatewayBlocked:" + gate,
            branch,
            action.actionId(),
            4,
            true,
            true,
            true,
            tool.updatedAt());
    draft.relatedActionIds.add(action.actionId());
    draft.addBase(basis);
    draft.relation = "NOT_APPLICABLE";
    draft.dispatch = "UNKNOWN";
    draft.ready = true;
    draft.mechanismKeys.add("teaching.mechanism.s05");
    draft.occurrenceIds.add("occ_gw_" + action.actionId());
    String basisId = basis.id();
    SlotDto gateSlot = slot("gate", "TEXT", gate, List.of(basisId));
    SlotDto statusSlot = slot("status", "ENUM", status, List.of(basisId));
    if ("CAS_VERSION_GUARD".equals(gate)) {
      draft.title = keyed("teaching.s05.title.casBlocked");
      draft.principleKey = "teaching.s05.principle.version";
      if (expected != null) {
        draft.facts.add(
            keyed(
                "teaching.s05.fact.casExpected",
                slot("version", "VERSION", expected, List.of(basisId))));
      }
      if (actual != null) {
        draft.facts.add(
            keyed(
                "teaching.s05.fact.casActual",
                slot("version", "VERSION", actual, List.of(basisId))));
      }
      if (expected != null && actual != null && !expected.equals(actual)) {
        draft.facts.add(keyed("teaching.s05.fact.casBlockedBecauseDifferent"));
        draft.facts.add(keyed("teaching.s05.fact.casOperandSources"));
        attachCasPrompt(draft, tool, basisId, expected, actual, "MISMATCH_DENY", "DENY");
      } else if (expected != null && actual != null) {
        draft.facts.add(keyed("teaching.s05.fact.casBlockedWithEqualOperands"));
        draft.limits.add(keyed("teaching.s05.limit.casConflict"));
      } else {
        draft.facts.add(keyed("teaching.s05.fact.blockedAtGate", gateSlot, statusSlot));
        draft.limits.add(keyed("teaching.s05.limit.casOperandsIncomplete"));
      }
    } else if ("WRITE_BYTE_LIMIT".equals(gate)) {
      draft.title = keyed("teaching.s05.title.byteLimitBlocked");
      draft.principleKey = "teaching.s05.principle.byteLimit";
      Long actualBytes = evidenceLong(blocked, "actualBytes");
      Long maxBytes = evidenceLong(blocked, "maxBytes");
      if (actualBytes != null && maxBytes != null) {
        draft.facts.add(
            keyed(
                "teaching.s05.fact.byteActual",
                slot("actualBytes", "COUNT", Long.toString(actualBytes), List.of(basisId))));
        draft.facts.add(
            keyed(
                "teaching.s05.fact.byteMax",
                slot("maxBytes", "COUNT", Long.toString(maxBytes), List.of(basisId))));
        if (actualBytes > maxBytes) {
          draft.facts.add(keyed("teaching.s05.fact.byteExceeded"));
          attachByteLimitPrompt(draft, tool, basisId, actualBytes, maxBytes, "TOO_LARGE", "DENY");
        } else {
          draft.facts.add(keyed("teaching.s05.fact.byteLimitContradiction"));
          draft.limits.add(keyed("teaching.s05.limit.casConflict"));
        }
      } else {
        draft.facts.add(keyed("teaching.s05.fact.blockedAtGate", gateSlot, statusSlot));
        draft.limits.add(keyed("teaching.s05.limit.byteOperandsIncomplete"));
      }
    } else {
      draft.title = keyed("teaching.s05.title.blocked", gateSlot);
      draft.principleKey = "teaching.s05.principle.gateOrder";
      draft.facts.add(keyed("teaching.s05.fact.blockedAtGate", gateSlot, statusSlot));
    }
    boolean someGateNotExecuted =
        live.stream().anyMatch(c -> "NOT_EXECUTED".equalsIgnoreCase(c.status()));
    if (someGateNotExecuted) draft.facts.add(keyed("teaching.s05.fact.blockedActionNotRun"));
    draft.limits.add(keyed("teaching.s05.limit.denyScope"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    return draft.build();
  }

  private static TeachingGenerator.Candidate s05Allowed(
      TeachingEvidenceIndex index,
      ToolData tool,
      List<GatewayCheck> live,
      List<BasisDto> bases,
      ActionRef action) {
    int cas = indexOfGate(live, "CAS_VERSION_GUARD");
    String casStatus = "";
    String expected = null;
    String actual = null;
    if (cas >= 0) {
      var check = live.get(cas);
      casStatus = check.status() == null ? "" : check.status().trim().toUpperCase(Locale.ROOT);
      expected = evidenceText(check, "expectedVersion");
      actual = evidenceText(check, "actualVersion");
      if ("PASS".equals(casStatus)
          && expected != null
          && actual != null
          && expected.equals(actual)) {
        return s05CasAllowed(index, tool, live, bases, action, cas, expected, actual);
      }
      if ("PASS".equals(casStatus) && expected != null && actual != null) {
        return s05OperandContradiction(
            index, tool, bases.get(cas), action, "CAS_VERSION_GUARD", expected, actual);
      }
      if (expected != null || actual != null) {
        return s05CasIncomplete(index, tool, live, bases, action, cas, expected, actual, casStatus);
      }
    }
    int bytes = indexOfGate(live, "WRITE_BYTE_LIMIT");
    if (bytes >= 0) {
      var check = live.get(bytes);
      String byteStatus =
          check.status() == null ? "" : check.status().trim().toUpperCase(Locale.ROOT);
      Long actualBytes = evidenceLong(check, "actualBytes");
      Long maxBytes = evidenceLong(check, "maxBytes");
      if ("PASS".equals(byteStatus) && actualBytes != null && maxBytes != null) {
        if (actualBytes <= maxBytes) {
          return s05ByteLimitAllowed(index, tool, bases.get(bytes), action, actualBytes, maxBytes);
        }
        return s05OperandContradiction(
            index,
            tool,
            bases.get(bytes),
            action,
            "WRITE_BYTE_LIMIT",
            Long.toString(actualBytes),
            Long.toString(maxBytes));
      }
    }
    if (cas >= 0 && "NOT_RECORDED".equals(casStatus)) {
      return s05CasIncomplete(index, tool, live, bases, action, cas, expected, actual, casStatus);
    }
    return s05GatewayAllowed(index, tool, live, bases, action);
  }

  private static TeachingGenerator.Candidate s05CasAllowed(
      TeachingEvidenceIndex index,
      ToolData tool,
      List<GatewayCheck> live,
      List<BasisDto> bases,
      ActionRef action,
      int cas,
      String expected,
      String actual) {
    var basis = bases.get(cas);
    String basisId = basis.id();
    var draft =
        s05Draft(
            index,
            tool,
            action,
            "casAllowed",
            TeachingCodec.join("S05", "v2", "casAllowed", index.runId, tool.id(), expected, actual),
            "casVersionGuardAllowed",
            basis,
            "teaching.s05.title.casAllowed",
            "teaching.s05.principle.version");
    draft.facts.add(
        keyed(
            "teaching.s05.fact.casExpected",
            slot("version", "VERSION", expected, List.of(basisId))));
    draft.facts.add(
        keyed("teaching.s05.fact.casActual", slot("version", "VERSION", actual, List.of(basisId))));
    draft.facts.add(keyed("teaching.s05.fact.casAllowedBecauseMatch"));
    draft.facts.add(keyed("teaching.s05.fact.casOperandSources"));
    int atomic = indexOfGate(live, "ATOMIC_WRITE_COMMIT");
    String after = atomic >= 0 ? evidenceText(live.get(atomic), "afterSha256") : null;
    String targetPath = atomic >= 0 ? evidenceText(live.get(atomic), "targetPath") : null;
    if (actual != null && !actual.isBlank()) {
      attachWriteDiffMaterials(draft, index, tool, action, actual, targetPath);
    }
    if (atomic >= 0 && "PASS".equalsIgnoreCase(live.get(atomic).status())) {
      draft.facts.add(keyed("teaching.s05.fact.atomicCommitted"));
      if (after != null && !after.equals(actual)) {
        draft.facts.add(keyed("teaching.s05.fact.atomicChanged"));
      } else if (after != null) {
        draft.facts.add(keyed("teaching.s05.fact.atomicSameContent"));
      }
    } else {
      draft.limits.add(keyed("teaching.s05.limit.atomicNotConfirmed"));
    }
    int post = indexOfGate(live, "POST_WRITE_VERIFY");
    if (post >= 0 && "PASS".equalsIgnoreCase(live.get(post).status())) {
      String expectedWritten = evidenceText(live.get(post), "expectedWrittenSha256");
      String postAfter = evidenceText(live.get(post), "afterSha256");
      boolean matches =
          postAfter != null && expectedWritten != null && postAfter.equals(expectedWritten);
      if (matches) {
        draft.facts.add(keyed("teaching.s05.fact.postWriteMatched"));
      } else if (postAfter != null || expectedWritten != null) {
        draft.facts.add(keyed("teaching.s05.fact.postWriteUnclear"));
        draft.limits.add(keyed("teaching.s05.limit.postWriteNotConfirmed"));
      } else {
        draft.facts.add(keyed("teaching.s05.fact.postWriteRecordedPass"));
      }
      draft.facts.add(keyed("teaching.s05.fact.postWriteBoundary"));
    } else {
      draft.limits.add(keyed("teaching.s05.limit.postWriteNotConfirmed"));
    }
    addS05ToolStatus(draft, tool, basisId);
    draft.limits.add(keyed("teaching.s05.limit.readbackNotVerification"));
    draft.limits.add(keyed("teaching.s05.limit.gatewayAllowNotBehavior"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    attachCasPrompt(draft, tool, basisId, expected, actual, "MATCH_ALLOW", "PASS");
    draft.experiment = "E01";
    draft.ready = true;
    return draft.build();
  }

  private static TeachingGenerator.Candidate s05OperandContradiction(
      TeachingEvidenceIndex index,
      ToolData tool,
      BasisDto basis,
      ActionRef action,
      String gate,
      String left,
      String right) {
    boolean cas = "CAS_VERSION_GUARD".equals(gate);
    var draft =
        s05Draft(
            index,
            tool,
            action,
            "operandContradiction:" + gate,
            TeachingCodec.join(
                "S05", "v2", "contradiction", index.runId, tool.id(), gate, left, right),
            "gatewayOperandContradiction:" + gate,
            basis,
            cas
                ? "teaching.s05.title.casRecordConflict"
                : "teaching.s05.title.byteLimitRecordConflict",
            cas ? "teaching.s05.principle.version" : "teaching.s05.principle.byteLimit");
    String basisId = basis.id();
    if (cas) {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.casExpected", slot("version", "VERSION", left, List.of(basisId))));
      draft.facts.add(
          keyed(
              "teaching.s05.fact.casActual", slot("version", "VERSION", right, List.of(basisId))));
      draft.facts.add(keyed("teaching.s05.fact.casPassButDifferent"));
    } else {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.byteActual",
              slot("actualBytes", "COUNT", left, List.of(basisId))));
      draft.facts.add(
          keyed("teaching.s05.fact.byteMax", slot("maxBytes", "COUNT", right, List.of(basisId))));
      draft.facts.add(keyed("teaching.s05.fact.byteLimitContradiction"));
    }
    draft.limits.add(keyed("teaching.s05.limit.casConflict"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    addS05ToolStatus(draft, tool, basisId);
    draft.ready = true;
    return draft.build();
  }

  private static TeachingGenerator.Candidate s05CasIncomplete(
      TeachingEvidenceIndex index,
      ToolData tool,
      List<GatewayCheck> live,
      List<BasisDto> bases,
      ActionRef action,
      int cas,
      String expected,
      String actual,
      String status) {
    var basis = bases.get(cas);
    String basisId = basis.id();
    var draft =
        s05Draft(
            index,
            tool,
            action,
            "casIncomplete",
            TeachingCodec.join(
                "S05",
                "v2",
                "casIncomplete",
                index.runId,
                tool.id(),
                expected == null ? "" : expected,
                actual == null ? "" : actual,
                status),
            "casVersionGuardIncomplete",
            basis,
            "teaching.s05.title.casIncomplete",
            "teaching.s05.principle.version");
    if (expected != null) {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.casExpected",
              slot("version", "VERSION", expected, List.of(basisId))));
    }
    if (actual != null) {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.casActual", slot("version", "VERSION", actual, List.of(basisId))));
    }
    if (status != null && !status.isBlank()) {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.checkRecordedStatus",
              slot("status", "ENUM", status, List.of(basisId))));
    }
    draft.facts.add(keyed("teaching.s05.fact.casWithoutComparison"));
    draft.limits.add(keyed("teaching.s05.limit.casIncomplete"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    addS05ToolStatus(draft, tool, basisId);
    draft.ready = true;
    return draft.build();
  }

  private static TeachingGenerator.Candidate s05ByteLimitAllowed(
      TeachingEvidenceIndex index,
      ToolData tool,
      BasisDto basis,
      ActionRef action,
      long actualBytes,
      long maxBytes) {
    var draft =
        s05Draft(
            index,
            tool,
            action,
            "byteLimitAllowed",
            TeachingCodec.join(
                "S05",
                "v2",
                "byteAllowed",
                index.runId,
                tool.id(),
                Long.toString(actualBytes),
                Long.toString(maxBytes)),
            "writeByteLimitAllowed",
            basis,
            "teaching.s05.title.byteLimitAllowed",
            "teaching.s05.principle.byteLimit");
    String basisId = basis.id();
    draft.facts.add(
        keyed(
            "teaching.s05.fact.byteActual",
            slot("actualBytes", "COUNT", Long.toString(actualBytes), List.of(basisId))));
    draft.facts.add(
        keyed(
            "teaching.s05.fact.byteMax",
            slot("maxBytes", "COUNT", Long.toString(maxBytes), List.of(basisId))));
    draft.facts.add(keyed("teaching.s05.fact.byteWithin"));
    addS05ToolStatus(draft, tool, basisId);
    draft.limits.add(keyed("teaching.s05.limit.byteLimitScope"));
    draft.limits.add(keyed("teaching.s05.limit.gatewayAllowNotBehavior"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    attachByteLimitPrompt(draft, tool, basisId, actualBytes, maxBytes, "WITHIN_LIMIT", "PASS");
    draft.ready = true;
    return draft.build();
  }

  private static TeachingGenerator.Candidate s05GatewayAllowed(
      TeachingEvidenceIndex index,
      ToolData tool,
      List<GatewayCheck> live,
      List<BasisDto> bases,
      ActionRef action) {
    int grantIdx = indexOfGate(live, "TOOL_REGISTRY_GRANT");
    if (grantIdx < 0) grantIdx = indexOfGate(live, "OWNERSHIP_AND_SCOPE");
    int anchorIdx = grantIdx >= 0 ? grantIdx : 0;
    var grant = live.get(anchorIdx);
    var basis = bases.get(anchorIdx);
    String basisId = basis.id();
    String toolCode = evidenceText(grant, "grantedByNode");
    String effect = evidenceText(grant, "effect");
    String version = evidenceText(grant, "toolVersion");
    var draft =
        s05Draft(
            index,
            tool,
            action,
            "gatewayAllowed",
            TeachingCodec.join(
                "S05",
                "v2",
                "allowed",
                index.runId,
                tool.id(),
                toolCode == null ? "" : toolCode,
                effect == null ? "" : effect),
            "gatewayAllowedWithoutDeny",
            basis,
            "teaching.s05.title.gatewayAllowed",
            "teaching.s05.principle.gateOrder");
    draft.facts.add(keyed("teaching.s05.fact.noDenyRecorded"));
    if (grantIdx >= 0 && toolCode != null && effect != null && version != null) {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.grantedByNode",
              slot("tool", "TEXT", toolCode, List.of(basisId)),
              slot("version", "VERSION", version, List.of(basisId)),
              slot("effect", "ENUM", effect, List.of(basisId))));
    } else {
      draft.facts.add(
          keyed(
              "teaching.s05.fact.checkRecordedStatus",
              slot(
                  "status",
                  "ENUM",
                  grant.status() == null ? "UNKNOWN" : grant.status(),
                  List.of(basisId))));
    }
    int riskIdx = indexOfGate(live, "RISK_ASSESSMENT");
    if (riskIdx >= 0) {
      String risk = evidenceText(live.get(riskIdx), "riskLevel");
      String approval = evidenceText(live.get(riskIdx), "requiresApproval");
      if (risk != null) {
        draft.addBase(bases.get(riskIdx));
        draft.facts.add(
            keyed(
                "true".equalsIgnoreCase(approval)
                    ? "teaching.s05.fact.riskNeedsApproval"
                    : "teaching.s05.fact.riskNoApproval",
                slot("risk", "ENUM", risk, List.of(bases.get(riskIdx).id()))));
      }
    }
    int casIdx = indexOfGate(live, "CAS_VERSION_GUARD");
    boolean writeGatesNotApplicable =
        casIdx >= 0 && "NOT_APPLICABLE".equalsIgnoreCase(live.get(casIdx).status());
    if (writeGatesNotApplicable) {
      draft.facts.add(keyed("teaching.s05.fact.writeGatesNotApplicable"));
    }
    addS05ToolStatus(draft, tool, basisId);
    draft.limits.add(keyed("teaching.s05.limit.gatewayAllowNotBehavior"));
    draft.limits.add(keyed("teaching.s05.limit.checkScope"));
    // 只有放行结论、没有可比较操作数的通用说明卡顺位后置：同一运行里若有 CAS/字节数的真实比较，
    // 应优先把有决定性依据的 S05 卡呈现给用户（排序先比较 priority，再比较其它教学价值旗标）。
    draft.priority = 6;
    draft.ready = true;
    return draft.build();
  }

  private static Draft s05Draft(
      TeachingEvidenceIndex index,
      ToolData tool,
      ActionRef action,
      String predicate,
      String subjectKey,
      String semanticPredicate,
      BasisDto basis,
      String titleKey,
      String principleKey) {
    String branch =
        action.scope() == null || action.scope().branchId() == null
            ? "main"
            : action.scope().branchId();
    var draft =
        new Draft(
            "S05",
            subjectKey,
            semanticPredicate,
            branch,
            action.actionId(),
            4,
            true,
            true,
            true,
            tool.updatedAt());
    draft.relatedActionIds.add(action.actionId());
    draft.addBase(basis);
    draft.title = keyed(titleKey);
    draft.principleKey = principleKey;
    draft.relation = "NOT_APPLICABLE";
    draft.dispatch = "UNKNOWN";
    draft.mechanismKeys.add("teaching.mechanism.s05");
    draft.occurrenceIds.add("occ_gw_" + action.actionId());
    return draft;
  }

  private static void addS05ToolStatus(Draft draft, ToolData tool, String basisId) {
    if (tool.status() == null || tool.status().isBlank()) return;
    draft.facts.add(
        keyed(
            "teaching.s05.fact.toolRecordedStatus",
            slot("status", "ENUM", tool.status(), List.of(basisId))));
  }

  private static void attachCasPrompt(
      Draft draft,
      ToolData tool,
      String basisId,
      String expected,
      String actual,
      String correctSemanticKey,
      String recordedStatus) {
    var expectedSlot = slot("expected", "VERSION", expected, List.of(basisId));
    var actualSlot = slot("actual", "VERSION", actual, List.of(basisId));
    boolean match = expected.equals(actual);
    String correctFeedbackKey =
        "MATCH_ALLOW".equals(correctSemanticKey)
            ? "teaching.s05.feedback.casMatchAllowCorrect"
            : "teaching.s05.feedback.casMismatchDenyCorrect";
    var correct = List.of(keyed(correctFeedbackKey, expectedSlot, actualSlot));
    var wrong = new LinkedHashMap<String, List<KeyedDto>>();
    for (var semantic : List.of("MATCH_ALLOW", "MISMATCH_DENY", "NOT_CHECKED")) {
      if (semantic.equals(correctSemanticKey)) continue;
      String key =
          match
              ? "teaching.s05.feedback.casWrongWhenEqual"
              : "teaching.s05.feedback.casWrongWhenDifferent";
      wrong.put(semantic, List.of(keyed(key, expectedSlot, actualSlot)));
    }
    var pair =
        TeachingPromptSupport.build(
            TeachingCodec.join(
                "prompt.S05.v2",
                "cas",
                tool.id(),
                expected,
                actual,
                recordedStatus,
                correctSemanticKey),
            RULE_VERSION,
            "LOCATE",
            keyed("teaching.s05.question.casOutcome"),
            casOptions(),
            correctSemanticKey,
            null,
            correct,
            wrong,
            List.of(),
            correct,
            List.of(basisId));
    draft.plan = pair.plan();
    draft.guidedPrompt = pair.guided();
    draft.independentPrompt = pair.independent();
  }

  private static List<Option> casOptions() {
    return List.of(
        new Option(
            "MATCH_ALLOW", "teaching.s05.choice.casMatchAllow", List.of(), List.of(), List.of()),
        new Option(
            "MISMATCH_DENY",
            "teaching.s05.choice.casMismatchDeny",
            List.of(),
            List.of(),
            List.of()),
        new Option(
            "NOT_CHECKED", "teaching.s05.choice.casNotChecked", List.of(), List.of(), List.of()));
  }

  private static void attachByteLimitPrompt(
      Draft draft,
      ToolData tool,
      String basisId,
      long actualBytes,
      long maxBytes,
      String correctSemanticKey,
      String recordedStatus) {
    var actualSlot = slot("actualBytes", "COUNT", Long.toString(actualBytes), List.of(basisId));
    var maxSlot = slot("maxBytes", "COUNT", Long.toString(maxBytes), List.of(basisId));
    boolean within = actualBytes <= maxBytes;
    var correct =
        List.of(
            keyed(
                within
                    ? "teaching.s05.feedback.byteWithinCorrect"
                    : "teaching.s05.feedback.byteTooLargeCorrect",
                actualSlot,
                maxSlot));
    var wrong = new LinkedHashMap<String, List<KeyedDto>>();
    for (var semantic : List.of("WITHIN_LIMIT", "TOO_LARGE", "NOT_APPLICABLE")) {
      if (semantic.equals(correctSemanticKey)) continue;
      wrong.put(
          semantic,
          List.of(
              keyed(
                  within
                      ? "teaching.s05.feedback.byteWrongWhenWithin"
                      : "teaching.s05.feedback.byteWrongWhenTooLarge",
                  actualSlot,
                  maxSlot)));
    }
    var pair =
        TeachingPromptSupport.build(
            TeachingCodec.join(
                "prompt.S05.v2",
                "byteLimit",
                tool.id(),
                Long.toString(actualBytes),
                Long.toString(maxBytes),
                recordedStatus,
                correctSemanticKey),
            RULE_VERSION,
            "LOCATE",
            keyed("teaching.s05.question.byteLimit"),
            List.of(
                new Option(
                    "WITHIN_LIMIT",
                    "teaching.s05.choice.byteWithinLimit",
                    List.of(),
                    List.of(),
                    List.of()),
                new Option(
                    "TOO_LARGE",
                    "teaching.s05.choice.byteTooLarge",
                    List.of(),
                    List.of(),
                    List.of()),
                new Option(
                    "NOT_APPLICABLE",
                    "teaching.s05.choice.byteNotApplicable",
                    List.of(),
                    List.of(),
                    List.of())),
            correctSemanticKey,
            null,
            correct,
            wrong,
            List.of(),
            correct,
            List.of(basisId));
    draft.plan = pair.plan();
    draft.guidedPrompt = pair.guided();
    draft.independentPrompt = pair.independent();
  }

  private static int firstGatewayDeny(List<GatewayCheck> checks) {
    for (int i = 0; i < checks.size(); i++) {
      String status = checks.get(i).status();
      if (status != null && "DENY".equalsIgnoreCase(status.trim())) return i;
    }
    return -1;
  }

  private static int indexOfGate(List<GatewayCheck> checks, String gate) {
    for (int i = 0; i < checks.size(); i++) {
      if (gate.equalsIgnoreCase(checks.get(i).gate())) return i;
    }
    return -1;
  }

  private static BasisDto gatewayBasis(
      ActionRef action, String toolId, GatewayCheck check, int ordinal) {
    String occurrence = "gateway:" + toolId + "#" + ordinal + ":" + check.gate();
    String id =
        "b_gw_"
            + TeachingCodec.shortHash(
                24,
                "teaching.basis.gateway.v2",
                action.actionId(),
                toolId,
                Integer.toString(ordinal),
                check.gate());
    return new BasisDto(
        id,
        action.actionId(),
        action.revision(),
        action.scope(),
        "CHECK",
        occurrence,
        null,
        null,
        "ACTION",
        "GATEWAY_CHECK",
        COVERAGE_COMPLETE);
  }

  private static String evidenceText(GatewayCheck check, String key) {
    if (check == null || check.evidence() == null) return null;
    Object value = check.evidence().get(key);
    if (value == null) return null;
    String text = String.valueOf(value).trim();
    return text.isEmpty() ? null : text;
  }

  private static Long evidenceLong(GatewayCheck check, String key) {
    if (check == null || check.evidence() == null) return null;
    Object value = check.evidence().get(key);
    if (value == null) return null;
    if (value instanceof Number number) return number.longValue();
    try {
      return Long.parseLong(String.valueOf(value).trim());
    } catch (NumberFormatException ignored) {
      return null;
    }
  }
}
