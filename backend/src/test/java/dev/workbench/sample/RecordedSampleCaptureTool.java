package dev.workbench.sample;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.persistence.entity.EventEntity;
import dev.workbench.persistence.entity.ToolCallTraceEntity;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.persistence.repository.RunData;
import dev.workbench.persistence.repository.RunRepository;
import dev.workbench.persistence.repository.TaskData;
import dev.workbench.persistence.repository.TaskRepository;
import dev.workbench.persistence.repository.ToolCallTraceRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.RunRecordReadPort;
import dev.workbench.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 可复现的真实引擎脱敏采集导出器（测试作用域）。
 *
 * <p>它只读当前 Spring/H2 会话中<b>已经真实执行完</b>的运行数据，把运行快照、计划节点、真实
 * {@code tool_call_traces}（含每道 ToolGateway 门的判定）、事件流与工作区产物映射为标本 JSON。
 * 不联网、不伪造模型调用、不写数据库；输出前统一脱敏（运行/任务/工作区标识哈希化，正文只保留
 * 授权文件内容）。
 *
 * <p>{@code provenance.fieldMapping} 逐字段声明来源，{@code captureDriver=LOCAL_OFFLINE_ENGINE}
 * 明确表示由本地离线真实引擎录制，而不是外部商业模型。
 */
public final class RecordedSampleCaptureTool {
  /** 导出器身份，写入 {@code provenance.exporter}。 */
  public static final String EXPORTER = "dev.workbench.sample.RecordedSampleCaptureTool";

  private static final int MAX_TIMELINE = 60;
  private static final int MAX_MESSAGE = 160;
  private static final int MAX_ARTIFACT_BYTES = 64 * 1024;

  private final PlanningRunReader records;
  private final RunRecordReadPort readPort;
  private final PlanService plans;
  private final WorkspaceService workspaces;
  private final RunRepository runRows;
  private final TaskRepository taskRows;
  private final ToolCallTraceRepository traces;
  private final EventRepository events;
  private final ObjectMapper json;
  /** 只读子分队账本：真实派发过才有行，未派出时为空列表（不是「未记录」）。 */
  private final dev.workbench.store.SubagentLedgerStore subagentLedger;

  public RecordedSampleCaptureTool(
      PlanningRunReader records,
      RunRecordReadPort readPort,
      PlanService plans,
      WorkspaceService workspaces,
      RunRepository runRows,
      TaskRepository taskRows,
      ToolCallTraceRepository traces,
      EventRepository events,
      ObjectMapper json,
      dev.workbench.store.SubagentLedgerStore subagentLedger) {
    this.records = records;
    this.readPort = readPort;
    this.plans = plans;
    this.workspaces = workspaces;
    this.runRows = runRows;
    this.taskRows = taskRows;
    this.traces = traces;
    this.events = events;
    this.json = json;
    this.subagentLedger = subagentLedger;
  }

  /**
   * 录制一份真实运行标本。
   *
   * @param sampleId 稳定的标本标识（同时作为只读展示的 runId）
   * @param runId 真实执行完成的运行标识
   * @param narrative 标题、摘要、类型与能力声明（录制元数据，不是运行时事实）
   */
  public ObjectNode capture(String sampleId, String runId, Narrative narrative) {
    RunData run =
        runRows.findRunById(runId).orElseThrow(() -> new IllegalStateException("运行不存在：" + sampleId));
    TaskData task =
        taskRows.findTaskById(run.taskId()).orElseThrow(() -> new IllegalStateException("任务不存在"));
    String workspaceId = task.workspaceId();
    List<PlanNode> nodes = plans.find(runId);
    Map<UUID, PlanNodeSpec> specs = plans.specsByNode(runId);
    Map<String, PlanNode> nodesByAgent = new LinkedHashMap<>();
    Map<String, String> nodeIdToKey = new LinkedHashMap<>();
    for (var node : nodes) {
      nodeIdToKey.put(node.id().toString(), node.key());
      if (node.agentId() != null) nodesByAgent.put(node.agentId().toString(), node);
    }
    var workflowPlan = plans.workflowPlan(runId);
    var allToolRows = readPort.tools(runId);
    List<ToolCapture> toolCaptures = captureTools(runId, allToolRows, nodesByAgent, nodeIdToKey, specs);
    List<ArtifactCapture> artifacts = readArtifacts(runId, workspaceId, toolCaptures);
    Scan scan = scan(toolCaptures);
    // M4 证据全部来自真实行：模型调用的缓存/前缀列、装配快照的 JIT 索引、子分队账本。
    var modelRows = readPort.models(runId);
    var ledgerRows = subagentLedger == null ? List.<dev.workbench.store.SubagentLedgerStore.Entry>of() : subagentLedger.forRun(runId);
    var assemblies = readPort.agentAssemblies(runId);

    ObjectNode root = json.createObjectNode();
    root.put("sampleId", sampleId);
    root.put("schemaVersion", 2);
    root.put("title", narrative.title());
    root.put("kind", narrative.kind());
    root.put("summary", narrative.summary());
    root.set("provenance", provenance(run, sampleId, narrative));
    root.set("capabilityStates", capabilityStates(toolCaptures, modelRows, ledgerRows, assemblies));
    ArrayNode captureNotes = root.putArray("captureNotes");
    narrative.captureNotes().forEach(captureNotes::add);
    root.set("run", runView(run, task, sampleId));
    root.set("plan", planView(nodes, specs, workflowPlan, run));
    ArrayNode checks = root.putArray("gatewayChecks");
    toolCaptures.forEach(item -> checks.add(item.view()));
    root.set("context", contextView(task, artifacts));
    root.putArray("memory");
    root.set("permissionFunnel", funnel(scan));
    root.putArray("handoffs");
    root.putArray("checkpoints");
    root.set("delivery", delivery(run, task, artifacts));
    // JIT 索引卡只来自真实装配快照；没有快照时整个 jit 段保持 null（未记录）。
    if (!assemblies.isEmpty()) root.set("jit", jitView(assemblies));
    // 账单 B 前缀证据：摘要跨运行会变，因此不放进 capabilityStates 的逐字节比对区块。
    root.set("prefix", prefixView(modelRows));
    // 子分队账本：空数组是「未派出」，与「未记录」由 capabilityStates 区分。
    root.set("subagentLedger", subagentLedgerView(ledgerRows));
    ObjectNode artifactMap = root.putObject("artifacts");
    for (var artifact : artifacts) {
      ObjectNode item = artifactMap.putObject(artifact.path());
      item.put("mediaType", artifact.mediaType());
      item.put("sha256", artifact.sha256());
      item.put("content", artifact.content());
    }
    root.set("timeline", timeline(runId, nodeIdToKey));
    return root;
  }

