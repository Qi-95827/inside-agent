package dev.workbench.planning;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.ExecutionScope;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.framework.planning.PlanCandidateModel;
import dev.workbench.persistence.entity.PlanCandidateEntity;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.FutureTask;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 候选生成：保存生成请求、异步调用模型、自修复式校验与结算，以及生成中状态的收口（取消、启动中断、停机）。
 *
 * <p>生成请求先持久化再异步调用模型，页面轮询状态。候选只做建议：服务端校验通过才进入
 * READY，任何状态都不会创建任务、运行、节点、工作区或工具授权。取消与结算都使用状态条件更新，晚到的模型响应不能覆盖用户取消或新输入造成的过期。
 */
class PlanCandidateGenerationService {
  private static final String DEFAULT_INSTRUCTIONS =
      dev.workbench.framework.prompt.PromptResourceLoader.load("planning/plan-candidate.md");

  /** 计划正文上限：同时约束首次解析与有界修复的输入规模。 */
  private static final int MAX_PLAN_TEXT = 200_000;

  /** 修复提示回传的原文片段上限，避免把超长错误输出再喂回模型。 */
  private static final int MAX_REPAIR_EXCERPT = 4_000;

  private final PlanCandidateStoreService store;
  private final PlanCandidateWorkspaceService workspaces;
  private final PlanCandidateValidator validator;
  private final PlanCandidateModel model;

  /** 零外呼的本地规则规划器；{@code MOCK}/{@code LOCAL} 模式只走这里。 */
  private final LocalPlanCandidatePlanner localPlanner = new LocalPlanCandidatePlanner();

  private final ExecutionScopeResolver scopes;
  private final dev.workbench.ownership.OwnershipService ownership;
  private final dev.workbench.privateagent.PrivateAgentCatalog privateAgents;
  private final dev.workbench.modelconnection.ModelConnectionService connections;
  private final dev.workbench.modelconnection.ModelPolicyService modelPolicies;
  private final ObjectMapper json;
  private final TransactionTemplate tx;
  private final ExecutorService executor;

  /** 排队或生成中的候选任务；取消时同时中断队列中的任务，避免无谓的模型调用。 */
  private final Map<String, Future<?>> pending = new ConcurrentHashMap<>();

  PlanCandidateGenerationService(
      PlanCandidateStoreService store,
      PlanCandidateWorkspaceService workspaces,
      PlanCandidateValidator validator,
      PlanCandidateModel model,
      ExecutionScopeResolver scopes,
      dev.workbench.ownership.OwnershipService ownership,
      dev.workbench.privateagent.PrivateAgentCatalog privateAgents,
      dev.workbench.modelconnection.ModelConnectionService connections,
      dev.workbench.modelconnection.ModelPolicyService modelPolicies,
      ObjectMapper json,
      TransactionTemplate tx,
      ExecutorService executor) {
    this.store = store;
    this.workspaces = workspaces;
    this.validator = validator;
    this.model = model;
    this.scopes = scopes;
    this.ownership = ownership;
    this.privateAgents = privateAgents;
    this.connections = connections;
    this.modelPolicies = modelPolicies;
    this.json = json;
    this.tx = tx;
    this.executor = executor;
  }

