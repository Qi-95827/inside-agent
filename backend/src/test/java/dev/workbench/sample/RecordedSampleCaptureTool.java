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

  public RecordedSampleCaptureTool(
      PlanningRunReader records,
      RunRecordReadPort readPort,
      PlanService plans,
      WorkspaceService workspaces,
      RunRepository runRows,
      TaskRepository taskRows,
      ToolCallTraceRepository traces,
      EventRepository events,
      ObjectMapper json) {
    this.records = records;
    this.readPort = readPort;
    this.plans = plans;
    this.workspaces = workspaces;
    this.runRows = runRows;
    this.taskRows = taskRows;
    this.traces = traces;
    this.events = events;
    this.json = json;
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

    ObjectNode root = json.createObjectNode();
    root.put("sampleId", sampleId);
    root.put("schemaVersion", 1);
    root.put("title", narrative.title());
    root.put("kind", narrative.kind());
    root.put("summary", narrative.summary());
    root.set("provenance", provenance(run, sampleId, narrative));
    root.set("capabilityStates", capabilityStates(toolCaptures));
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
    return provenance;
  }

  private ObjectNode capabilityStates(List<ToolCapture> captures) {
    ObjectNode states = json.createObjectNode();
    states.put("DECLARATIVE_SECURITY_HOOK", "NOT_ENABLED");
    states.putNull("vendorCacheHitTokens");
    states.putNull("subagentLedgerEntries");
    states.put("kvCacheBilling", "NOT_ENABLED");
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