  /** 录制元数据：标题、摘要、类型与声明式能力列表由录制者提供，不冒充运行时观测。 */
  public record Narrative(
      String title,
      String summary,
      String kind,
      List<String> enabledCapabilities,
      List<String> captureNotes) {
    public Narrative {
      enabledCapabilities = List.copyOf(enabledCapabilities);
      captureNotes = List.copyOf(captureNotes);
    }
  }

  private ObjectNode provenance(RunData run, String sampleId, Narrative narrative) {
    ObjectNode provenance = json.createObjectNode();
    provenance.put("recordedAt", run.updatedAt() == null ? Instant.now().toString() : run.updatedAt());
    provenance.put("engineVersion", engineVersion());
    provenance.put("appGitSha", gitSha());
    provenance.put("captureMode", "REAL_ENGINE_CAPTURE");
    provenance.put("captureDriver", "LOCAL_OFFLINE_ENGINE");
    provenance.put("sourceRunId", "run_" + sha256Text(run.id()).substring(0, 12));
    provenance.put("exporter", EXPORTER + "#capture");
    provenance.put("recordingProcedure", EXPORTER + "#capture(" + sampleId + ")");
    provenance.put("sanitized", true);
    ArrayNode capabilities = provenance.putArray("enabledCapabilities");
    narrative.enabledCapabilities().forEach(capabilities::add);
    ObjectNode mapping = provenance.putObject("fieldMapping");
    mapping.put("run.status", "runs.status");
    mapping.put("run.goal", "tasks.goal");
    mapping.put("run.createdAt", "runs.created_at");
    mapping.put("run.finishedAt", "runs.updated_at");
    mapping.put("plan.nodes", "plan_nodes + plan_node_specs");
    mapping.put("plan.nodes[].status", "plan_nodes.status");
    mapping.put("gatewayChecks[].checks", "tool_call_traces.gateway_checks_json");
    mapping.put("gatewayChecks[].resultStatus", "tool_call_traces.full_result.status");
    mapping.put("gatewayChecks[].actionStarted", "derived: full_result.status == SUCCEEDED");
    mapping.put("gatewayChecks[].targetPaths", "tool_call_traces.input_args_json.path | plan_node_specs.write_files");
    mapping.put("artifacts", "workspace file bytes after successful write receipts");
    mapping.put("timeline", "events.event_type + events.created_at + events.run_seq");
    mapping.put("permissionFunnel", "derived: gateway_checks per layer");
    mapping.put("delivery.result", "runs.result");
    mapping.put("delivery.acceptance", "tasks.acceptance_json");
    mapping.put("memory", "not observed in this run (empty)");
    mapping.put("handoffs", "not exported in this capture slice (empty)");
    mapping.put("checkpoints", "not exported in this capture slice (empty)");
    // M4：每条映射都指向真实列/真实载荷，缺数据时保持 null 而不是填估算值。
    mapping.put("capabilityStates.DECLARATIVE_SECURITY_HOOK", "derived: gatewayChecks[].checks gate=DECLARATIVE_SECURITY_HOOK status");
    mapping.put("capabilityStates.vendorCacheHitTokens", "model_invocations.vendor_cache_hit_tokens");
    mapping.put("capabilityStates.vendorCacheMissTokens", "model_invocations.vendor_cache_miss_tokens");
    mapping.put("capabilityStates.vendorCacheWriteTokens", "model_invocations.vendor_cache_write_tokens");
    mapping.put("capabilityStates.cacheBillingSource", "model_invocations.cache_billing_source");
    mapping.put("capabilityStates.prefixAnalysis", "derived: model_invocations.prefix_* presence");
    mapping.put("prefix.prefixSha256", "model_invocations.prefix_sha256 (prompt prefix analyzer)");
    mapping.put("prefix.localPrefixHitRatio", "model_invocations.local_prefix_hit_ratio");
    mapping.put("prefix.prefixBreakBlockIndex", "model_invocations.prefix_break_block_index");
    mapping.put("capabilityStates.jitSkillIndex", "agent_assemblies.payload.components.skillIndexCards");
    mapping.put("capabilityStates.subagentLedgerEntries", "subagent_ledger_entries (count by run)");
    mapping.put("jit.cards", "agent_assemblies.payload.components.skillIndexCards");
    mapping.put("jit.assemblyDurationMs", "agent_assemblies.payload.components.assemblyDurationMs");
    mapping.put("jit.estimatedFirstTurnSavedTokens", "agent_assemblies.payload.components.estimatedFirstTurnSavedTokens");
    mapping.put("subagentLedger", "subagent_ledger_entries (run_id order by created_at)");
    return provenance;
  }