  /**
   * 保存一次生成请求并异步调用模型。
   *
   * <p>同一归属下相同请求标识与相同输入返回原候选；内容不同则冲突。声明了前一候选时沿用其组，让同组旧候选在提交新输入后过期。
   */
  synchronized PlanCandidateService.CandidateView generate(
      PlanCandidateService.GenerateRequest request) {
    Objects.requireNonNull(request, "生成请求不能为空");
    PlanCandidateInput input = Objects.requireNonNull(request.input(), "任务输入不能为空");
    ExecutionScope scope = scopes.current();
    if (input.workspaceId() != null) ownership.requireWorkspace(input.workspaceId());
    // 目录授权（含整个工作区 "."）先展开并冻结，后续摘要、快照与模型输入都使用同一份有效文件集合。
    input = workspaces.expandDirectories(input);
    // 外呼前完成显式路由：白名单模式之外一律拒绝，绝不为旧客户端回退默认连接或宿主机密钥。
    PlanningRoute route = planningRoute(input);
    input = input.withPlanningRoute(route.mode(), route.connectionId());
    String requestId = requestId(request.requestId());
    String inputSha = input.sha256();
    var existing = store.findByRequestId(scope.ownerScopeKey(), requestId);
    if (existing.isPresent()) {
      var row = existing.get();
      if (!row.getInputSha256().equals(inputSha))
        throw new PlanCandidateConflictException("请求标识已用于不同的任务输入，请换一个请求标识或读取原候选。");
      return store.view(row);
    }
    PlanCandidateWorkspaceService.WorkspaceSnapshot snapshot =
        input.workspaceId() == null
            ? PlanCandidateWorkspaceService.WorkspaceSnapshot.EMPTY
            : workspaces.snapshot(input);
    PlanCandidateEntity previous = previous(scope, request.previousCandidateId());
    String groupId = resolveGroup(scope, request.draftKey(), previous, input);
    String inputJson = store.write(input);
    // 在发起模型调用前冻结短引用、精确版本和摘要；等待期间发布新版本不影响同一响应。
    PlanningAgentSnapshot planning = planningAgents(input, scope.ownerScopeKey());
    PlanCandidateService.CandidateView created =
        tx.execute(
            status ->
                createRow(
                    scope,
                    groupId,
                    requestId,
                    inputSha,
                    inputJson,
                    store.write(planning),
                    snapshot,
                    previous));
    submit(created.id(), input);
    return created;
  }

  /** 本次规划实际使用的模式与已校验连接；{@code mode} 为归一化后的白名单值。 */
  private record PlanningRoute(String mode, String connectionId) {}

  /**
   * 在调度任何模型之前做显式路由。
   *
   * <p>{@code MOCK}/{@code LOCAL} 只使用零外呼的本地规则规划器；{@code USER} 必须携带并通过当前用户
   * 已启用的连接校验，失效/停用/无权使用一律直接拒绝且绝不改选其他连接；{@code DEEPSEEK} 只有显式声明
   * 且通过宿主机密钥校验时才允许。旧客户端未声明规划模式时（即使误携带执行模型连接），一律安全降级为 本地规则并剥离连接，绝不静默外呼默认 BYOK、旧连接或宿主机全局密钥。
   */
  private PlanningRoute planningRoute(PlanCandidateInput input) {
    String mode = input.planningModelMode();
    String connectionId = input.modelConnectionId();
    if (mode == null) return new PlanningRoute("LOCAL", null);
    return switch (mode) {
      case "MOCK", "LOCAL" -> {
        if (connectionId != null) throw new IllegalArgumentException("本地规则规划不能同时指定模型连接。");
        // MOCK 属于内置模拟模式：生产默认关闭，只放行纯本地规则 LOCAL。
        if ("MOCK".equals(mode) && modelPolicies != null)
          modelPolicies.requireMockAllowed("候选计划生成");
        yield new PlanningRoute(mode, null);
      }
      case "USER" -> {
        if (connectionId == null) throw new IllegalArgumentException("使用自带 Key 规划时必须选择模型连接。");
        if (connections == null) throw new IllegalStateException("模型连接服务不可用，无法使用自带 Key 规划。");
        yield new PlanningRoute(mode, connections.requireEnabledOwned(connectionId));
      }
      case "DEEPSEEK" -> {
        if (connectionId != null) throw new IllegalArgumentException("宿主机内置模型不能同时指定自带 Key 连接。");
        if (modelPolicies != null) modelPolicies.requireHostLegacyAllowed("候选计划生成");
        if (connections != null && model.usesHostLegacyKey()) connections.requireLegacyKeyAccess();
        yield new PlanningRoute(mode, null);
      }
      default -> throw new IllegalArgumentException("规划模型模式无效。");
    };
  }

