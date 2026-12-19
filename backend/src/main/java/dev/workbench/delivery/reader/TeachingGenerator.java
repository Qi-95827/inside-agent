package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.SnapshotWatermarkDto;
import dev.workbench.delivery.reader.TeachingDtos.FeedbackDto;
import dev.workbench.delivery.reader.TeachingDtos.FocusDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.SummaryDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingCardDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingPageDto;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.store.TeachingSnapshot;
import java.math.BigInteger;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;

/**
 * 2.2 对照投影的编排层：纯规则候选 → 按焦点过滤 → 稳定排序去重 → 主卡与最多两项异机制摘要。
 *
 * <p>此层不读取内容正文、不访问数据库、不调用模型；相同快照、焦点与规则版本产生相同顺序与标识。
 */
final class TeachingGenerator {
  static final String SCHEMA = "2.2";
  static final String RULE_SET_VERSION = TeachingRules.RULE_SET_VERSION;

  private TeachingGenerator() {}

  enum FocusKind {
    OUTCOME,
    ACTION,
    BRANCH
  }

  record Focus(FocusKind kind, String actionId, String branchId) {
    static Focus outcome() {
      return new Focus(FocusKind.OUTCOME, null, null);
    }

    static Focus action(String actionId) {
      return new Focus(FocusKind.ACTION, actionId, null);
    }

    static Focus branch(String branchId) {
      return new Focus(FocusKind.BRANCH, null, branchId);
    }

    FocusDto dto() {
      return new FocusDto(kind.name(), actionId, branchId);
    }
  }

  record Candidate(
      String ruleKey,
      int ruleVersion,
      String semanticKey,
      String subjectKey,
      String branchId,
      String anchorActionId,
      Set<String> relatedActionIds,
      int priority,
      boolean targetDirect,
      boolean twoSided,
      boolean concreteDiff,
      String observedOrder,
      TeachingCardDto guided,
      TeachingCardDto independent,
      TeachingPromptSupport.Plan promptPlan,
      boolean ready) {
    String cardId() {
      return guided.cardId();
    }

    TeachingCardDto cardFor(String mode) {
      return "INDEPENDENT".equals(mode) ? independent : guided;
    }
  }

  record Projection(
      TeachingPageDto page,
      String factFingerprint,
      Map<String, Candidate> byCardId,
      String effectiveMode) {}

  private static final Comparator<Candidate> CANDIDATE_ORDER =
      Comparator.comparingInt(Candidate::priority)
          .thenComparing(c -> c.targetDirect() ? 0 : 1)
          .thenComparing(c -> c.twoSided() ? 0 : 1)
          .thenComparing(c -> c.concreteDiff() ? 0 : 1)
          .thenComparing(c -> c.observedOrder() == null ? 1 : 0)
          .thenComparing(c -> c.observedOrder() == null ? "" : c.observedOrder())
          .thenComparing(Candidate::ruleKey, TeachingRules::compareUtf8)
          .thenComparing(Candidate::semanticKey, TeachingRules::compareUtf8);

  /** 迁移首轮只可收紧；任何请求都不能把强制独立作答放宽回引导态。 */
  static String effectiveMode(String requestedMode, boolean blindForced) {
    if (blindForced) return "INDEPENDENT";
    return "INDEPENDENT".equals(requestedMode) ? "INDEPENDENT" : "GUIDED";
  }