  /**
   * 能力状态：每一条都由真实记录推导，缺证据时如实置空/未记录。
   *
   * <p>H1 三态：真实出现过 PASS/DENY → {@code RECORDED}；只出现过 {@code NOT_ENABLED} → {@code NOT_ENABLED}；
   * 整条调用链根本没走到该门 → {@code NOT_RECORDED}（短路或历史轨迹）。
   */
  private ObjectNode capabilityStates(
      List<ToolCapture> captures,
      List<Map<String, Object>> modelRows,
      List<dev.workbench.store.SubagentLedgerStore.Entry> ledgerRows,
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies) {
    ObjectNode states = json.createObjectNode();
    states.put("DECLARATIVE_SECURITY_HOOK", hookState(captures));
    putVendorCacheStates(states, modelRows);
    // 账单 B 的三元组含跨运行变化的 prompt 前缀摘要，放在根节点 prefix 证据里；
    // capabilityStates 只保留稳定的「是否记录」状态，避免把易变摘要塞进逐字节比对的区块。
    states.put("prefixAnalysis", prefixRecorded(modelRows) ? "RECORDED" : "NOT_RECORDED");
    states.put("jitSkillIndex", jitState(assemblies));
    states.put("subagentLedgerEntries", ledgerRows.size());
    states.put("runtimeRagAuthorization", "NOT_ENABLED");
    // M2 起这四门进入真实门序：有判定记录即 RECORDED（SKIP / NOT_EXECUTED 也是被记录的判定），
    // 只有历史旧轨迹才会是 NOT_RECORDED，绝不把未记录的旧能力冒充为已交付。
    states.put(
        "writeByteLimitGate",
        gateRecorded(captures, "WRITE_BYTE_LIMIT") ? "RECORDED" : "NOT_RECORDED");
    states.put(
        "casVersionGuardGate",
        gateRecorded(captures, "CAS_VERSION_GUARD") ? "RECORDED" : "NOT_RECORDED");
    states.put(
        "atomicWriteCommitGate",
        gateRecorded(captures, "ATOMIC_WRITE_COMMIT") ? "RECORDED" : "NOT_RECORDED");
    states.put(
        "postWriteVerifyGate",
        gateRecorded(captures, "POST_WRITE_VERIFY") ? "RECORDED" : "NOT_RECORDED");
    return states;
  }

  /** 声明式安全 Hook 的真实状态，只看记录里真实出现的判定。 */
  static String hookState(List<ToolCapture> captures) {
    boolean notEnabled = false;
    for (var capture : captures) {
      if (capture.checks() == null) continue;
      for (JsonNode check : capture.checks()) {
        if (!"DECLARATIVE_SECURITY_HOOK".equals(check.path("gate").asText())) continue;
        String status = check.path("status").asText();
        if ("PASS".equals(status) || "DENY".equals(status) || "REQUIRE_APPROVAL".equals(status))
          return "RECORDED";
        if ("NOT_ENABLED".equals(status)) notEnabled = true;
      }
    }
    return notEnabled ? "NOT_ENABLED" : "NOT_RECORDED";
  }