  /** 声明了前一候选时沿用其组；草稿分组不一致时拒绝，避免旧候选跨草稿过期。 */
  private static String resolveGroup(
      ExecutionScope scope,
      String draftKeyValue,
      PlanCandidateEntity previous,
      PlanCandidateInput input) {
    String draftKey = draftKey(draftKeyValue);
    String draftGroup = draftKey == null ? null : draftKeyGroup(scope, draftKey);
    if (previous != null && draftGroup != null && !previous.getGroupId().equals(draftGroup))
      throw new IllegalArgumentException("候选分组与上一份候选不一致，请重新打开草稿后再生成。");
    return previous == null
        ? (draftGroup == null ? inputGroup(scope, input) : draftGroup)
        : previous.getGroupId();
  }

  private PlanCandidateService.CandidateView createRow(
      ExecutionScope scope,
      String groupId,
      String requestId,
      String inputSha,
      String inputJson,
      String planningJson,
      PlanCandidateWorkspaceService.WorkspaceSnapshot snapshot,
      PlanCandidateEntity previous) {
    int version = store.latestInputVersion(groupId) + 1;
    String id = UUID.randomUUID().toString();
    var row =
        new PlanCandidateEntity(
            id,
            scope.ownerScopeKey(),
            scope.actorKey(),
            groupId,
            version,
            requestId,
            previous == null ? null : previous.getId(),
            PlanCandidateDraft.PROTOCOL_VERSION,
            inputSha,
            inputJson,
            snapshot.fingerprint(),
            snapshot.fileVersionsJson(),
            PlanCandidateStatus.GENERATING.name(),
            Instant.now().toString());
    row.setAgentAliasesJson(planningJson);
    store.save(row);
    // 新输入版本提交后，同组仍可确认的旧候选立即过期；失败与取消保留原状态供追溯。
    store.markGroupStale(groupId, id);
    return store.view(row);
  }

  /** 提交线程池；拒绝时立即按条件结算为失败并释放内存引用。 */
  private void submit(String id, PlanCandidateInput input) {
    var task =
        new FutureTask<Void>(
            () -> {
              try {
                propose(id, input);
              } finally {
                pending.remove(id);
              }
              return null;
            });
    pending.put(id, task);
    try {
      executor.execute(task);
    } catch (RuntimeException e) {
      pending.remove(id);
      store.settle(
          id,
          PlanCandidateStatus.FAILED,
          null,
          null,
          null,
          List.of("执行队列已满，候选未开始生成；同组旧候选已因新输入版本变为 STALE，可直接重试。"),
          null);
      throw new IllegalStateException("规划执行队列已满，候选已标记失败，请稍后重试。", e);
    }
  }

  /** 取消只对生成中的候选生效；已结算候选保持原状态。 */
  PlanCandidateService.CandidateView cancel(String id) {
    ExecutionScope scope = scopes.current();
    var row = store.requireById(id, scope.ownerScopeKey());
    int changed = store.cancelGeneration(id);
    if (changed == 0) {
      if (row.getStatus().equals(PlanCandidateStatus.GENERATING.name()))
        throw new IllegalStateException("候选状态已变化，请刷新后重试。");
      if (row.getStatus().equals(PlanCandidateStatus.CANCELLED.name())) return store.view(row);
      throw new IllegalStateException("候选已经结算，不能取消。");
    }
    // 取消成功时同时中断仍在排队或执行中的任务；模型适配应尽快结束，晚到结果仍由条件结算拒绝。
    var task = pending.remove(id);
    if (task != null) task.cancel(true);
    return store.view(
        store
            .findById(id)
            .orElseThrow(() -> new org.springframework.dao.EmptyResultDataAccessException(1)));
  }

  /** 上一个进程遗留的生成中候选在启动时转为中断，不伪造成功。 */
  void interruptOrphans() {
    store.interruptOrphans();
  }

  void shutdown() {
    pending.values().forEach(task -> task.cancel(true));
    pending.clear();
    executor.shutdownNow();
  }