  static Projection project(
      TeachingSnapshot snapshot, Focus focus, String requestedMode, boolean blindForced) {
    var index = new TeachingEvidenceIndex(snapshot);
    validateFocus(index, focus);
    String mode = effectiveMode(requestedMode, blindForced);
    var raw = new ArrayList<>(TeachingRuleBook.buildCandidates(index));
    raw.removeIf(candidate -> !matchesFocus(candidate, focus));
    raw.sort(CANDIDATE_ORDER);
    // 终点保留全局机制排序；用户选中具体动作时，先看该对象最相关的机制。
    // 稳定排序只改变同一动作内的专题优先序，不凭空创造候选，也不改变全局首页。
    if (focus.kind() == FocusKind.ACTION) {
      raw.sort(Comparator.comparingInt(c -> focusPreference(focus.actionId(), c.ruleKey())));
    }
    var ranked = new ArrayList<Candidate>();
    var seenSemantic = new java.util.HashSet<String>();
    for (var candidate : raw) {
      if (seenSemantic.add(candidate.semanticKey())) ranked.add(candidate);
    }
    var byCard = new LinkedHashMap<String, Candidate>();
    for (var candidate : ranked) byCard.putIfAbsent(candidate.cardId(), candidate);

    String state;
    Candidate primary = ranked.isEmpty() ? null : ranked.getFirst();
    KeyedDto notice = null;
    if (primary == null) {
      if (index.isEmpty()) {
        state = "EMPTY";
        notice = new KeyedDto("teaching.notice.empty", List.of());
      } else {
        state = "GAP";
        notice =
            new KeyedDto(
                focus.kind() == FocusKind.ACTION
                    ? "teaching.notice.noActionContrast"
                    : "teaching.notice.noVisibleContrast",
                List.of());
      }
    } else {
      state = primary.ready() ? "READY" : "GAP";
    }
    var others = new ArrayList<SummaryDto>();
    if (primary != null) {
      var seenRules = new java.util.LinkedHashSet<String>();
      seenRules.add(primary.ruleKey());
      for (int i = 1; i < ranked.size() && others.size() < 2; i++) {
        var candidate = ranked.get(i);
        if (!seenRules.add(candidate.ruleKey())) continue;
        var card = candidate.cardFor(mode);
        others.add(
            new SummaryDto(card.cardId(), card.ruleKey(), card.title(), card.anchorActionId()));
      }
    }
    // others 只给首屏最多两项异机制摘要；related 保存排序截断前的全部候选（首卡除外），
    // 供界面按需列出并按 cardId + snapshotToken 读取，避免排位靠后的真实机制从用户路径消失。
    var related = new ArrayList<SummaryDto>();
    for (int i = 1; i < ranked.size(); i++) {
      var card = ranked.get(i).cardFor(mode);
      related.add(
          new SummaryDto(card.cardId(), card.ruleKey(), card.title(), card.anchorActionId()));
    }
    String fingerprint = factFingerprint(index);
    var watermark =
        new SnapshotWatermarkDto(
            Long.toString(snapshot.evidenceVersion()),
            Long.toString(snapshot.lastRunSeq()),
            index.allActionIds.size());
    var page =
        new TeachingPageDto(
            SCHEMA,
            state,
            focus.dto(),
            mode,
            watermark,
            null,
            RULE_SET_VERSION,
            primary == null ? null : primary.cardFor(mode),
            List.copyOf(others),
            List.copyOf(related),
            notice);
    return new Projection(page, fingerprint, java.util.Collections.unmodifiableMap(byCard), mode);
  }

  static void validateFocus(TeachingEvidenceIndex index, Focus focus) {
    if (focus == null || focus.kind() == null) throw new IllegalArgumentException("缺少教学焦点。");
    switch (focus.kind()) {
      case OUTCOME -> {
        if (focus.actionId() != null || focus.branchId() != null) {
          throw new IllegalArgumentException("OUTCOME 焦点不接受动作或分支。");
        }
      }
      case ACTION -> {
        if (focus.actionId() == null
            || focus.actionId().isBlank()
            || focus.branchId() != null
            || !index.allActionIds.contains(focus.actionId())) {
          throw new IllegalArgumentException("动作不属于当前运行或焦点参数无效。");
        }
      }
      case BRANCH -> {
        if (focus.branchId() == null
            || focus.branchId().isBlank()
            || focus.actionId() != null
            || !index.focusedBranch(focus.branchId())) {
          throw new IllegalArgumentException("分支不属于当前运行或焦点参数无效。");
        }
      }
    }
  }

  private static boolean matchesFocus(Candidate candidate, Focus focus) {
    return switch (focus.kind()) {
      case OUTCOME -> true;
      case BRANCH -> candidate.branchId().equals(focus.branchId());
      case ACTION ->
          candidate.anchorActionId().equals(focus.actionId())
              || candidate.relatedActionIds().contains(focus.actionId());
    };
  }

  /** 动作局部优先级。HANDOFF 先讲交接，工具请求先讲调用，工具执行先讲网关，模型派发可直达上下文， 计划节点先讲依赖；其它机制仍按全局顺序出现在 related 中，不丢失。 */
  private static int focusPreference(String actionId, String ruleKey) {
    if (actionId == null || ruleKey == null) return 100;
    String preferred;
    if (actionId.startsWith("act_ho_")) preferred = "S03";
    else if (actionId.startsWith("act_req_")) preferred = "S04";
    else if (actionId.startsWith("act_tc_")) preferred = "S05";
    else if (actionId.startsWith("act_mc_")) preferred = "S06";
    else if (actionId.startsWith("act_node_")) preferred = "S01";
    else return 100;
    return preferred.equals(ruleKey) ? 0 : 100;
  }