  /** 厂商缓存账单：只有模型行真的带值时才写入，否则保持 null 并如实标注来源。 */
  private void putVendorCacheStates(ObjectNode states, List<Map<String, Object>> modelRows) {
    Integer hit = null;
    Integer miss = null;
    Integer write = null;
    String source = null;
    for (var row : modelRows) {
      hit = firstNonNull(hit, integerOf(row.get("VENDOR_CACHE_HIT_TOKENS")));
      miss = firstNonNull(miss, integerOf(row.get("VENDOR_CACHE_MISS_TOKENS")));
      write = firstNonNull(write, integerOf(row.get("VENDOR_CACHE_WRITE_TOKENS")));
      if (source == null) source = textOf(row.get("CACHE_BILLING_SOURCE"));
    }
    states.put("vendorCacheHitTokens", hit);
    states.put("vendorCacheMissTokens", miss);
    states.put("vendorCacheWriteTokens", write);
    if (hit == null && miss == null && write == null) {
      states.putNull("vendorCacheHitTokens");
      states.putNull("vendorCacheMissTokens");
      states.putNull("vendorCacheWriteTokens");
      // 没有厂商上报：有调用记录就是 UNREPORTED（模型没报），没有调用记录才是 NOT_RECORDED。
      states.put("cacheBillingSource", source == null ? (modelRows.isEmpty() ? "NOT_RECORDED" : "UNREPORTED") : source);
      states.put("kvCacheBilling", modelRows.isEmpty() ? "NOT_RECORDED" : "UNREPORTED");
      return;
    }
    states.put("cacheBillingSource", source == null ? "VENDOR_API_UNSPECIFIED" : source);
    states.put("kvCacheBilling", "RECORDED");
  }

  /**
   * 本地前缀对齐诊断（账单 B）：与厂商账单严格分开，缺失时保持 null。
   *
   * <p>前缀摘要按 prompt 块序列计算，跨运行会随动态消息变化，因此只作为证据原样保留，不参与
   * 「标本可复现」的逐字节比对。
   */
  private ObjectNode prefixView(List<Map<String, Object>> modelRows) {
    String prefixSha = null;
    Double ratio = null;
    Integer breakIndex = null;
    for (var row : modelRows) {
      if (prefixSha == null) prefixSha = textOf(row.get("PREFIX_SHA256"));
      if (ratio == null && row.get("LOCAL_PREFIX_HIT_RATIO") instanceof Number number)
        ratio = number.doubleValue();
      breakIndex = firstNonNull(breakIndex, integerOf(row.get("PREFIX_BREAK_BLOCK_INDEX")));
    }
    ObjectNode prefix = json.createObjectNode();
    prefix.put("prefixSha256", prefixSha);
    prefix.put("localPrefixHitRatio", ratio);
    prefix.put("prefixBreakBlockIndex", breakIndex);
    prefix.put("note", "账单 B：本地前缀对齐诊断，来自 model_invocations.prefix_*；与厂商账单严格分开。");
    return prefix;
  }

  private static boolean prefixRecorded(List<Map<String, Object>> modelRows) {
    for (var row : modelRows) {
      if (textOf(row.get("PREFIX_SHA256")) != null
          || row.get("LOCAL_PREFIX_HIT_RATIO") instanceof Number
          || row.get("PREFIX_BREAK_BLOCK_INDEX") instanceof Number) return true;
    }
    return false;
  }

  private static Integer integerOf(Object value) {
    return value instanceof Number number ? number.intValue() : null;
  }

  private static String textOf(Object value) {
    String text = value == null ? null : String.valueOf(value);
    return text == null || text.isBlank() ? null : text;
  }

  private static <T> T firstNonNull(T current, T candidate) {
    return current == null ? candidate : current;
  }

  /**
   * JIT 索引的真实状态：没有装配快照是未记录；有快照但一张索引卡都没有是 {@code RECORDED_EMPTY}。
   *
   * <p>后者必须与 {@code RECORDED} 分开：把「采到了空索引」写成「已记录索引卡」会让前端误以为有 JIT 减负。
   */
  static String jitState(
      List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies) {
    if (assemblies.isEmpty()) return "NOT_RECORDED";
    for (var recorded : assemblies) {
      var components = recorded.snapshot() == null ? null : recorded.snapshot().components();
      if (components != null && !components.skillIndexCards().isEmpty()) return "RECORDED";
    }
    return "RECORDED_EMPTY";
  }

  /** JIT 装配证据：只搬运快照里的索引卡与度量，正文永不进入标本。 */
  private ObjectNode jitView(List<dev.workbench.framework.agent.assembly.AgentAssemblySnapshot.Recorded> assemblies) {
    ObjectNode jit = json.createObjectNode();
    jit.put("source", "agent_assemblies.payload.components");
    ArrayNode cards = jit.putArray("cards");
    Integer durationMs = null;
    Long savedTokens = null;
    java.util.LinkedHashSet<String> seen = new java.util.LinkedHashSet<>();
    for (var recorded : assemblies) {
      var components = recorded.snapshot() == null ? null : recorded.snapshot().components();
      if (components == null) continue;
      if (durationMs == null) durationMs = components.assemblyDurationMs();
      if (savedTokens == null) savedTokens = components.estimatedFirstTurnSavedTokens();
      for (var card : components.skillIndexCards()) {
        if (card == null || !seen.add(card.skillId())) continue;
        ObjectNode item = cards.addObject();
        item.put("skillId", card.skillId());
        item.put("name", card.name());
        item.put("source", card.source());
        item.put("summary", card.summary());
      }
    }
    jit.put("assemblyDurationMs", durationMs);
    jit.put("estimatedFirstTurnSavedTokens", savedTokens);
    return jit;
  }

