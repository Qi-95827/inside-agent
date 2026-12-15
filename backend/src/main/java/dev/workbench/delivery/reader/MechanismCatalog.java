package dev.workbench.delivery.reader;

import dev.workbench.delivery.reader.ReaderDtos.ActionDetailDto;
import dev.workbench.delivery.reader.ReaderDtos.ModuleOccurrenceDto;
import dev.workbench.framework.prompt.PromptResourceLoader;
import dev.workbench.store.ReaderProjectionStore.RunReaderFacts;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * InsideAgent 2.0 九大 Harness 机制静态目录与运行态映射器（05 §1）。
 *
 * <p>严格区分为：
 *
 * <ul>
 *   <li>{@code OBSERVED}：本次运行持久化证据明确证明该机制执行过；
 *   <li>{@code DISABLED}：本次运行策略配置明确关闭该机制（如教学课默认关闭记忆与运行期 RAG）；
 *   <li>{@code NOT_TRIGGERED}：可用或未涉及，本次没有真实发生记录，绝不点亮为已执行。
 * </ul>
 */
public final class MechanismCatalog {

  public record MechanismDefinition(
      String topicKey,
      String moduleKey,
      String locale,
      String title,
      String why,
      String limits,
      String sourceSymbol,
      List<String> supportedVersions,
      List<String> legacyNames) {}

  public record MechanismOccurrenceRef(
      String actionId,
      String occurrenceId,
      String reactionKey,
      List<String> inputRefs,
      List<String> decisionRefs,
      List<String> outputRefs,
      String ruleVersion,
      String inputSummary,
      String decisionSummary,
      String outputImpact,
      Map<String, Object> contextDetails) {
    public MechanismOccurrenceRef(
        String actionId,
        String occurrenceId,
        String reactionKey,
        List<String> inputRefs,
        List<String> decisionRefs,
        List<String> outputRefs,
        String ruleVersion) {
      this(
          actionId,
          occurrenceId,
          reactionKey,
          inputRefs,
          decisionRefs,
          outputRefs,
          ruleVersion,
          null,
          null,
          null,
          Map.of());
    }
  }

  public record RunMechanismItem(
      MechanismDefinition definition,
      String availability,
      String statusReason,
      List<MechanismOccurrenceRef> occurrences) {}

  public record RunMechanismIndex(
      String runId, String evidenceVersion, List<RunMechanismItem> items) {}

  private static final List<MechanismDefinition> ZH_DEFINITIONS =
      List.of(
          new MechanismDefinition(
              "plan",
              "module.scheduler",
              "zh-CN",
              "计划与调度",
              "按显式依赖与审批状态决定节点何时可认领，避免上游未就绪时提前执行。",
              "前置就绪只代表满足条件，不等于模型已经执行或写入已经通过验证。",
              "dev.workbench.orchestration.WorkflowScheduler",
              List.of("v1"),
              List.of("工作流图", "DAG 调度器")),
          new MechanismDefinition(
              "assembly",
              "module.agent_assembly",
              "zh-CN",
              "角色装配与权限漏斗",
              "按角色声明、节点策略与工作区授权取交集，决定该实例实际能看到哪些工具。",
              "装配清单包含某个工具只说明有资格使用，不能证明模型真的调用过它。",
              "dev.workbench.framework.agent.assembly.AgentAssemblyPlanner",
              List.of("v1"),
              List.of("能力装配", "ToolFunnel")),
          new MechanismDefinition(
              "handoff",
              "module.handoff",
              "zh-CN",
              "交接与上下文注入",
              "在下游节点认领边界筛选并交付上游结果块，让下游获得经过审计的上下文。",
              "下游收到交接正文并不代表下游拥有写入或验证这些结果的权限。",
              "dev.workbench.workspace.RunHandoverService",
              List.of("v1"),
              List.of("步骤交接单")),
          new MechanismDefinition(
              "loop",
              "module.context_assembly",
              "zh-CN",
              "模型请求环与块关联",
              "每次派发由客户端装配上下文，记录模型请求块（Q）、工具执行（T）与下轮消费块（B）的逐跳映射。",
              "模型在回复中输出 ToolUseBlock 只代表请求意图，必须核对是否存在对应的工具执行回执。",
              "dev.workbench.infrastructure.agentscope.ControlledModel",
              List.of("v1"),
              List.of("ReAct 循环", "Glassbox 轨迹")),
          new MechanismDefinition(
              "gateway",
              "module.tool_gateway",
              "zh-CN",
              "工具网关与写前检查",
              "每条工具请求必须通过参数 Schema、路径白名单、风险审批与写前版本对比才可接触工作区。",
              "审批通过只解除人工阻塞，不能证明写后落盘成功或行为测试通过。",
              "dev.workbench.framework.tool.ToolGateway",
              List.of("v1"),
              List.of("6 道安检门", "WorkspaceFileService")),
          new MechanismDefinition(
              "context",
              "module.context_compaction",
              "zh-CN",
              "上下文预算与前缀分析",
              "分级观测或卸载过长工具输出，并局部对齐前缀稳定区，避免上下文溢出或静默丢失。",
              "本地前缀相同比例稳定不能直接等同于供应商实际命中缓存，两者分别报告。",
              "dev.workbench.control.MultiTierContextCompactor",
              List.of("v1"),
              List.of("ContextBreakdown", "PromptPrefixAnalyzer")),
          new MechanismDefinition(
              "memory",
              "module.memory",
              "zh-CN",
              "分层记忆与混合检索",
              "只检索冻结版本且获准展示的长期记忆与知识切片，与当前上下文隔离管理。",
              "检索到候选记忆不代表被最终注入模型输入；教学首课默认关闭。",
              "dev.workbench.memory.MemoryRetrievalService",
              List.of("v1"),
              List.of("MemoryLoad", "RagRetrieval")),
          new MechanismDefinition(
              "budget",
              "module.budget",
              "zh-CN",
              "预算预留与停止保护",
              "对轮次、工具次数、耗时、Token 与参考费用执行硬预算控制与停止核账。",
              "服务商未上报参考单价或用量时不虚构金额为 0，在途请求仍以实际回执结算。",
              "dev.workbench.framework.control.RunControl",
              List.of("v1"),
              List.of("CostService", "BudgetPolicy")),
          new MechanismDefinition(
              "extension",
              "module.extension",
              "zh-CN",
              "只读子分队与扩展",
              "通过独立账本隔离只读子分队与外部 MCP 工具的权限与成本。",
              "加载技能说明书或注册外部工具不代表执行了它；必须查看账本记录。",
              "dev.workbench.orchestration.ReadOnlySubagentRunner",
              List.of("v1"),
              List.of("SkillJit", "MCP Gateway")));