  /** 对同一水位重新求得的候选执行真实判分。反馈只读服务端保留的判据，不使用前端传入的正确答案。 */
  static FeedbackDto evaluate(Candidate candidate, String op, String choiceId, String count) {
    if (candidate == null) throw new IllegalArgumentException("题目不属于当前范围。");
    var plan = candidate.promptPlan();
    if (plan == null) throw new IllegalArgumentException("当前卡片没有可判定的练习。");
    if ("REVEAL".equals(op)) {
      if ((choiceId != null && !choiceId.isEmpty()) || (count != null && !count.isEmpty())) {
        throw new IllegalArgumentException("主动揭示不能同时提交答案。");
      }
      return new FeedbackDto(
          candidate.cardId(),
          plan.promptId(),
          "REVEALED",
          plan.revealExplanation(),
          plan.highlightBasisIds(),
          "RETURN",
          candidate.guided());
    }
    if (!"ANSWER".equals(op)) throw new IllegalArgumentException("不支持的作答操作。");
    boolean correct;
    List<KeyedDto> explanation;
    List<String> highlight;
    if (plan.expectedCount() != null) {
      if ((choiceId != null && !choiceId.isBlank())
          || count == null
          || !count.matches("[0-9]{1,9}")) {
        throw new IllegalArgumentException("计数题只接受非负十进制整数字符串。");
      }
      correct = new BigInteger(count).equals(BigInteger.valueOf(plan.expectedCount()));
      explanation =
          correct
              ? plan.correctExplanation()
              : plan.compareWrongExplanation().isEmpty()
                  ? plan.correctExplanation()
                  : plan.compareWrongExplanation();
      highlight = plan.highlightBasisIds();
    } else {
      if (choiceId == null || !plan.allowedChoiceIds().contains(choiceId)) {
        throw new IllegalArgumentException("选项不属于当前服务端重建的题目。");
      }
      if (count != null && !count.isEmpty()) {
        throw new IllegalArgumentException("选择题不能同时提交计数。");
      }
      correct = choiceId.equals(plan.correctChoiceId());
      explanation =
          correct
              ? plan.correctExplanation()
              : plan.wrongExplanationByChoiceId().getOrDefault(choiceId, plan.correctExplanation());
      highlight =
          correct
              ? plan.highlightBasisIds()
              : plan.wrongHighlightByChoiceId().getOrDefault(choiceId, plan.highlightBasisIds());
    }
    return new FeedbackDto(
        candidate.cardId(),
        plan.promptId(),
        correct ? "CORRECT" : "INCORRECT",
        List.copyOf(explanation),
        List.copyOf(highlight),
        correct ? "TRANSFER" : "RETRY",
        null);
  }