  /** 子分队账本行：标识哈希化，Token/费用缺值保持 null。 */
  private ArrayNode subagentLedgerView(List<dev.workbench.store.SubagentLedgerStore.Entry> rows) {
    ArrayNode ledger = json.createArrayNode();
    for (var row : rows) {
      ObjectNode item = ledger.addObject();
      item.put("ledgerId", "ledger_" + sha256Text(String.valueOf(row.id())).substring(0, 10));
      item.put("subagentCallId", "sub_" + sha256Text(String.valueOf(row.subagentCallId())).substring(0, 10));
      item.put("purpose", row.purpose());
      item.put("depth", row.depth());
      item.put("toolCalls", row.toolCalls());
      item.put("parentSavedTokensEst", row.parentSavedTokensEst());
      item.put("subagentInputTokens", row.subagentInputTokens());
      item.put("subagentOutputTokens", row.subagentOutputTokens());
      item.put("subagentCostMicros", row.subagentCostMicros());
      item.put("status", row.status());
      item.put("createdAt", row.createdAt());
    }
    return ledger;
  }

  /** 该门在当前标本的真实 gatewayChecks 里是否有判定记录（SKIP / NOT_EXECUTED 同样算已记录）。 */
  private static boolean gateRecorded(List<ToolCapture> captures, String gate) {
    for (ToolCapture capture : captures) {
      if (capture.checks() == null) continue;
      for (JsonNode check : capture.checks()) {
        if (gate.equals(check.path("gate").asText())) return true;
      }
    }
    return false;
  }

  private ObjectNode runView(RunData run, TaskData task, String sampleId) {
    ObjectNode view = json.createObjectNode();
    view.put("runId", sampleId);
    view.put("taskId", "task_" + sampleId);
    view.put("goal", task.goal());
    view.put("status", run.status());
    view.put("scenario", task.scenario() == null ? "NORMAL" : task.scenario().toUpperCase());
    view.put("entryKind", task.entryKind());
    view.put("modelMode", task.modelMode());
    view.putNull("modelConnectionId");
    view.put("historyArchive", true);
    view.put("readOnlySample", true);
    view.put("createdAt", run.createdAt());
    view.put("finishedAt", run.updatedAt());
    view.put("durationMs", run.elapsedMs() == null ? 0 : run.elapsedMs());
    ObjectNode workspace = view.putObject("workspace");
    workspace.put("workspaceId", "ws_sample_demo");
    workspace.put("branchName", "captured/replay");
    workspace.put("repositoryPath", "~/insideagent-workspaces/captured");
    workspace.put("writeEnabled", Boolean.TRUE.equals(task.writeEnabled()));
    return view;
  }

  private ObjectNode planView(
      List<PlanNode> nodes,
      Map<UUID, PlanNodeSpec> specs,
      dev.workbench.framework.workflow.plan.WorkflowPlan workflowPlan,
      RunData run) {
    ObjectNode plan = json.createObjectNode();
    String planId = workflowPlan == null ? null : workflowPlan.id().toString();
    plan.put("planVersionId", planId == null ? null : "plan_" + sha256Text(planId).substring(0, 10));
    long agentNodes =
        nodes.stream()
            .filter(node -> node.kind() == dev.workbench.framework.workflow.plan.PlanNodeKind.AGENT)
            .count();
    plan.put("strategy", agentNodes > 2 ? "PARALLEL_DAG" : "SEQUENTIAL");
    plan.put("maxParallelNodes", 3);
    ArrayNode items = plan.putArray("nodes");
    for (var node : nodes) {
      ObjectNode item = items.addObject();
      item.put("nodeId", "n" + node.sequence());
      item.put("key", node.key());
      item.put("title", node.label());
      item.put("role", node.role() == null ? "SYSTEM" : node.role().name());
      var spec = specs.get(node.id());
      item.put(
          "objective",
          spec == null
              ? node.label()
              : "按节点规格完成 " + String.join("、", spec.readFiles()) + " 的受控处理。");
      ArrayNode dependsOn = item.putArray("dependsOn");
      for (var dependency : node.dependencyIds())
        dependsOn.add("n" + sequenceOf(nodes, dependency));
      ArrayNode readFiles = item.putArray("readFiles");
      ArrayNode writeFiles = item.putArray("writeFiles");
      if (spec != null) {
        spec.readFiles().forEach(readFiles::add);
        spec.writeFiles().forEach(writeFiles::add);
      }
      item.put("modelMode", "MOCK");
      item.put("status", node.status().name());
      item.put(
          "attempts",
          node.agentId() == null ? 1 : Math.max(1, readPort.countAgentModelCalls(node.agentId().toString())));
      item.put("startedAt", node.startedAt() == null ? null : node.startedAt().toString());
      item.put("finishedAt", node.finishedAt() == null ? null : node.finishedAt().toString());
    }
    return plan;
  }