  private void propose(String id, PlanCandidateInput input) {
    if (Thread.currentThread().isInterrupted()) return;
    // 排队期间被取消或已结算时不再调用模型；状态以数据库为准，内存标志只作快速拒绝。
    var row = store.findById(id).orElse(null);
    if (row == null || !PlanCandidateStatus.GENERATING.name().equals(row.getStatus())) return;
    PlanCandidateModel.Reply reply = null;
    PlanCandidateModel.Reply usedReply = null;
    try {
      PlanningAgentSnapshot planning = store.readPlanning(row.getAgentAliasesJson());
      String instructions =
          input.locale() == null
              ? DEFAULT_INSTRUCTIONS
              : dev.workbench.framework.prompt.PromptResourceLoader.load(
                  input.locale(), "planning/plan-candidate.md");
      instructions =
          instructions
              + "\n\n"
              + dev.workbench.framework.prompt.PromptResourceLoader.outputLanguageDirective(
                  input.locale());
      String planningJson = planningInput(input, planning);
      boolean local = isLocalMode(input.planningModelMode());
      reply =
          local
              ? localPlanner.propose(instructions, planningJson)
              : model.propose(instructions, planningJson, input.modelConnectionId());
      // 第 1 道防线：先剥离 Markdown 围栏/前后噪声，再反序列化；失败最多触发一次有界修复。
      FenceOutcome outcome =
          local
              ? readLocalPlan(reply)
              : readExternalPlan(id, input, instructions, planningJson, reply);
      usedReply = outcome.reply();
      store.rememberFence(id, outcome.check());
      if (outcome.draft() == null) {
        store.settle(
            id,
            PlanCandidateStatus.FAILED,
            null,
            null,
            null,
            List.of(unparseableMessage(outcome.check())),
            usedReply);
        return;
      }
      var result = validator.validate(outcome.draft(), input, row.getOwnerScopeKey(), planning);
      store.settle(
          id,
          result.valid() ? PlanCandidateStatus.READY : PlanCandidateStatus.INVALID,
          result.valid() ? result.candidateSha256() : null,
          store.write(result.valid() ? result.normalized() : outcome.draft()),
          result.valid() ? bindingJson(result.nodes()) : null,
          result.errors(),
          usedReply);
    } catch (RuntimeException e) {
      String reason = e.getMessage() == null ? "计划生成失败。" : e.getMessage();
      if (reason.length() > 500) reason = reason.substring(0, 499) + "…";
      store.settle(
          id,
          PlanCandidateStatus.FAILED,
          null,
          null,
          null,
          List.of(reason),
          usedReply == null ? reply : usedReply);
    }
  }

  private static boolean isLocalMode(String mode) {
    return mode == null || "MOCK".equals(mode) || "LOCAL".equals(mode);
  }

  /** 一次生成实际发生的解析事实：正式草稿（可能为 null）、防线结论、真实消耗的模型回复。 */
  private record FenceOutcome(
      PlanCandidateDraft draft, PlanDefenseCheck check, PlanCandidateModel.Reply reply) {}

  /**
   * 本地规则规划：零外呼、输出由服务端序列化，不可能带围栏。
   *
   * <p>因此第 1 道防线记为 NOT_APPLICABLE 而不是伪造成「通过」；这里不做任何模型修复。
   */
  private FenceOutcome readLocalPlan(PlanCandidateModel.Reply reply) {
    String text = reply == null ? null : reply.text();
    var applicable =
        PlanDefenseCheck.notApplicable(PlanDefenseCheck.JSON_FENCE_STRIP, "本地规则规划不经过模型文本，围栏剥离不适用。");
    if (text == null || text.isBlank() || text.length() > MAX_PLAN_TEXT)
      return new FenceOutcome(
          null,
          PlanDefenseCheck.fail(
              PlanDefenseCheck.JSON_FENCE_STRIP,
              "本地规则输出为空或超出计划容量（本不应发生）。",
              0,
              List.of("repairAttempts=0", "textLength=" + (text == null ? 0 : text.length()))),
          reply);
    try {
      return new FenceOutcome(parsePlan(text), applicable, reply);
    } catch (JsonProcessingException e) {
      return new FenceOutcome(
          null,
          PlanDefenseCheck.fail(
              PlanDefenseCheck.JSON_FENCE_STRIP,
              "本地规则输出不是合法 JSON（本不应发生）。",
              0,
              fenceEvidence(false, 0, false, null, e)),
          reply);
    }
  }