  /**
   * 实际使用的有序事实指纹：只包含教学规则可读取的稳定元数据，不含任务文案、文件名、课程 ID 或模型答复正文。
   * 新记录、修订、派发证据、来源附表或运行状态变化都会改变指纹；无关展示字段改名不改变判断身份。
   */
  static String factFingerprint(TeachingEvidenceIndex index) {
    var snapshot = index.snapshot;
    var payload = new LinkedHashMap<String, Object>();
    payload.put("schema", SCHEMA);
    payload.put("ruleSet", RULE_SET_VERSION);
    payload.put("runId", index.runId);
    payload.put("status", snapshot.run().status().name());
    payload.put("stopCause", snapshot.stopCause());
    var records = new ArrayList<Object>();
    var sortedRecords = new ArrayList<>(index.recordsInTrustedOrder);
    sortedRecords.sort(
        Comparator.comparing(
                (dev.workbench.store.ReaderProjectionStore.RecordView r) ->
                    r.recordId() == null ? "" : r.recordId(),
                TeachingRules::compareUtf8)
            .thenComparingInt(dev.workbench.store.ReaderProjectionStore.RecordView::revision));
    for (var rec : sortedRecords) {
      var row = new LinkedHashMap<String, Object>();
      row.put("recordId", rec.recordId());
      row.put("revision", rec.revision());
      row.put("planVersionId", rec.planVersionId());
      row.put("nodeId", rec.nodeId());
      row.put("attemptId", rec.attemptId());
      row.put("agentId", rec.agentId());
      row.put("branchId", rec.branchId());
      row.put("sourceKind", rec.sourceKind());
      row.put("sourceId", rec.sourceId());
      row.put("dispatchOrdinal", rec.dispatchOrdinal());
      row.put("direction", rec.direction());
      row.put("captureState", rec.captureState());
      row.put("format", rec.format());
      row.put("representation", rec.representation());
      row.put("maskVersion", rec.maskVersion());
      row.put("storedBytes", rec.storedBytes());
      row.put("originalBytes", rec.originalBytes());
      row.put("gapCode", rec.gapCode());
      row.put("createdAt", rec.createdAt());
      records.add(row);
    }
    payload.put("records", records);
    var blocks = new ArrayList<Object>();
    for (var entry : new TreeMap<>(index.blocksByGlobalKey).entrySet()) {
      var blk = entry.getValue();
      var row = new LinkedHashMap<String, Object>();
      row.put("key", entry.getKey());
      row.put("messageIndex", blk.messageIndex());
      row.put("blockIndex", blk.blockIndex());
      row.put("role", blk.role());
      row.put("blockKind", blk.blockKind());
      row.put("requestRef", blk.requestRef());
      row.put("providerToolCallId", blk.providerToolCallId());
      row.put("sourceToolCallId", blk.sourceToolCallId());
      row.put("digest", blk.digest());
      row.put("startByte", blk.startByte());
      row.put("endByte", blk.endByte());
      row.put("coverage", blk.coverage());
      blocks.add(row);
    }
    payload.put("blocks", blocks);
    var links = new ArrayList<Object>();
    var sortedLinks = new ArrayList<>(index.validLinks);
    sortedLinks.sort(
        Comparator.comparing(
            (dev.workbench.store.ReaderProjectionStore.LinkView l) ->
                l.linkId() == null ? "" : l.linkId(),
            TeachingRules::compareUtf8));
    for (var link : sortedLinks) {
      var row = new LinkedHashMap<String, Object>();
      row.put("linkId", link.linkId());
      row.put("fromRecordId", link.fromRecordId());
      row.put("fromRevision", link.fromRevision());
      row.put("fromBlockId", link.fromBlockId());
      row.put("toRecordId", link.toRecordId());
      row.put("toRevision", link.toRevision());
      row.put("toBlockId", link.toBlockId());
      row.put("kind", link.kind());
      row.put("basisRef", link.basisRef());
      row.put("ruleVersion", link.ruleVersion());
      links.add(row);
    }
    payload.put("links", links);
    var tools = new ArrayList<Object>();
    var sortedTools = new ArrayList<>(index.tools.values());
    sortedTools.sort(
        Comparator.comparing(t -> t.id() == null ? "" : t.id(), TeachingRules::compareUtf8));
    for (var tool : sortedTools) {
      var row = new LinkedHashMap<String, Object>();
      row.put("id", tool.id());
      row.put("status", tool.status());
      row.put("agentId", tool.agentId());
      row.put("toolName", tool.toolName());
      row.put("createdAt", tool.createdAt());
      row.put("updatedAt", tool.updatedAt());
      row.put("resourceVersion", tool.resourceVersion());
      row.put("modelCallId", tool.modelCallId());
      row.put("providerToolCallId", tool.providerToolCallId());
      row.put("requestRef", tool.requestRef());
      row.put("ambiguous", index.ambiguousToolIds.contains(tool.id()));
      tools.add(row);
    }
    payload.put("tools", tools);
    var gateway = new ArrayList<Object>();
    var gatewayKeys = new ArrayList<>(index.gatewayChecksByTool.keySet());
    gatewayKeys.sort(TeachingRules::compareUtf8);
    for (var toolId : gatewayKeys) {
      var row = new LinkedHashMap<String, Object>();
      row.put("toolCallId", toolId);
      var checks = new ArrayList<Object>();
      for (GatewayCheck check : index.gatewayChecksByTool.get(toolId)) {
        var c = new LinkedHashMap<String, Object>();
        c.put("gate", check.gate());
        c.put("label", check.label());
        c.put("status", check.status());
        c.put("detail", check.detail());
        c.put("durationMs", check.durationMs());
        c.put("evidence", check.evidence());
        checks.add(c);
      }
      row.put("checks", checks);
      gateway.add(row);
    }
    payload.put("gatewayChecks", gateway);
    var models = new ArrayList<Object>();
    var sortedModels = new ArrayList<>(snapshot.models());
    sortedModels.sort(
        Comparator.comparing(
                (dev.workbench.persistence.repository.view.ModelData m) ->
                    m.id() == null ? "" : m.id(),
                TeachingRules::compareUtf8)
            .thenComparing(
                m -> m.createdAt() == null ? "" : m.createdAt(), TeachingRules::compareUtf8));
    for (var model : sortedModels) {
      var row = new LinkedHashMap<String, Object>();
      row.put("id", model.id());
      row.put("status", model.status());
      row.put("createdAt", model.createdAt());
      row.put("updatedAt", model.updatedAt());
      row.put("agentId", model.agentId());
      row.put("inputTokens", model.inputTokens());
      row.put("outputTokens", model.outputTokens());
      row.put("durationMs", model.durationMs());
      models.add(row);
    }
    payload.put("models", models);
    var nodes = new ArrayList<Object>();
    var sortedNodes = new ArrayList<>(snapshot.planNodes());
    sortedNodes.sort(
        Comparator.comparing(
            n -> n.nodeId() == null ? "" : n.nodeId(), TeachingRules::compareUtf8));
    for (var node : sortedNodes) {
      var row = new LinkedHashMap<String, Object>();
      row.put("nodeId", node.nodeId());
      row.put("sequence", node.sequence());
      row.put("phase", node.phase());
      row.put("role", node.role());
      row.put("status", node.status());
      row.put("agentId", node.agentId());
      row.put("planVersionId", node.planVersionId());
      row.put("workspaceRead", node.workspaceRead());
      row.put("workspaceWrite", node.workspaceWrite());
      var deps = new ArrayList<>(node.dependencyIds());
      deps.sort(TeachingRules::compareUtf8);
      row.put("dependencyIds", deps);
      row.put("startedAt", node.startedAt());
      row.put("finishedAt", node.finishedAt());
      nodes.add(row);
    }
    payload.put("planNodes", nodes);
    var handoffs = new ArrayList<Object>();
    for (var handoff : snapshot.handoffs()) {
      var row = new LinkedHashMap<String, Object>();
      row.put("acceptedAt", handoff.acceptedAt());
      row.put("senderAttempt", handoff.senderAttempt());
      row.put("senderNode", handoff.senderNode());
      row.put("senderAgent", handoff.senderAgent());
      row.put("dependencyId", handoff.dependencyId());
      row.put("receiverAttempt", handoff.receiverAttempt());
      row.put("receiverNode", handoff.receiverNode());
      row.put("receiverAgent", handoff.receiverAgent());
      row.put("sourceRunId", handoff.sourceRunId());
      handoffs.add(row);
    }
    payload.put("handoffs", handoffs);
    var assemblies = new ArrayList<Object>();
    for (var assembly : snapshot.assemblies()) {
      var row = new LinkedHashMap<String, Object>();
      row.put("agentId", assembly.agentId());
      row.put("recordedAt", assembly.recordedAt());
      row.put("definitionId", assembly.definitionId());
      row.put("definitionVersion", assembly.definitionVersion());
      var names =
          new ArrayList<>(assembly.toolNames() == null ? List.<String>of() : assembly.toolNames());
      names.sort(TeachingRules::compareUtf8);
      row.put("toolNames", names);
      var skills =
          new ArrayList<>(assembly.skillIds() == null ? List.<String>of() : assembly.skillIds());
      skills.sort(TeachingRules::compareUtf8);
      row.put("skillIds", skills);
      row.put("roleProfile", assembly.roleProfile());
      assemblies.add(row);
    }
    payload.put("assemblies", assemblies);
    var approvals = new ArrayList<Object>();
    for (var approval : snapshot.pendingApprovals()) {
      var row = new LinkedHashMap<String, Object>();
      row.put("id", approval.id());
      row.put("nodeId", approval.nodeId());
      row.put("agentId", approval.agentId());
      row.put("toolName", approval.toolName());
      row.put("toolVersion", approval.toolVersion());
      row.put("status", approval.status());
      approvals.add(row);
    }
    payload.put("pendingApprovals", approvals);
    var origins = new ArrayList<Object>();
    for (var origin : snapshot.inputOrigins()) {
      var row = new LinkedHashMap<String, Object>();
      row.put("originKey", origin.originKey());
      row.put("recordId", origin.recordId());
      row.put("revision", origin.revision());
      row.put("blockId", origin.blockId());
      row.put("receiverAttemptId", origin.receiverAttemptId());
      row.put("dependencyNodeId", origin.dependencyNodeId());
      row.put("sourceKind", origin.sourceKind());
      row.put("sourceNodeId", origin.sourceNodeId());
      row.put("sourceExecutionId", origin.sourceExecutionId());
      row.put("inputOrdinal", origin.inputOrdinal());
      row.put("fieldKind", origin.fieldKind());
      row.put("receiptKey", origin.receiptKey());
      row.put("relationKind", origin.relationKind());
      row.put("schemaVersion", origin.schemaVersion());
      origins.add(row);
    }
    payload.put("inputOrigins", origins);
    return TeachingCodec.canonicalDigest(payload);
  }
}