  private static int sequenceOf(List<PlanNode> nodes, UUID id) {
    for (var node : nodes) if (node.id().equals(id)) return node.sequence();
    return 0;
  }

  private List<ToolCapture> captureTools(
      String runId,
      List<Map<String, Object>> toolRows,
      Map<String, PlanNode> nodesByAgent,
      Map<String, String> nodeIdToKey,
      Map<UUID, PlanNodeSpec> specs) {
    List<ToolCallTraceEntity> traceRows = traces.findByRunId(runId);
    Map<String, ToolCallTraceEntity> traceById = new LinkedHashMap<>();
    for (var trace : traceRows) traceById.put(trace.getToolCallId(), trace);
    var captured = new ArrayList<ToolCapture>();
    for (var row : toolRows) {
      String toolCallId = String.valueOf(row.get("ID"));
      var trace = traceById.get(toolCallId);
      if (trace == null) continue;
      String agentId = String.valueOf(row.get("AGENT_ID"));
      var node = nodesByAgent.get(agentId);
      String nodeKey = node == null ? null : node.key();
      String nodeRef = node == null ? null : "n" + node.sequence();
      JsonNode checks = readTree(trace.getGatewayChecksJson());
      JsonNode result = readTree(trace.getFullResult());
      String resultStatus =
          "SUCCEEDED".equals(result.path("status").asText())
              ? "SUCCESS"
              : "REJECTED".equals(result.path("status").asText()) ? "REJECTED" : value(row, "STATUS");
      String errorCode = result.path("error").path("code").asText(null);
      boolean actionStarted = "SUCCESS".equals(resultStatus);
      String effect = "WRITE".equals(result.path("effect").asText()) ? "WRITE" : "READ";
      String toolName = technicalToolName(result.path("toolId").asText(), value(row, "TOOL_NAME"));
      List<String> targets = targetPaths(trace, node, specs, effect);
      ObjectNode view = json.createObjectNode();
      view.put("callId", "call_" + sha256Text(toolCallId).substring(0, 10));
      view.put("nodeId", nodeRef == null ? "" : nodeRef);
      view.put("nodeKey", nodeKey == null ? "" : nodeKey);
      view.put("toolName", toolName);
      view.put("toolVersion", row.get("TOOL_VERSION") == null ? 1 : ((Number) row.get("TOOL_VERSION")).intValue());
      view.put("effect", effect);
      view.put("resultStatus", resultStatus);
      if (errorCode != null) view.put("resultErrorCode", errorCode);
      view.put("actionStarted", actionStarted);
      ArrayNode targetNode = view.putArray("targetPaths");
      targets.forEach(targetNode::add);
      ArrayNode checkArray = view.putArray("checks");
      for (JsonNode check : checks) {
        ObjectNode item = checkArray.addObject();
        item.put("gate", check.path("gate").asText());
        item.put("status", check.path("status").asText());
        item.put("detail", check.path("detail").asText());
        if (check.hasNonNull("durationMs")) item.put("durationMs", check.path("durationMs").asLong());
        if (check.hasNonNull("evidence")) item.set("evidence", check.path("evidence"));
      }
      captured.add(new ToolCapture(view, nodeKey, checks, actionStarted));
    }
    return captured;
  }

  private static String value(Map<String, Object> row, String key) {
    Object value = row.get(key);
    return value == null ? "" : String.valueOf(value);
  }

  /** 持久化的是 ToolKind 枚举；标本展示统一的工具技术名，便于按内核版本对齐。 */
  private static String technicalToolName(String toolId, String fallback) {
    return switch (toolId) {
      case "WORKSPACE_READ" -> "read_authorized_file";
      case "WORKSPACE_WRITE" -> "write_authorized_file";
      case "WORKSPACE_SEARCH" -> "search_authorized_files";
      default -> fallback;
    };
  }

  private List<String> targetPaths(
      ToolCallTraceEntity trace, PlanNode node, Map<UUID, PlanNodeSpec> specs, String effect) {
    JsonNode args = readTree(trace.getInputArgsJson());
    String path = args.path("path").asText(null);
    if (path != null && !path.isBlank()) return List.of(path);
    if (node == null) return List.of();
    var spec = specs.get(node.id());
    if (spec == null) return List.of();
    return "WRITE".equals(effect) ? spec.writeFiles() : spec.readFiles();
  }

  private List<ArtifactCapture> readArtifacts(
      String runId, String workspaceId, List<ToolCapture> tools) {
    var artifacts = new ArrayList<ArtifactCapture>();
    var seen = new java.util.LinkedHashSet<String>();
    for (var tool : tools) {
      if (!"SUCCESS".equals(tool.view().path("resultStatus").asText())) continue;
      if (!"WRITE".equals(tool.view().path("effect").asText())) continue;
      for (JsonNode target : tool.view().path("targetPaths")) {
        String path = target.asText();
        if (path.isBlank() || !seen.add(path)) continue;
        try {
          var content = workspaces.read(workspaceId, path).content();
          if (content.getBytes(StandardCharsets.UTF_8).length > MAX_ARTIFACT_BYTES) continue;
          artifacts.add(
              new ArtifactCapture(path, mediaType(path), sha256Text(content), content, runId));
        } catch (RuntimeException unreadable) {
          // 产物在采集时已不可读：如实跳过，不以占位内容冒充。
        }
      }
    }
    return artifacts;
  }