  /**
   * 外呼模型的解析与有界修复。
   *
   * <p>最多两次模型调用：首次原文（剥离围栏后）解析失败才发起一次修复；修复前必须同时满足「线程未被 取消」与「数据库仍为 GENERATING」，因此取消后绝不产生第二次外呼。修复仍失败则以
   * FAIL 结算， 绝不无界重试。
   */
  private FenceOutcome readExternalPlan(
      String id,
      PlanCandidateInput input,
      String instructions,
      String planningJson,
      PlanCandidateModel.Reply firstReply) {
    String raw = firstReply == null ? null : firstReply.text();
    if (raw == null || raw.isBlank() || raw.length() > MAX_PLAN_TEXT)
      return new FenceOutcome(
          null,
          PlanDefenseCheck.fail(
              PlanDefenseCheck.JSON_FENCE_STRIP,
              "模型返回内容为空或超出计划容量，未触发有界修复。",
              0,
              List.of(
                  "fenceStripped=false",
                  "repairAttempts=0",
                  "textLength=" + (raw == null ? 0 : raw.length()))),
          firstReply);

    var cleaned = PlanFence.strip(raw);
    JsonProcessingException failure = null;
    PlanCandidateDraft draft = null;
    try {
      draft = parsePlan(cleaned.text());
    } catch (JsonProcessingException e) {
      failure = e;
    }
    if (draft != null) {
      var check =
          cleaned.stripped()
              ? PlanDefenseCheck.pass(
                  PlanDefenseCheck.JSON_FENCE_STRIP,
                  "已剥离 Markdown 围栏或前后噪声后解析成功，未触发模型修复。",
                  0,
                  fenceEvidence(true, 0, false, null, null))
              : PlanDefenseCheck.pass(
                  PlanDefenseCheck.JSON_FENCE_STRIP,
                  "模型原文即为合法 JSON 对象，未触发格式修复。",
                  fenceEvidence(false, 0, false, null, null));
      return new FenceOutcome(draft, check, firstReply);
    }
    // 已取消或已结算时立刻收手：不为一份不会落库的候选烧掉第二次外呼。
    if (!canRepair(id)) {
      return new FenceOutcome(
          null,
          PlanDefenseCheck.fail(
              PlanDefenseCheck.JSON_FENCE_STRIP,
              "候选已取消或已结算，解析失败后未触发有界修复。",
              0,
              fenceEvidence(cleaned.stripped(), 0, false, failure, null)),
          firstReply);
    }
    var repairReply =
        model.propose(
            repairInstructions(instructions),
            repairInput(planningJson, raw, failure),
            input.modelConnectionId());
    var merged = mergeReplies(firstReply, repairReply);
    var second = repairReply == null ? null : PlanFence.strip(repairReply.text());
    PlanCandidateDraft repairedDraft = null;
    JsonProcessingException finalFailure = failure;
    if (second != null
        && second.text() != null
        && !second.text().isBlank()
        && second.text().length() <= MAX_PLAN_TEXT) {
      try {
        repairedDraft = parsePlan(second.text());
      } catch (JsonProcessingException e) {
        finalFailure = e;
      }
    }
    if (repairedDraft != null)
      return new FenceOutcome(
          repairedDraft,
          PlanDefenseCheck.pass(
              PlanDefenseCheck.JSON_FENCE_STRIP,
              "首次解析失败，已触发 1 次有界格式修复并解析成功。",
              PlanDefenseCheck.MAX_REPAIR_ATTEMPTS,
              fenceEvidence(
                  cleaned.stripped() || second.stripped(),
                  PlanDefenseCheck.MAX_REPAIR_ATTEMPTS,
                  true,
                  null,
                  failure)),
          merged);
    return new FenceOutcome(
        null,
        PlanDefenseCheck.fail(
            PlanDefenseCheck.JSON_FENCE_STRIP,
            "首次解析失败且 1 次有界格式修复仍未通过。",
            PlanDefenseCheck.MAX_REPAIR_ATTEMPTS,
            fenceEvidence(
                cleaned.stripped(),
                PlanDefenseCheck.MAX_REPAIR_ATTEMPTS,
                false,
                finalFailure,
                failure)),
        merged);
  }