  private static final List<MechanismDefinition> EN_DEFINITIONS =
      List.of(
          new MechanismDefinition(
              "plan",
              "module.scheduler",
              "en-US",
              "Planning & Scheduling",
              "Claims nodes only when explicit dependencies and plan approvals are satisfied.",
              "A ready node means preconditions were met; it does not imply execution or verification.",
              "dev.workbench.orchestration.WorkflowScheduler",
              List.of("v1"),
              List.of("Workflow DAG")),
          new MechanismDefinition(
              "assembly",
              "module.agent_assembly",
              "en-US",
              "Role Assembly & Grant Funnel",
              "Intersects role declarations, node limits, and workspace grants into effective tools.",
              "Having a tool in assembly grants never proves the model actually called it.",
              "dev.workbench.framework.agent.assembly.AgentAssemblyPlanner",
              List.of("v1"),
              List.of("ToolFunnel")),
          new MechanismDefinition(
              "handoff",
              "module.handoff",
              "en-US",
              "Handoff & Injection",
              "Delivers upstream outputs across node boundaries with explicit provenance.",
              "Receiving an upstream summary does not grant write or test permissions.",
              "dev.workbench.workspace.RunHandoverService",
              List.of("v1"),
              List.of("Handoff Envelope")),
          new MechanismDefinition(
              "loop",
              "module.context_assembly",
              "en-US",
              "Model Loop & Block Provenance",
              "Links requested ToolUseBlock (Q), executed tool (T), and next-turn ToolResultBlock (B).",
              "A model ToolUseBlock only reflects intent until matched to a gateway execution.",
              "dev.workbench.infrastructure.agentscope.ControlledModel",
              List.of("v1"),
              List.of("ReAct Loop")),
          new MechanismDefinition(
              "gateway",
              "module.tool_gateway",
              "en-US",
              "Tool Gateway & Pre-write Guard",
              "Enforces parameter schema, path whitelist, approval gates, and version checks before writes.",
              "Approval only clears human hold; it never proves file replacement or passing tests.",
              "dev.workbench.framework.tool.ToolGateway",
              List.of("v1"),
              List.of("6 Security Gates")),
          new MechanismDefinition(
              "context",
              "module.context_compaction",
              "en-US",
              "Context Budget & Prefix Stability",
              "Observes or offloads oversized tool outputs and measures local prompt prefix stability.",
              "Prefix stability never guarantees vendor cache hits; both metrics stay separate.",
              "dev.workbench.control.MultiTierContextCompactor",
              List.of("v1"),
              List.of("ContextBreakdown", "PromptPrefixAnalyzer")),
          new MechanismDefinition(
              "memory",
              "module.memory",
              "en-US",
              "Memory & Hybrid Retrieval",
              "Queries frozen versions under strict ownership checks.",
              "Retrieved candidates are distinct from injected prompt blocks; disabled by default in lessons.",
              "dev.workbench.memory.MemoryRetrievalService",
              List.of("v1"),
              List.of("MemoryLoad")),
          new MechanismDefinition(
              "budget",
              "module.budget",
              "en-US",
              "Budgets & Stop Protection",
              "Tracks rounds, tool counts, elapsed time, reported tokens, and cost limits.",
              "Unreported vendor costs stay unknown rather than zero.",
              "dev.workbench.framework.control.RunControl",
              List.of("v1"),
              List.of("CostService")),
          new MechanismDefinition(
              "extension",
              "module.extension",
              "en-US",
              "Read-only Subagents & Extensions",
              "Isolates delegated read-only subagent runs and external MCP tools under separate ledgers.",
              "Loading a skill manual does not constitute executing code.",
              "dev.workbench.orchestration.ReadOnlySubagentRunner",
              List.of("v1"),
              List.of("SkillJit", "MCP Gateway")));