  private Scan scan(List<ToolCapture> tools) {
    int ownershipPass = 0;
    int ownershipDeny = 0;
    int ownershipSkip = 0;
    int grantPass = 0;
    int grantDeny = 0;
    int grantSkip = 0;
    int pathPass = 0;
    int pathDeny = 0;
    int pathSkip = 0;
    int approvalPass = 0;
    int approvalDeny = 0;
    int approvalSkip = 0;
    for (var tool : tools) {
      for (JsonNode check : tool.checks()) {
        String gate = check.path("gate").asText();
        String status = check.path("status").asText();
        boolean passed = "PASS".equals(status);
        boolean denied = "DENY".equals(status);
        boolean skipped = "SKIP".equals(status);
        switch (gate) {
          case "OWNERSHIP_AND_SCOPE" -> {
            if (passed) ownershipPass++;
            else if (denied) ownershipDeny++;
            else if (skipped) ownershipSkip++;
          }
          case "TOOL_REGISTRY_GRANT" -> {
            if (passed) grantPass++;
            else if (denied) grantDeny++;
            else if (skipped) grantSkip++;
          }
          case "PATH_WHITELIST" -> {
            if (passed) pathPass++;
            else if (denied) pathDeny++;
            else if (skipped) pathSkip++;
          }
          case "DYNAMIC_APPROVAL" -> {
            if (passed) approvalPass++;
            else if (denied) approvalDeny++;
            else if (skipped) approvalSkip++;
          }
          default -> {
            // 其余门（风险分级、取消状态等）不参与四层漏斗计数。
          }
        }
      }
    }
    return new Scan(
        ownershipPass,
        ownershipDeny,
        ownershipSkip,
        grantPass,
        grantDeny,
        grantSkip,
        pathPass,
        pathDeny,
        pathSkip,
        approvalPass,
        approvalDeny,
        approvalSkip);
  }

  private ArrayNode funnel(Scan scan) {
    ArrayNode funnel = json.createArrayNode();
    funnel.add(
        layer(
            "RUNTIME_SCOPE",
            "运行归属与工作区范围",
            scan.ownershipPass(),
            scan.ownershipDeny(),
            scan.ownershipSkip(),
            "OWNERSHIP_AND_SCOPE 实际判定"));
    funnel.add(
        layer(
            "NODE_GRANT",
            "节点授权工具集",
            scan.grantPass(),
            scan.grantDeny(),
            scan.grantSkip(),
            "TOOL_REGISTRY_GRANT 实际判定"));
    funnel.add(
        layer(
            "TOOL_REGISTRY",
            "工具注册与版本",
            scan.grantPass(),
            scan.grantDeny(),
            scan.grantSkip(),
            "工具名与版本来自 tool_invocations"));
    funnel.add(
        layer(
            "WRITE_SET",
            "写集白名单",
            scan.pathPass(),
            scan.pathDeny(),
            scan.pathSkip(),
            "PATH_WHITELIST 实际判定"));
    funnel.add(
        layer(
            "DYNAMIC_APPROVAL",
            "Gate 5.5 动态审批",
            scan.approvalPass(),
            scan.approvalDeny(),
            scan.approvalSkip(),
            "DYNAMIC_APPROVAL 实际判定"));
    return funnel;
  }

  private ObjectNode layer(
      String layer, String label, int passed, int denied, int skipped, String detail) {
    ObjectNode item = json.createObjectNode();
    item.put("layer", layer);
    item.put("label", label);
    item.put("granted", passed);
    item.put("denied", denied);
    item.put("skipped", skipped);
    item.put("detail", detail);
    return item;
  }

  private ObjectNode contextView(TaskData task, List<ArtifactCapture> artifacts) {
    ObjectNode context = json.createObjectNode();
    context.put("windowLimitTokens", 128000);
    ObjectNode compaction = context.putObject("compaction");
    compaction.putNull("l0RawTokens");
    compaction.putNull("tokensAfterL1");
    compaction.putNull("tokensAfterL2");
    compaction.put("l1Strategy", "not captured by this sample");
    compaction.put("l2Strategy", "not captured by this sample");
    compaction.put(
        "note", "本次标本未采集该值；标本保持 null，不以推测值填充。");
    ArrayNode items = context.putArray("artifacts");
    for (var artifact : artifacts) {
      ObjectNode item = items.addObject();
      item.put("artifactRef", artifact.path());
      item.put("sha256", artifact.sha256());
      item.put("mediaType", artifact.mediaType());
      item.put("producedByNode", "");
      item.putArray("referencedBy");
    }
    return context;
  }