  private PlanCandidateDraft parsePlan(String text) throws JsonProcessingException {
    return json.readerFor(PlanCandidateDraft.class)
        .with(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
        .readValue(text);
  }

  /** 第二次模型调用前的双保险：线程未被取消，且数据库仍处于生成中。 */
  private boolean canRepair(String id) {
    if (Thread.currentThread().isInterrupted()) return false;
    var fresh = store.findById(id).orElse(null);
    return fresh != null && PlanCandidateStatus.GENERATING.name().equals(fresh.getStatus());
  }

  /** 有界修复的追加指令：只要求重新输出同一个 JSON 对象，不改变业务要求。 */
  private static String repairInstructions(String instructions) {
    return instructions
        + "\n\n【有界格式修复】上一次输出无法解析为单个 JSON 对象。"
        + "请只重新输出同一个计划，并且必须是一个 JSON 对象本身："
        + "禁止 Markdown 代码块围栏、禁止解释性文字、禁止在对象前后添加任何内容。";
  }

  /** 有界修复的输入：原始任务输入 + 解析失败位置 + 受限的原文片段。 */
  private String repairInput(
      String planningJson, String previousText, JsonProcessingException error) {
    var location = error == null ? null : error.getLocation();
    String where =
        location == null
            ? ""
            : "（第 " + location.getLineNr() + " 行第 " + location.getColumnNr() + " 列）";
    String message = error == null ? "" : abbreviate(error.getOriginalMessage(), 240);
    return planningJson
        + "\n\n上一次输出无法解析为单个 JSON 对象"
        + where
        + (message.isBlank() ? "。" : "：" + message + "。")
        + "\n上一次输出片段：\n"
        + excerpt(previousText)
        + "\n\n请只输出一个合法 JSON 对象：不要 Markdown 围栏、不要解释、不要在对象前后添加任何内容。";
  }

  /** 两次外呼的用量必须相加；任何一次未知都保持未知，绝不补写成 0。 */
  private static PlanCandidateModel.Reply mergeReplies(
      PlanCandidateModel.Reply first, PlanCandidateModel.Reply second) {
    if (first == null) return second;
    if (second == null) return first;
    String modelName = second.modelName() == null ? first.modelName() : second.modelName();
    return new PlanCandidateModel.Reply(
        second.text(),
        modelName,
        sumTokens(first.inputTokens(), second.inputTokens()),
        sumTokens(first.outputTokens(), second.outputTokens()));
  }

  private static Integer sumTokens(Integer first, Integer second) {
    if (first == null || second == null) return null;
    long total = (long) first + (long) second;
    return total > Integer.MAX_VALUE ? null : (int) total;
  }

  private static List<String> fenceEvidence(
      boolean stripped,
      int repairAttempts,
      boolean repaired,
      JsonProcessingException error,
      JsonProcessingException firstError) {
    var evidence = new ArrayList<String>();
    evidence.add("fenceStripped=" + stripped);
    evidence.add("repairAttempts=" + repairAttempts);
    evidence.add("repaired=" + repaired);
    appendError(evidence, "firstError", firstError);
    appendError(evidence, "error", error);
    return evidence;
  }

  private static void appendError(
      List<String> evidence, String prefix, JsonProcessingException error) {
    if (error == null) return;
    var location = error.getLocation();
    if (location != null) {
      evidence.add(prefix + "Line=" + location.getLineNr());
      evidence.add(prefix + "Column=" + location.getColumnNr());
    }
    evidence.add(prefix + "Message=" + abbreviate(error.getOriginalMessage(), 180));
  }

  /** 失败原因必须给出可操作的信息：是否修复过、错在第几行第几列。 */
  private static String unparseableMessage(PlanDefenseCheck check) {
    String line = evidenceValue(check.evidence(), "errorLine=");
    String column = evidenceValue(check.evidence(), "errorColumn=");
    if (line == null) {
      line = evidenceValue(check.evidence(), "firstErrorLine=");
      column = evidenceValue(check.evidence(), "firstErrorColumn=");
    }
    String where = line == null || column == null ? "" : "（第 " + line + " 行第 " + column + " 列）";
    String repair = check.repairAttempts() > 0 ? "已尝试 1 次有界格式修复；" : "未触发格式修复；";
    return "模型返回的计划不是可解析的 JSON" + where + "。" + repair + "可以重试或改用固定模板。";
  }

  private static String evidenceValue(List<String> evidence, String prefix) {
    for (String item : evidence)
      if (item.startsWith(prefix)) return item.substring(prefix.length());
    return null;
  }

  private static String excerpt(String text) {
    if (text == null) return "";
    String value = text.strip();
    return value.length() <= MAX_REPAIR_EXCERPT
        ? value
        : value.substring(0, MAX_REPAIR_EXCERPT) + "…";
  }

  private static String abbreviate(String value, int maximum) {
    if (value == null) return "";
    String text = value.strip();
    return text.length() <= maximum ? text : text.substring(0, maximum - 1) + "…";
  }

  /** 单个 JSON 对象的确定性剥离结果；只切掉围栏与前后噪声，绝不改写正文。 */
  record FenceStrip(String text, boolean stripped) {}

  /** 围栏/散文明剥离：找首个 `{` 起、按花括号配平截断，其余交给 Jackson 精确报错。 */
  static final class PlanFence {
    private PlanFence() {}

    static FenceStrip strip(String raw) {
      if (raw == null) return new FenceStrip("", false);
      String text = raw.strip();
      int start = text.indexOf('{');
      if (start < 0) return new FenceStrip(text, false);
      boolean stripped = start > 0;
      if (stripped) text = text.substring(start);
      int end = balancedEnd(text);
      if (end > 0 && end < text.length()) {
        text = text.substring(0, end);
        stripped = true;
      }
      return new FenceStrip(text.strip(), stripped);
    }

    /** 返回首个配平对象的结束下标（不含）；未配平返回 -1。 */
    private static int balancedEnd(String text) {
      if (text.isEmpty() || text.charAt(0) != '{') return -1;
      int depth = 0;
      boolean inString = false;
      boolean escaped = false;
      for (int index = 0; index < text.length(); index++) {
        char current = text.charAt(index);
        if (inString) {
          if (escaped) escaped = false;
          else if (current == '\\') escaped = true;
          else if (current == '"') inString = false;
          continue;
        }
        if (current == '"') inString = true;
        else if (current == '{') depth++;
        else if (current == '}') {
          depth--;
          if (depth == 0) return index + 1;
        }
      }
      return -1;
    }
  }

  private String bindingJson(List<PlanCandidateValidator.ResolvedNode> nodes) {
    return store.write(PlanCandidateBindings.of(nodes));
  }

  private PlanCandidateEntity previous(ExecutionScope scope, String id) {
    if (id == null || id.isBlank()) return null;
    return store
        .findById(id, scope.ownerScopeKey())
        .orElseThrow(() -> new IllegalArgumentException("上一份候选不存在或不属于当前执行归属。"));
  }

  private PlanningAgentSnapshot planningAgents(PlanCandidateInput input, String ownerScopeKey) {
    var aliases = new LinkedHashMap<String, PlanningAgentSnapshot.Alias>();
    var errors = new ArrayList<String>();
    PlanningAgentSnapshot.ManualChoice manual = null;
    try {
      if ("MANUAL".equals(input.agentMode())) {
        var ref =
            privateAgents.manualReference(
                ownerScopeKey, input.manualAgentId(), input.manualAgentVersion());
        var version = privateAgents.version(ref);
        manual =
            new PlanningAgentSnapshot.ManualChoice(
                ref.id(), ref.version(), version.getName(), version.getSpecSha256());
      } else if ("RECOMMEND".equals(input.agentMode())) {
        var recommendations =
            privateAgents.recommendations(ownerScopeKey, input.candidateAgentIds());
        if (recommendations.isEmpty()) errors.add("本次勾选的私有 Agent 没有可用的已发布推荐版本，请重新选择。");
        for (int index = 0; index < recommendations.size(); index++) {
          var recommendation = recommendations.get(index);
          aliases.put(
              "P" + (index + 1),
              new PlanningAgentSnapshot.Alias(
                  "P" + (index + 1),
                  recommendation.ref().id(),
                  recommendation.ref().version(),
                  recommendation.name(),
                  recommendation.permissionRole(),
                  recommendation.description(),
                  recommendation.tools(),
                  recommendation.specSha256()));
        }
      }
    } catch (RuntimeException e) {
      errors.add(e.getMessage() == null ? "私有 Agent 选择无效。" : e.getMessage());
    }
    return new PlanningAgentSnapshot(aliases, manual, errors);
  }

  private String planningInput(PlanCandidateInput input, PlanningAgentSnapshot planning) {
    var value = new LinkedHashMap<String, Object>();
    value.put("goal", input.goal());
    value.put(
        "locale",
        dev.workbench.framework.prompt.PromptResourceLoader.normalizeLocale(input.locale()));
    value.put("entryKind", input.entryKind().name());
    value.put("deliverable", input.deliverable());
    value.put("constraints", input.constraints());
    value.put("acceptanceCriteria", input.acceptanceCriteria());
    value.put("authorizedFiles", input.fileScopes());
    value.put("readOnly", input.readOnly());
    value.put("agentMode", input.agentMode());
    if (planning != null && !planning.aliases().isEmpty()) {
      // 只发送发起规划时冻结的短引用、版本和可见摘要，不发送私有正文或组件 ID。
      var candidates = new ArrayList<Map<String, Object>>();
      for (var alias : planning.aliases().values()) {
        candidates.add(
            Map.of(
                "ref", alias.alias(),
                "version", alias.version(),
                "name", alias.name(),
                "role", alias.permissionRole(),
                "description", alias.description(),
                "tools", alias.tools()));
      }
      value.put("candidateAgents", candidates);
      value.put(
          "agentSelectionRule",
          "Only choose a candidateAgents ref when it fits the node role and read-only capability;"
              + " return it as node.agentRef.");
    }
    if (planning != null && !planning.errors().isEmpty())
      value.put("agentSelectionErrors", planning.errors());
    return store.write(value);
  }

  /**
   * 草稿分组：同一草稿的输入编辑和重新生成共用一个组，旧候选会随新版本过期。
   *
   * <p>没有草稿标识时退回输入指纹，只保证完全相同输入的重复提交归入同组。
   */
  private static String draftKeyGroup(ExecutionScope scope, String draftKey) {
    return new CanonicalDigest("plan-group-v2")
        .field(scope.ownerScopeKey())
        .field("draft")
        .field(draftKey)
        .hex()
        .substring(0, 32);
  }

  private static String inputGroup(ExecutionScope scope, PlanCandidateInput input) {
    var digest = new CanonicalDigest("plan-group-v1").field(scope.ownerScopeKey());
    digest
        .field(input.entryKind().name())
        .field(input.workspaceId() == null ? "" : input.workspaceId());
    digest.field(input.goal());
    digest.field(input.fileScopes().size());
    for (String path : input.fileScopes()) digest.field(path);
    return digest.hex().substring(0, 32);
  }

  private static String draftKey(String value) {
    if (value == null || value.isBlank()) return null;
    if (!value.matches("[A-Za-z0-9_-]{8,80}"))
      throw new IllegalArgumentException("草稿标识需要 8 至 80 位字母、数字、下划线或连字符。");
    return value;
  }

  private static String requestId(String value) {
    if (value == null || !value.matches("[A-Za-z0-9_-]{8,80}"))
      throw new IllegalArgumentException("请求标识需要 8 至 80 位字母、数字、下划线或连字符。");
    return value;
  }
}