  private MechanismCatalog() {}

  public static List<MechanismDefinition> definitions(String requestedLocale) {
    return PromptResourceLoader.isEnglish(requestedLocale) ? EN_DEFINITIONS : ZH_DEFINITIONS;
  }

  static RunMechanismIndex projectForRun(
      RunReaderFacts facts, List<ActionDetailDto> details, String requestedLocale) {
    boolean english = PromptResourceLoader.isEnglish(requestedLocale);
    var defs = definitions(requestedLocale);
    Map<String, dev.workbench.persistence.repository.view.ModelData> modelById = new LinkedHashMap<>();
    if (facts.models() != null) {
      for (var m : facts.models()) modelById.put(m.id(), m);
    }

    Map<String, List<MechanismOccurrenceRef>> occsByModule = new LinkedHashMap<>();
    for (ActionDetailDto detail : details) {
      for (ModuleOccurrenceDto mod : detail.modules()) {
        String inSummary = mod.inputRefs().size() + " input ref(s)";
        String decSummary = mod.reactionKey() + " (" + mod.ruleVersion() + ")";
        String outSummary = mod.outputRefs().size() + " output ref(s)";
        Map<String, Object> ctxDetails = Map.of();
        if ("module.memory".equals(mod.moduleKey()) || "module.context_assembly".equals(mod.moduleKey())
            || "module.context_compaction".equals(mod.moduleKey())) {
          Object rawMcId = detail.summary().args().get("modelCallId");
          String mcId = rawMcId == null ? null : String.valueOf(rawMcId);
          ctxDetails = buildContextDetails(facts, modelById.get(mcId), mcId);
        }
        occsByModule
            .computeIfAbsent(mod.moduleKey(), k -> new ArrayList<>())
            .add(
                new MechanismOccurrenceRef(
                    mod.actionId(),
                    mod.occurrenceId(),
                    mod.reactionKey(),
                    mod.inputRefs(),
                    mod.decisionRefs(),
                    mod.outputRefs(),
                    mod.ruleVersion(),
                    inSummary,
                    decSummary,
                    outSummary,
                    ctxDetails));
      }
      // B2 §6.1：若模型调用携带真实 ContextBreakdown 或前缀比对证据，同时登记到 context 机制
      Object rawMcId = detail.summary().args().get("modelCallId");
      if ("MODEL_CALL".equals(detail.summary().kind()) && rawMcId != null) {
        String mcId = String.valueOf(rawMcId);
        var ctxDetails = buildContextDetails(facts, modelById.get(mcId), mcId);
        if (!ctxDetails.isEmpty() && detail.modules().stream().noneMatch(m -> "module.context_compaction".equals(m.moduleKey()))) {
          occsByModule
              .computeIfAbsent("module.context_compaction", k -> new ArrayList<>())
              .add(
                  new MechanismOccurrenceRef(
                      detail.summary().actionId(),
                      "occ_ctx_" + detail.summary().actionId(),
                      "CONTEXT_OBSERVED",
                      List.of(),
                      List.of(),
                      List.of(),
                      "v1",
                      "6-segment budget & prefix blocks",
                      String.valueOf(ctxDetails.getOrDefault("appliedTier", "L0_OBSERVE_ONLY")),
                      "prefixRatio=" + ctxDetails.get("localPrefixHitRatio"),
                      ctxDetails));
        }
      }
    }

    var items = new ArrayList<RunMechanismItem>(defs.size());
    for (var def : defs) {
      List<MechanismOccurrenceRef> occs =
          List.copyOf(occsByModule.getOrDefault(def.moduleKey(), List.of()));
      String availability;
      String reason;
      if (!occs.isEmpty()) {
        availability = "OBSERVED";
        reason =
            english
                ? "Observed " + occs.size() + " real occurrence(s) in persisted evidence."
                : "在本次运行真实证据中观察到 " + occs.size() + " 次动作。";
      } else if ("memory".equals(def.topicKey())
          && !facts.task().memoryEnabled()
          && !facts.task().runtimeRagEnabled()) {
        availability = "DISABLED";
        reason =
            english
                ? "Personal memory and runtime RAG were disabled for this task."
                : "本任务策略已关闭个人记忆与运行期检索，未检索历史数据。";
      } else {
        availability = "NOT_TRIGGERED";
        reason =
            english
                ? "No execution record observed for this mechanism during this run."
                : "本次运行中未记录到该机制的实际触发，仅展示原理参考。";
      }
      items.add(new RunMechanismItem(def, availability, reason, occs));
    }
    return new RunMechanismIndex(
        facts.run().id().toString(), Long.toString(facts.evidenceVersion()), List.copyOf(items));
  }