  private ObjectNode delivery(RunData run, TaskData task, List<ArtifactCapture> artifacts) {
    ObjectNode delivery = json.createObjectNode();
    delivery.put("result", run.result() == null || run.result().isBlank() ? run.reason() : run.result());
    ArrayNode acceptance = delivery.putArray("acceptance");
    for (String item : acceptanceOf(task)) acceptance.add(item);
    ArrayNode files = delivery.putArray("files");
    artifacts.forEach(artifact -> files.add(artifact.path()));
    return delivery;
  }

  private List<String> acceptanceOf(TaskData task) {
    String raw = task.acceptanceJson();
    if (raw == null || raw.isBlank()) return List.of();
    try {
      JsonNode parsed = json.readTree(raw);
      if (parsed.isArray()) {
        var values = new ArrayList<String>();
        parsed.forEach(item -> values.add(item.asText()));
        return values;
      }
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      // 历史数据非 JSON：如实返回空，不猜测拆分。
    }
    return List.of();
  }

  private ArrayNode timeline(String runId, Map<String, String> nodeIdToKey) {
    ArrayNode timeline = json.createArrayNode();
    List<EventEntity> rows = events.findByRunIdOrderByIdAsc(runId);
    Instant first = null;
    for (var row : rows) {
      Instant at = parseInstant(row.getCreatedAt());
      if (at != null && (first == null || at.isBefore(first))) first = at;
    }
    int seq = 1;
    for (var row : rows) {
      if (timeline.size() >= MAX_TIMELINE) break;
      ObjectNode item = timeline.addObject();
      item.put("seq", seq++);
      Instant at = parseInstant(row.getCreatedAt());
      item.put("atMs", at == null || first == null ? 0 : Math.max(0, Duration.between(first, at).toMillis()));
      item.put("kind", row.getEventType());
      String nodeKey = row.getNodeId() == null ? "" : nodeIdToKey.getOrDefault(row.getNodeId(), "");
      if (!nodeKey.isEmpty()) item.put("nodeId", nodeKey);
      String message = row.getMessage() == null ? "" : row.getMessage().replaceAll("\\s+", " ").strip();
      item.put("label", message.length() <= MAX_MESSAGE ? message : message.substring(0, MAX_MESSAGE - 1) + "…");
    }
    return timeline;
  }

  private static Instant parseInstant(String value) {
    if (value == null || value.isBlank()) return null;
    try {
      return Instant.parse(value);
    } catch (RuntimeException invalid) {
      return null;
    }
  }

  private JsonNode readTree(String raw) {
    if (raw == null || raw.isBlank()) return json.createObjectNode();
    try {
      JsonNode node = json.readTree(raw);
      return node == null ? json.createObjectNode() : node;
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      return json.createObjectNode();
    }
  }

  private static String mediaType(String path) {
    String lower = path.toLowerCase(java.util.Locale.ROOT);
    if (lower.endsWith(".js")) return "text/javascript";
    if (lower.endsWith(".ts")) return "text/typescript";
    if (lower.endsWith(".json")) return "application/json";
    if (lower.endsWith(".html")) return "text/html";
    if (lower.endsWith(".css")) return "text/css";
    if (lower.endsWith(".md")) return "text/markdown";
    if (lower.endsWith(".env")) return "text/plain";
    return "text/plain";
  }

  static String sha256Text(String value) {
    try {
      return HexFormat.of()
          .formatHex(
              MessageDigest.getInstance("SHA-256")
                  .digest(value.getBytes(StandardCharsets.UTF_8)));
    } catch (java.security.NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private static String engineVersion() {
    String version = WorkbenchApplication.class.getPackage().getImplementationVersion();
    return version == null || version.isBlank() ? "dev-local" : version;
  }

  /** 读取当前测试仓库 HEAD；读不到时返回稳定占位，不伪造提交号。 */
  static String gitSha() {
    Path cursor = Path.of("").toAbsolutePath();
    for (int depth = 0; cursor != null && depth < 5; depth++, cursor = cursor.getParent()) {
      Path git = cursor.resolve(".git");
      if (!Files.isDirectory(git)) continue;
      Path head = git.resolve("HEAD");
      try {
        String value = Files.readString(head, StandardCharsets.UTF_8).strip();
        if (value.startsWith("ref: ")) {
          Path ref = git.resolve(value.substring(5).strip());
          if (Files.isRegularFile(ref))
            return Files.readString(ref, StandardCharsets.UTF_8).strip();
        } else if (value.matches("[0-9a-f]{7,64}")) return value;
      } catch (java.io.IOException unreadable) {
        return "0000000";
      }
    }
    return "0000000";
  }

  private record ToolCapture(ObjectNode view, String nodeKey, JsonNode checks, boolean actionStarted) {}

  private record ArtifactCapture(
      String path, String mediaType, String sha256, String content, String runId) {}

  private record Scan(
      int ownershipPass,
      int ownershipDeny,
      int ownershipSkip,
      int grantPass,
      int grantDeny,
      int grantSkip,
      int pathPass,
      int pathDeny,
      int pathSkip,
      int approvalPass,
      int approvalDeny,
      int approvalSkip) {}
}