  private static Map<String, Object> buildContextDetails(
      RunReaderFacts facts,
      dev.workbench.persistence.repository.view.ModelData model,
      String modelCallId) {
    if (modelCallId == null) return Map.of();
    var payload = facts.modelPayloads() == null ? null : facts.modelPayloads().get(modelCallId);
    var cb = payload == null ? null : payload.context();
    if (cb == null && (model == null || model.prefixSha256() == null)) return Map.of();

    var out = new LinkedHashMap<String, Object>();
    if (cb != null) {
      var segments = new LinkedHashMap<String, Integer>();
      for (String key :
          List.of("SYSTEM", "SKILLS", "MEMORY", "HANDOFF", "TOOL_OUTPUTS", "HISTORY")) {
        segments.put(key, cb.segmentTokens().getOrDefault(key, 0));
      }
      out.put("segments", java.util.Collections.unmodifiableMap(segments));
      out.put("modelContextLimit", cb.modelContextLimit());
      out.put("beforeTokens", cb.beforeTokens());
      out.put("totalEstimatedTokens", cb.totalEstimatedTokens());
      out.put("appliedTier", cb.appliedTier().name());
      out.put("savedTokens", cb.savedTokens());
      out.put("savedPercent", cb.savedPercent());
      var stages = new LinkedHashMap<String, Object>();
      stages.put("tokensBefore", cb.beforeTokens());
      stages.put("tier", cb.appliedTier().name());
      stages.put("tokensAfterL1", cb.detail().tokensAfterL1());
      stages.put("tokensAfterL2", cb.detail().tokensAfterL2());
      stages.put("mergedFrom", cb.detail().mergedFrom());
      stages.put("mergedTo", cb.detail().mergedTo());
      stages.put("mergedMessageCount", cb.detail().mergedMessageCount());
      stages.put("offloadCount", cb.detail().offloads().size());
      stages.put("protectedToolCallIds", cb.detail().protectedToolCallIds());
      out.put("compactionStages", java.util.Collections.unmodifiableMap(stages));
    }
    if (model != null) {
      var prefix = new LinkedHashMap<String, Object>();
      prefix.put("prefixSha256", model.prefixSha256());
      prefix.put("localPrefixHitRatio", model.localPrefixHitRatio());
      prefix.put("prefixBreakBlockIndex", model.prefixBreakBlockIndex());
      prefix.put(
          "blockNames",
          dev.workbench.framework.context.PromptPrefixAnalyzer.BLOCK_NAMES);
      out.put("prefixAnalysis", java.util.Collections.unmodifiableMap(prefix));
      out.put("localPrefixHitRatio", model.localPrefixHitRatio());

      var vendor = new LinkedHashMap<String, Object>();
      vendor.put(
          "status",
          model.vendorCacheHitTokens() != null || model.vendorCacheMissTokens() != null || model.vendorCacheWriteTokens() != null
              ? "REPORTED"
              : "UNREPORTED");
      vendor.put("hitTokens", model.vendorCacheHitTokens());
      vendor.put("missTokens", model.vendorCacheMissTokens());
      vendor.put("writeTokens", model.vendorCacheWriteTokens());
      vendor.put("billingSource", model.cacheBillingSource());
      out.put("vendorCacheUsage", java.util.Collections.unmodifiableMap(vendor));
    }
    return java.util.Collections.unmodifiableMap(out);
  }
}
