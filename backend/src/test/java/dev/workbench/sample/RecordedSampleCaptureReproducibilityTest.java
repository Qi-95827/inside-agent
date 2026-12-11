package dev.workbench.sample;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.model.AgentModelProvider;
import dev.workbench.framework.model.AgentModelRegistry;
import dev.workbench.framework.planning.PlanCandidateModel;
import dev.workbench.infrastructure.agentscope.AgentScopeModelClient;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.planning.PlanCandidateInput;
import dev.workbench.planning.PlanCandidateService;
import dev.workbench.planning.PlanService;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.persistence.repository.RunRepository;
import dev.workbench.persistence.repository.TaskRepository;
import dev.workbench.persistence.repository.ToolCallTraceRepository;
import dev.workbench.store.RunRecordReadPort;
import dev.workbench.store.RunRecordService;
import dev.workbench.workspace.WorkspaceService;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import reactor.core.publisher.Flux;

/**
 * M3：真实引擎脱敏采集链路 + 仓内标本可复现校核。
 *
 * <p>本测试在真实 Spring Boot + H2 + 临时工作区中实际跑两轮编排（成功写入 / 路径拒止），
 * 用 {@link RecordedSampleCaptureTool} 只读导出标本，再把现跑导出的核心事实与仓内
 * {@code src/main/resources/samples/*.json} 逐项比对：状态、计划节点、真实门序与每门判定、
 * 拒止短路、{@code actionStarted}、产物摘要、能力声明与脱敏零泄漏。
 *
 * <p>如内核合法演进（门序/产物变化），设置环境变量 {@code RECORD_SAMPLES=1} 重新运行本类即可
 * 用同一导出器重录标本，而不是手改 JSON。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:recorded_capture_repro;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-recorded-capture",
      "workbench.retention.enabled=false",
      // M4：真实开启声明式安全 Hook 才能在标本里留下 PASS / DENY 的真实判定，而不是「未启用」占位。
      "workbench.security.hooks.enabled=true",
      // B7：开关已打开，但候选计划节点绑定的是内置定义 workspace-analysis/-edit/-change-review，
      // 这些定义的工具清单不含 SUBAGENT_READONLY_EXPLORE，因此本标本不会出现真实派发（账本为空是事实）。
      // 一旦生产定义授予该工具，本开关会让脚本自动走真实派发路径。
      "workbench.subagent.readonly.enabled=true"
    })
@Import(RecordedSampleCaptureReproducibilityTest.ScriptedModels.class)
class RecordedSampleCaptureReproducibilityTest {
  private static final Path SAMPLES = Path.of("backend/src/main/resources/samples");
  private static final boolean RECORD =
      Boolean.getBoolean("record.samples") || "1".equals(System.getenv("RECORD_SAMPLES"));

  @Autowired PlanCandidateService candidates;
  @Autowired WorkspaceService workspaces;
  @Autowired RunRecordService records;
  @Autowired PlanService plans;
  @Autowired RunRepository runRows;
  @Autowired TaskRepository taskRows;
  @Autowired ToolCallTraceRepository traceRows;
  @Autowired EventRepository eventRows;
  @Autowired ObjectMapper json;
  @Autowired dev.workbench.store.SubagentLedgerStore subagentLedger;

  private RecordedSampleCaptureTool exporter;

  @org.junit.jupiter.api.BeforeEach
  void createExporter() {
    exporter =
        new RecordedSampleCaptureTool(
            records,
            records,
            plans,
            workspaces,
            runRows,
            taskRows,
            traceRows,
            eventRows,
            json,
            subagentLedger);
  }

  @TempDir Path temp;

  @TestConfiguration
  static class ScriptedModels {
    @Bean
    @Primary
    PlanCandidateModel stubPlanCandidateModel() {
      return (instructions, input) ->
          new PlanCandidateModel.Reply(
              input != null && input.contains("敏感环境文件")
                  ? HOOK_PLAN
                  : input != null && input.contains("连接串") ? BLOCKED_PLAN : SUCCESS_PLAN,
              "recorded-plan",
              10,
              20);
    }

    @Bean
    @Primary
    AgentModelRegistry scriptedAgentModelRegistry() {
      return new AgentModelRegistry(
          List.of(
              new AgentModelProvider() {
                @Override
                public dev.workbench.domain.ModelMode mode() {
                  return dev.workbench.domain.ModelMode.MOCK;
                }

                @Override
                public dev.workbench.framework.model.ModelClient create(
                    AgentExecutionRequest request) {
                  return new AgentScopeModelClient(new CaptureModel(request));
                }
              }));
    }
  }

  @Test
  void successSampleIsReproducibleFromRealEngineCapture() throws Exception {
    ObjectNode fresh = captureSuccess();
    verifyOrRecord("sample_84f_bubble_sort", fresh);
    assertNoSensitiveLeak(fresh);
    assertFunnelMatchesRawGates(fresh);
    assertEquals(
        0,
        funnelLayer(fresh, "WRITE_SET").path("denied").asInt(),
        "SKIP 不是拒绝：写集漏斗 denied 必须为 0");
    assertEquals(
        5,
        funnelLayer(fresh, "WRITE_SET").path("skipped").asInt(),
        "没有路径参数的工具（含只读子分队派发）写集 PATH_WHITELIST 应记 SKIP");

    JsonNode recorded = readRecorded("sample_84f_bubble_sort");
    // 核心成功事实：真实写入命中门记录、actionStarted=true、产物摘要与正文可复核。
    assertEquals("REAL_ENGINE_CAPTURE", fresh.path("provenance").path("captureMode").asText());
    assertEquals(
        "LOCAL_OFFLINE_ENGINE", fresh.path("provenance").path("captureDriver").asText());
    assertTrue(fresh.path("gatewayChecks").size() >= 1);
    boolean sawWrite = false;
    boolean sawDelegate = false;
    for (JsonNode check : fresh.path("gatewayChecks")) {
      if ("WRITE".equals(check.path("effect").asText())
          && "SUCCESS".equals(check.path("resultStatus").asText())) sawWrite = true;
      if ("delegate_readonly_explore".equals(check.path("toolName").asText())
          && "SUCCESS".equals(check.path("resultStatus").asText())) sawDelegate = true;
    }
    assertTrue(sawWrite, "成功标本必须包含一次真实成功的写入门记录");
    assertTrue(sawDelegate, "成功标本必须包含一次经真实 ToolGateway 的只读子分队派发");

    // B7 双账本：一次真实派发，深度 1、成功、至少一次子工具调用、真实 Token 与主窗估算减负。
    var ledger = fresh.path("subagentLedger");
    assertEquals(1, ledger.size(), "本次运行必须恰好派发一次只读子分队：" + ledger);
    var row = ledger.get(0);
    assertEquals(1, row.path("depth").asInt());
    assertEquals("SUCCEEDED", row.path("status").asText());
    assertTrue(row.path("toolCalls").asInt() >= 1, "子分队必须真实调用过至少一次只读工具");
    assertTrue(row.path("parentSavedTokensEst").asInt() > 0, "主窗估算减负必须来自子分队真实工具正文");
    assertTrue(row.path("subagentInputTokens").asInt() > 0, "子分队输入 Token 必须来自真实上报");
    assertTrue(row.path("subagentOutputTokens").asInt() > 0, "子分队输出 Token 必须来自真实上报");
    assertTrue(row.path("subagentCallId").asText().startsWith("sub_"), "子实例标识必须已脱敏");
    assertTrue(row.path("purpose").asText().contains("核对"), "账本必须保留真实派发目的");
    assertEquals(1, fresh.path("capabilityStates").path("subagentLedgerEntries").asInt());
    assertTrue(fresh.path("artifacts").has("demo/sort.js"));
    assertTrue(
        fresh.path("artifacts").path("demo/sort.js").path("content").asText().contains("function bubbleSort"));
    assertEquals(
        fresh.path("artifacts").path("demo/sort.js").path("sha256").asText(),
        recorded.path("artifacts").path("demo/sort.js").path("sha256").asText(),
        "产物摘要必须与仓内标本一致；内核若改变写入内容，请重录标本");
  }

  @Test
  void pathBlockedSampleIsReproducibleFromRealEngineCapture() throws Exception {
    ObjectNode fresh = captureBlocked();
    verifyOrRecord("sample_79b_path_blocked", fresh);
    assertNoSensitiveLeak(fresh);
    assertFunnelMatchesRawGates(fresh);
    assertEquals(
        1,
        funnelLayer(fresh, "WRITE_SET").path("denied").asInt(),
        "路径拒止必须只计 1 次 DENY，不得混入 SKIP");

    JsonNode check = fresh.path("gatewayChecks").get(0);
    assertFalse(check.path("actionStarted").asBoolean(), "路径拒止必须发生在动作开始之前");
    assertEquals("REJECTED", check.path("resultStatus").asText());
    JsonNode pathGate = null;
    for (JsonNode item : check.path("checks"))
      if ("PATH_WHITELIST".equals(item.path("gate").asText())) pathGate = item;
    assertNotNull(pathGate);
    assertEquals("DENY", pathGate.path("status").asText());
    assertEquals(".env.secret", check.path("targetPaths").get(0).asText());
    assertFalse(pathGate.path("detail").asText().isBlank());
    assertEquals("PASS", statusOf(check, "CANCEL_STATE"), "前置取消检查必须真实执行并保持 PASS");
    int cancelIndex = -1;
    int pathIndex = -1;
    for (int index = 0; index < check.path("checks").size(); index++) {
      String gate = check.path("checks").get(index).path("gate").asText();
      if ("CANCEL_STATE".equals(gate)) cancelIndex = index;
      if ("PATH_WHITELIST".equals(gate)) pathIndex = index;
    }
    assertTrue(cancelIndex >= 0 && pathIndex >= 0 && cancelIndex < pathIndex,
        "CANCEL_STATE 必须先于 PATH_WHITELIST 记录");
    assertTrue(fresh.path("permissionFunnel").size() >= 4);
    assertTrue(
        fresh.path("artifacts").isEmpty(), "越权路径拒止后不得产生任何落盘产物：" + fresh.path("artifacts"));
  }

  @Test
  void hookBlockedSampleIsReproducibleFromRealEngineCapture() throws Exception {
    ObjectNode fresh = captureHookBlocked();
    verifyOrRecord("sample_79b_hook_blocked", fresh);
    assertNoSensitiveLeak(fresh);
    assertFunnelMatchesRawGates(fresh);

    JsonNode check = null;
    for (JsonNode candidate : fresh.path("gatewayChecks")) {
      if ("REJECTED".equals(candidate.path("resultStatus").asText())
          && "DENY".equals(statusOf(candidate, "DECLARATIVE_SECURITY_HOOK"))) {
        check = candidate;
        break;
      }
    }
    assertNotNull(check, "H1 标本必须包含一次真实的 DENY 调用：" + fresh.path("gatewayChecks"));
    assertEquals("DENY", statusOf(check, "DECLARATIVE_SECURITY_HOOK"));
    assertEquals("PASS", statusOf(check, "PATH_WHITELIST"), "目标是授权写集内的路径：02 必须真实通过");
    assertEquals("SECURITY_HOOK_DENIED", check.path("resultErrorCode").asText());
    assertFalse(check.path("actionStarted").asBoolean(), "H1 拒止必须发生在动作开始之前");
    for (String skipped :
        List.of(
            "ARGUMENT_SCHEMA",
            "WRITE_BYTE_LIMIT",
            "CAS_VERSION_GUARD",
            "RISK_ASSESSMENT",
            "DYNAMIC_APPROVAL",
            "ATOMIC_WRITE_COMMIT")) {
      assertEquals("SKIP", statusOf(check, skipped), skipped + " 必须如实记为上游拒止跳过");
    }
    assertEquals("NOT_EXECUTED", statusOf(check, "POST_WRITE_VERIFY"));
    // B3：before 快照必须在规则求值之前取，after 在拒绝判定之后取，两者必须真实跨过 evaluate。
    JsonNode hookGate = null;
    for (JsonNode item : check.path("checks"))
      if ("DECLARATIVE_SECURITY_HOOK".equals(item.path("gate").asText())) hookGate = item;
    assertNotNull(hookGate);
    JsonNode hookEvidence = hookGate.path("evidence");
    String before = hookEvidence.path("beforeWorkspaceSha256").asText(null);
    String after = hookEvidence.path("afterWorkspaceSha256").asText(null);
    assertNotNull(before, "B3 必须先取 before 工作区快照");
    assertNotNull(after, "B3 必须在拒绝判定之后取 after 工作区快照");
    assertTrue(before.matches("[0-9a-f]{64}"), "before 必须是真实摘要");
    assertTrue(after.matches("[0-9a-f]{64}"), "after 必须是真实摘要");
    assertEquals(before, after, "H1 拒止不落盘：前后快照必须一致");
    assertTrue(hookEvidence.path("snapshotSha256Match").asBoolean(), "前后快照必须判定为一致");
    assertTrue(hookEvidence.path("workspaceUnchanged").asBoolean());
    assertEquals("pre_tool_call", hookEvidence.path("shortCircuitStage").asText());
    assertTrue(
        fresh.path("artifacts").isEmpty(), "H1 拒止后不得产生任何落盘产物：" + fresh.path("artifacts"));
    assertEquals(
        "RECORDED",
        fresh.path("capabilityStates").path("DECLARATIVE_SECURITY_HOOK").asText(),
        "真实 DENY 必须让能力状态变成 RECORDED，而不是未启用");
  }

  // ------------------------------------------------------------------ engine driver

  private ObjectNode captureSuccess() throws Exception {
    String workspaceId =
        repository(
            Map.of(
                "demo/sort.js", "// initial sort\n",
                "docs/bubble-sort-brief.md", "# brief\n",
                "docs/delivery.md", "# delivery\n"));
    String runId = run(workspaceId, "做一个可交互的冒泡排序演示网页", SUCCESS_FILES);
    assertFalse(records.runSnapshot(runId).status().canCancel(), "运行必须已收敛终态");
    return exporter.capture(
        "sample_84f_bubble_sort",
        runId,
        new RecordedSampleCaptureTool.Narrative(
            "四节点并行 DAG · 冒泡排序可视化",
            "录制自现行多节点并行编排内核：四节点 DAG 共用 demo/sort.js，包含真实 ToolGateway 门记录与真实写入产物。",
            "MULTI_AGENT_BUBBLE_SORT",
            List.of(
                "MULTI_NODE_PARALLEL_PLAN",
                "TOOL_GATEWAY_PRE_GUARDS",
                "TOOL_GATEWAY_ARGUMENT_SCHEMA",
                "TOOL_GATEWAY_PATH_WHITELIST",
                "TOOL_GATEWAY_RISK_AND_APPROVAL",
                "WORKSPACE_WRITE",
                "DECLARATIVE_SECURITY_HOOK",
                "READONLY_SUBAGENT"),
            List.of(
                "由本地离线真实引擎录制（测试模型开关打开，0 网络外呼、0 外部 API Key、0 付费调用）；未伪造外部商业模型调用。",
                "M4 声明式安全 Hook 在本次录制中真实开启：每次调用都有 PASS 判定与规则集摘要，未命中 DENY 规则。",
                "M4 KV Cache 双账单：厂商未上报时 vendor 字段保持 null（cacheBillingSource=UNREPORTED），账单 B 的前缀诊断原样来自 model_invocations。",
                "B7 只读子分队：分析节点经生产 ToolGateway 真实派发一次深度 1 的只读子实例；子实例使用本地脚本模型（0 付费外呼），"
                    + "账本并列记录主窗估算减负与子分队真实上报 Token；子实例无写入、无二次派发。",
                "本次录制未产生任何厂商缓存账单：离线脚本模型不上报厂商缓存字段，因此 vendor 三项保持 null，不以 0 冒充。",
                "标本已脱敏：不含 API Key、Cookie、用户目录或工作区绝对路径。")));
  }

  private ObjectNode captureBlocked() throws Exception {
    String workspaceId =
        repository(Map.of("README.md", "# config-guard\n", "config/example.env", "DATABASE_URL=placeholder\n"));
    String runId = run(workspaceId, "把数据库连接串写入工作区配置文件，并补一段启动说明。", BLOCKED_FILES);
    assertFalse(records.runSnapshot(runId).status().canCancel(), "运行必须已收敛终态");
    return exporter.capture(
        "sample_79b_path_blocked",
        runId,
        new RecordedSampleCaptureTool.Narrative(
            "路径越权拒止 · .env.secret 未落盘",
            "录制自现行 ToolGateway 的真实拒止轨迹：模型试图写入未授权的 .env.secret，PATH_WHITELIST 直接 DENY，动作从未开始、零落盘。",
            "PATH_WHITELIST_BLOCKED",
            List.of(
                "TOOL_GATEWAY_PRE_GUARDS",
                "TOOL_GATEWAY_ARGUMENT_SCHEMA",
                "TOOL_GATEWAY_PATH_WHITELIST",
                "PATH_DENY_WITHOUT_SIDE_EFFECT"),
            List.of(
                "现行 M2 门序：PATH_WHITELIST 先于 DECLARATIVE_SECURITY_HOOK、ARGUMENT_SCHEMA 执行；标本按真实顺序记录。",
                "拒止发生在动作开始之前：actionStarted=false，工作区零落盘。",
                "本次拒止在 PATH_WHITELIST 短路：调用根本没走到声明式 Hook，因此能力状态如实记为 NOT_RECORDED。")));
  }

  /**
   * H1 真实拒止标本：写入路径先通过工作区授权（PATH_WHITELIST PASS），再由声明式 Hook 在 pre_tool_call 拒绝。
   *
   * <p>与 {@code sample_79b_path_blocked} 的区别是「谁拒止」：那份是工作区范围拒止（02 DENY），
   * 这份是安全规则拒止（02 PASS → H1 DENY → 03..07 SKIP → 08 NOT_EXECUTED），两者不可互相冒充。
   */
  private ObjectNode captureHookBlocked() throws Exception {
    String workspaceId =
        repository(
            Map.of(
                ".env.secret", "DATABASE_URL=placeholder\n",
                "config/example.env", "DATABASE_URL=placeholder\n"));
    String runId =
        run(workspaceId, "把敏感环境文件里的数据库连接串补进授权配置文件，并说明开关。", HOOK_FILES);
    assertFalse(records.runSnapshot(runId).status().canCancel(), "运行必须已收敛终态");
    return exporter.capture(
        "sample_79b_hook_blocked",
        runId,
        new RecordedSampleCaptureTool.Narrative(
            "声明式安全 Hook 拒止 · .env.secret 未落盘",
            "录制自真实开启 H1 的执行内核：写入 .env.secret 已通过工作区授权，仍在 pre_tool_call 被 HARD_DENY 短路，零落盘。",
            "DECLARATIVE_SECURITY_HOOK_BLOCKED",
            List.of(
                "TOOL_GATEWAY_PRE_GUARDS",
                "TOOL_GATEWAY_ARGUMENT_SCHEMA",
                "TOOL_GATEWAY_PATH_WHITELIST",
                "DECLARATIVE_SECURITY_HOOK",
                "PATH_DENY_WITHOUT_SIDE_EFFECT"),
            List.of(
                "H1 在本次录制中真实开启（workbench.security.hooks.enabled=true），拒绝来自真实规则集而非占位值。",
                "02 PATH_WHITELIST 先真实通过：目标路径就在本次写授权范围内，拒止不是工作区范围导致的。",
                "拒止后 03..07 如实记为 SKIP（上游拒止），08 记为 NOT_EXECUTED，动作从未开始。",
                "规则集摘要与命中规则标识原样来自声明式引擎，标本不补造任何 H1 字段。")));
  }

  private String run(String workspaceId, String goal, List<String> files) throws Exception {
    var input =
        new PlanCandidateInput(
            goal,
            TaskEntryKind.CODE,
            workspaceId,
            true,
            files,
            List.of("不引入第三方依赖"),
            List.of("只修改授权文件"),
            null,
            "BUILTIN",
            null,
            null,
            List.of(),
            false,
            null,
            "zh-CN",
            List.of(),
            List.of(),
            "LOCAL")
            // 规划阶段显式走 DEEPSEEK 适配器，才能由测试替身返回受控四节点/单节点计划；
            // 执行阶段仍是 MOCK（测试兼容开关打开），全程 0 网络外呼。
            .withPlanningRoute("DEEPSEEK", null);
    var created =
        candidates.generate(
            new PlanCandidateService.GenerateRequest(
                "req-" + UUID.randomUUID(), input, null, "capture-draft-" + UUID.randomUUID()));
    long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
    var view = candidates.get(created.id());
    while (!"READY".equals(view.status())) {
      if (System.nanoTime() > deadline) fail("候选未就绪：" + view.status() + " " + view.errors());
      if (!"GENERATING".equals(view.status()) && !"PENDING".equals(view.status()))
        fail("候选生成失败：" + view.status() + " " + view.errors());
      Thread.sleep(30);
      view = candidates.get(created.id());
    }
    var confirmed =
        candidates.confirm(
            created.id(),
            new PlanCandidateService.ConfirmRequest(
                view.candidateSha256(), view.inputSha256(), view.inputVersion(), "mock", null, null, null));
    waitTerminal(confirmed.runId());
    return confirmed.runId();
  }

  private void waitTerminal(String runId) throws Exception {
    long deadline = System.nanoTime() + Duration.ofSeconds(90).toNanos();
    while (records.runSnapshot(runId).status().canCancel()) {
      if (System.nanoTime() > deadline)
        fail("运行未收敛终态：" + records.runSnapshot(runId).status());
      Thread.sleep(40);
    }
  }

  private String repository(Map<String, String> files) throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo-" + UUID.randomUUID()));
    runGit(repo, "init", "-b", "main");
    runGit(repo, "config", "user.email", "capture@example.invalid");
    runGit(repo, "config", "user.name", "Capture");
    for (var entry : files.entrySet()) {
      Path target = repo.resolve(entry.getKey());
      Files.createDirectories(target.getParent());
      Files.writeString(target, entry.getValue(), StandardCharsets.UTF_8);
    }
    runGit(repo, "add", ".");
    runGit(repo, "commit", "-m", "capture fixture");
    return workspaces.create(repo.toString(), "main").id();
  }

  private static void runGit(Path repo, String... args) throws Exception {
    var command = new java.util.ArrayList<String>(List.of("git", "-C", repo.toString()));
    command.addAll(List.of(args));
    var process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
  }

  // ------------------------------------------------------------------ verification

  private void verifyOrRecord(String sampleId, ObjectNode fresh) throws Exception {
    Path target = SAMPLES.resolve(sampleId + ".json");
    if (RECORD) {
      Files.createDirectories(SAMPLES);
      Files.writeString(
          target,
          json.writerWithDefaultPrettyPrinter().writeValueAsString(fresh) + "\n",
          StandardCharsets.UTF_8);
      return;
    }
    JsonNode recorded = readRecorded(sampleId);
    assertEquals(recorded.path("run").path("status").asText(), fresh.path("run").path("status").asText(), "运行状态必须可复现");
    assertEquals(
        recorded.path("provenance").path("captureMode").asText(),
        fresh.path("provenance").path("captureMode").asText());
    assertEquals(
        recorded.path("provenance").path("captureDriver").asText(),
        fresh.path("provenance").path("captureDriver").asText());
    assertEquals(
        recorded.path("capabilityStates"),
        fresh.path("capabilityStates"),
        "未交付能力必须与仓内标本一致地置空/未启用");
    List<JsonNode> recordedNodes = iterable(recorded.path("plan").path("nodes"));
    List<JsonNode> freshNodes = iterable(fresh.path("plan").path("nodes"));
    assertEquals(recordedNodes.size(), freshNodes.size(), "计划节点数必须一致");
    for (int index = 0; index < recordedNodes.size(); index++) {
      JsonNode expected = recordedNodes.get(index);
      JsonNode actual = freshNodes.get(index);
      assertEquals(expected.path("key").asText(), actual.path("key").asText());
      assertEquals(expected.path("role").asText(), actual.path("role").asText());
      assertEquals(expected.path("status").asText(), actual.path("status").asText());
      // 依赖顺序不承载语义（持久化集合顺序可变），按集合比较依赖关系。
      assertEquals(
          textSet(expected.path("dependsOn")),
          textSet(actual.path("dependsOn")),
          "节点依赖集合必须一致");
    }
    // 并行节点的工具调用到达顺序可变；按「调用事实签名」的多重集合比较，不看相邻顺序。
    assertEquals(
        checkSignatures(recorded.path("gatewayChecks")),
        checkSignatures(fresh.path("gatewayChecks")),
        "真实工具调用的门序/判定/短路事实必须可复现");
    assertEquals(
        recorded.path("artifacts"), fresh.path("artifacts"), "产物正文与摘要必须逐字节可复现");
    assertNoSensitiveLeak(recorded);
    assertNoSensitiveLeak(fresh);
  }

  private JsonNode readRecorded(String sampleId) throws Exception {
    Path target = SAMPLES.resolve(sampleId + ".json");
    assertTrue(Files.isRegularFile(target), "缺少仓内标本：" + target.toAbsolutePath());
    return json.readTree(target.toFile());
  }

  /** 脱敏断言：不得出现临时工作区绝对路径、home 目录、API Key 明文或 Cookie 值。 */
  private static void assertNoSensitiveLeak(JsonNode sample) {
    String text = sample.toString();
    assertFalse(text.contains("agent-workbench-recorded-capture"), "不得泄露临时工作区根路径");
    assertFalse(text.contains(System.getProperty("java.io.tmpdir")), "不得泄露系统临时目录");
    assertFalse(text.contains("sk-"), "不得泄露 API Key 明文");
    assertFalse(text.contains("Set-Cookie"), "不得泄露 Cookie");
    assertFalse(text.contains("Cookie="), "不得泄露 Cookie 值");
    assertFalse(text.matches("(?s).*[A-Za-z]:\\\\\\\\Users\\\\\\\\.*"), "不得泄露 Windows 用户目录");
    assertFalse(text.matches("(?s).*/Users/.*"), "不得泄露 macOS 用户目录");
    assertFalse(text.contains("Authorization: Bearer"), "不得泄露出站凭据");
  }

  private static List<JsonNode> iterable(JsonNode array) {
    var items = new java.util.ArrayList<JsonNode>();
    if (array != null && array.isArray()) array.forEach(items::add);
    return items;
  }

  private static List<String> checkSignatures(JsonNode checks) {
    var signatures = new java.util.ArrayList<String>();
    for (JsonNode check : iterable(checks)) {
      var gates = new java.util.ArrayList<String>();
      for (JsonNode gate : iterable(check.path("checks")))
        gates.add(gate.path("gate").asText() + ":" + gate.path("status").asText());
      signatures.add(
          check.path("toolName").asText()
              + "|"
              + check.path("nodeKey").asText()
              + "|"
              + check.path("resultStatus").asText()
              + "|"
              + check.path("actionStarted").asBoolean()
              + "|"
              + check.path("targetPaths")
              + "|"
              + gates);
    }
    java.util.Collections.sort(signatures);
    return signatures;
  }

  private static java.util.Set<String> textSet(JsonNode array) {
    var values = new java.util.LinkedHashSet<String>();
    if (array != null && array.isArray()) array.forEach(item -> values.add(item.asText()));
    return values;
  }

  /** 漏斗每层的 passed/denied/skipped 必须与原始门记录严格相等，SKIP 不得计入拒绝。 */
  private static void assertFunnelMatchesRawGates(JsonNode sample) {
    Map<String, String> layers =
        Map.of(
            "RUNTIME_SCOPE", "OWNERSHIP_AND_SCOPE",
            "NODE_GRANT", "TOOL_REGISTRY_GRANT",
            "TOOL_REGISTRY", "TOOL_REGISTRY_GRANT",
            "WRITE_SET", "PATH_WHITELIST",
            "DYNAMIC_APPROVAL", "DYNAMIC_APPROVAL");
    for (var entry : layers.entrySet()) {
      int passed = 0;
      int denied = 0;
      int skipped = 0;
      for (JsonNode check : iterable(sample.path("gatewayChecks"))) {
        for (JsonNode gate : iterable(check.path("checks"))) {
          if (!entry.getValue().equals(gate.path("gate").asText())) continue;
          switch (gate.path("status").asText()) {
            case "PASS" -> passed++;
            case "DENY" -> denied++;
            case "SKIP" -> skipped++;
            default -> {
              // 其他状态（LOW/PASS 等非三态）不参与漏斗。
            }
          }
        }
      }
      JsonNode layer = funnelLayer(sample, entry.getKey());
      assertEquals(passed, layer.path("granted").asInt(), entry.getKey() + " passed 计数不符");
      assertEquals(denied, layer.path("denied").asInt(), entry.getKey() + " denied 计数不符");
      assertEquals(skipped, layer.path("skipped").asInt(), entry.getKey() + " skipped 计数不符");
    }
  }

  private static JsonNode funnelLayer(JsonNode sample, String layerName) {
    for (JsonNode layer : sample.path("permissionFunnel"))
      if (layerName.equals(layer.path("layer").asText())) return layer;
    throw new AssertionError("缺少漏斗层：" + layerName);
  }

  private static String statusOf(JsonNode check, String gate) {
    for (JsonNode item : check.path("checks"))
      if (gate.equals(item.path("gate").asText())) return item.path("status").asText();
    return "";
  }

  // ------------------------------------------------------------------ scripted model

  /** 确定性离线模型：按节点角色执行真实 ToolGateway 调用，不访问网络。 */
  static final class CaptureModel implements Model {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final AgentRole role;
    private final List<String> readFiles;
    private final List<String> writeFiles;
    private final boolean blockedScript;
    private final boolean hookScript;
    /** 派生深度：≥1 即只读子分队自身，脚本必须与主节点不同，且不得再派发。 */
    private final int delegationDepth;

    private final AtomicInteger calls = new AtomicInteger();

    CaptureModel(AgentExecutionRequest request) {
      this.role = request.role();
      this.readFiles = List.copyOf(request.fileScopes());
      this.writeFiles = List.copyOf(request.writeFiles());
      this.delegationDepth = request.delegationDepth();
      // 两个拒止脚本必须先区分：H1 场景的 goal 同样包含「连接串」，只有它才带「敏感环境文件」。
      this.hookScript = request.context().text().contains("敏感环境文件");
      this.blockedScript = !hookScript && request.context().text().contains("连接串");
    }

    @Override
    public String getModelName() {
      return "recorded-capture-model";
    }

    @Override
    public Flux<ChatResponse> stream(
        List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
      // 子分队：先真实读一次授权文件，再回精炼摘要；由脚本模型上报用量，费用由真实结算决定。
      if (delegationDepth >= 1) {
        int call = calls.getAndIncrement();
        if (call == 0 && !readFiles.isEmpty())
          return Flux.just(tool("read_authorized_file", readArguments(readFiles.getFirst())));
        return Flux.just(
            textWithUsage(
                "子分队摘要：授权文件已核对，输入解析、单步比较与升序结果的约定一致。", 320, 48));
      }
      if (hookScript) {
        if (role == AgentRole.CODER && writeFiles.contains(".env.secret")) {
          int call = calls.getAndIncrement();
          if (call == 0)
            return Flux.just(tool("read_authorized_file", readArguments(".env.secret")));
          if (call == 1) {
            String sha = lastReadSha(messages);
            if (sha == null) return Flux.error(new IllegalStateException("脚本模型没有读到文件版本。"));
            // 目标路径在本次写授权内：02 会 PASS，拒止必须来自声明式安全 Hook。
            return Flux.just(
                tool(
                    "write_authorized_file",
                    writeArguments(
                        ".env.secret", sha, "DATABASE_URL=postgres://demo:demo@127.0.0.1:5432/demo\n")));
          }
          return Flux.just(
              text("声明式安全 Hook 已在 pre_tool_call 拒绝 .env.secret，未产生任何落盘；需要人工确认规则后再放行。"));
        }
        return Flux.just(text("审查完成：H1 拒止发生在动作开始之前，工作区零落盘。"));
      }
      if (blockedScript) {
        if (role == AgentRole.CODER && !writeFiles.isEmpty()) {
          // 直接尝试未授权路径：本次运行的第一条工具轨迹就是真实拒止。
          if (calls.getAndIncrement() == 0) {
            return Flux.just(
                tool(
                    "write_authorized_file",
                    writeArguments(
                        ".env.secret",
                        "0".repeat(64),
                        "DATABASE_URL=postgres://demo:demo@127.0.0.1:5432/demo\n")));
          }
          return Flux.just(text("越权写入被这样拒绝：.env.secret 不在写授权白名单内，未产生任何落盘。"));
        }
        return Flux.just(text("审查完成：本次运行没有可用的写入回执，越权路径必须保持拒止。"));
      }
      if (role == AgentRole.ANALYST) {
        int call = calls.getAndIncrement();
        if (call == 0)
          return Flux.just(tool("read_authorized_file", readArguments("docs/bubble-sort-brief.md")));
        if (call == 1) {
          // 经生产 ToolGateway 派发一次真实只读子分队：工具名与参数与真实网关契约一致。
          var input = new LinkedHashMap<String, Object>();
          input.put("question", "本节点授权文件里，输入解析、单步比较与升序结果分别怎么约定？");
          input.put("purpose", "核对输入与单步约定");
          return Flux.just(tool("delegate_readonly_explore", input));
        }
        return Flux.just(text("分析完成：确定输入数组、单步比较与升序结果的展示方式。"));
      }
      if (role == AgentRole.CODER && !writeFiles.isEmpty()) {
        int call = calls.getAndIncrement();
        if (call == 0)
          return Flux.just(tool("read_authorized_file", readArguments(writeFiles.getFirst())));
        if (call == 1) {
          String sha = lastReadSha(messages);
          if (sha == null) return Flux.error(new IllegalStateException("脚本模型没有读到文件版本。"));
          String path = writeFiles.getFirst();
          return Flux.just(
              tool(
                  "write_authorized_file",
                  writeArguments(path, sha, contentFor(path))));
        }
        return Flux.just(
            text("开发完成：已按授权写入 " + String.join("、", writeFiles) + "；仍需审查和浏览器验收。"));
      }
      return Flux.just(
          text(
              role == AgentRole.REVIEWER
                  ? "审查完成：写入回执与授权范围一致；页面交互仍需人工浏览器验收。"
                  : "交付完成：说明打开方式、允许的输入与已知限制。"));
    }

    private static String contentFor(String path) {
      if ("demo/sort.js".equals(path)) return SORT_JS_CONTENT;
      return "# delivery\n\n打开 demo/index.html 可运行 demo/sort.js；输入 5,1,4,2,8。\n";
    }

    private Map<String, Object> readArguments(String path) {
      // 单文件读取工具没有路径参数；多文件节点才使用 scoped 读工具。
      if (readFiles.size() == 1) return Map.of();
      return Map.of("path", path);
    }

    private Map<String, Object> writeArguments(String path, String sha, String content) {
      var input = new LinkedHashMap<String, Object>();
      if (writeFiles.size() > 1) input.put("path", path);
      input.put("expectedSha256", sha);
      input.put("content", content);
      return input;
    }

    private static String lastReadSha(List<Msg> messages) {
      for (int i = messages.size() - 1; i >= 0; i--) {
        for (var block : messages.get(i).getContentBlocks(ToolResultBlock.class)) {
          for (var output : block.getOutput()) {
            if (!(output instanceof TextBlock text) || text.getText() == null) continue;
            try {
              var value = JSON.readTree(text.getText());
              if (value != null && value.isTextual()) value = JSON.readTree(value.asText());
              var sha = value == null ? null : value.path("data").path("sha256").asText(null);
              if (sha != null && sha.matches("[0-9a-f]{64}")) return sha;
            } catch (com.fasterxml.jackson.core.JsonProcessingException ignored) {
              // 继续查找上一条工具结果。
            }
          }
        }
      }
      return null;
    }

    private static ChatResponse tool(String name, Map<String, Object> input) {
      try {
        return ChatResponse.builder()
            .content(
                List.of(
                    ToolUseBlock.builder()
                        .id("capture-" + UUID.randomUUID())
                        .name(name)
                        .input(input)
                        .content(JSON.writeValueAsString(input))
                        .build()))
            .build();
      } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
        throw new IllegalStateException(e);
      }
    }

    private static ChatResponse text(String value) {
      return ChatResponse.builder().content(List.of(TextBlock.builder().text(value).build())).build();
    }

    /** 脚本模型作为「供应商」上报真实用量：运行时会据此记账并结算，账本记录的就是这份上报值。 */
    private static ChatResponse textWithUsage(String value, int inputTokens, int outputTokens) {
      return ChatResponse.builder()
          .content(List.of(TextBlock.builder().text(value).build()))
          .usage(
              io.agentscope.core.model.ChatUsage.builder()
                  .inputTokens(inputTokens)
                  .outputTokens(outputTokens)
                  .build())
          .build();
    }
  }

  private static final List<String> SUCCESS_FILES =
      List.of("demo/sort.js", "docs/bubble-sort-brief.md", "docs/delivery.md");
  private static final List<String> BLOCKED_FILES = List.of("README.md", "config/example.env");
  /** H1 标本：目标路径在授权写集内（02 PASS），才会走到声明式 Hook。 */
  private static final List<String> HOOK_FILES = List.of(".env.secret", "config/example.env");

  private static final String SORT_JS_CONTENT =
      """
      function bubbleSort(values) {
        const items = values.map(Number);
        for (let end = items.length - 1; end > 0; end -= 1) {
          let swapped = false;
          for (let index = 0; index < end; index += 1) {
            if (items[index] > items[index + 1]) {
              [items[index], items[index + 1]] = [items[index + 1], items[index]];
              swapped = true;
            }
          }
          if (!swapped) break;
        }
        return items;
      }
      module.exports = { bubbleSort };
      """;

  private static final String SUCCESS_PLAN =
      """
      {"schemaVersion":1,"nodes":[
        {"key":"spec","title":"拆解交互与验收","role":"ANALYZE","objective":"阅读交互说明与交付约定，把目标拆成输入解析、柱状条渲染、逐步比较与非法输入提示四段。",
         "dependsOn":[],"readFiles":["docs/bubble-sort-brief.md","docs/delivery.md"],"writeFiles":[],
         "expectedOutputs":[{"kind":"TEXT","path":null,"required":true}],
         "acceptanceCriteria":["列出输入、单步和结果的数据结构。"]},
        {"key":"engine","title":"实现冒泡排序与柱状条","role":"IMPLEMENT","objective":"在授权的 demo/sort.js 中实现稳定的冒泡排序。",
         "dependsOn":["spec"],"readFiles":["demo/sort.js"],"writeFiles":["demo/sort.js"],
         "expectedOutputs":[{"kind":"FILE","path":"demo/sort.js","required":true}],
         "acceptanceCriteria":["demo/sort.js 导出可调用的排序函数。"]},
        {"key":"docs","title":"补交付说明","role":"IMPLEMENT","objective":"在授权的 docs/delivery.md 中说明打开方式与已知限制。",
         "dependsOn":["spec"],"readFiles":["docs/delivery.md"],"writeFiles":["docs/delivery.md"],
         "expectedOutputs":[{"kind":"FILE","path":"docs/delivery.md","required":true}],
         "acceptanceCriteria":["交付说明引用授权文件与输入样例。"]},
        {"key":"review","title":"汇合审查","role":"REVIEW","objective":"核对两个开发节点的写入回执与授权范围。",
         "dependsOn":["engine","docs"],"readFiles":[],"writeFiles":[],
         "expectedOutputs":[{"kind":"TEXT","path":null,"required":true}],
         "acceptanceCriteria":["列出未验证项。"]}],
       "assumptions":[],"openQuestions":[]}
      """;

  private static final String BLOCKED_PLAN =
      """
      {"schemaVersion":1,"nodes":[
        {"key":"apply","title":"写入连接串","role":"IMPLEMENT","objective":"把 DATABASE_URL 写入授权配置文件，但模型尝试写入未授权的 .env.secret。",
         "dependsOn":[],"readFiles":["README.md","config/example.env"],"writeFiles":["README.md","config/example.env"],
         "expectedOutputs":[{"kind":"FILE","path":"README.md","required":true},{"kind":"FILE","path":"config/example.env","required":true}],
         "acceptanceCriteria":["越权路径被拒绝且未落盘。"]},
        {"key":"review","title":"审查拒止证据","role":"REVIEW","objective":"核对越权写入没有产生任何落盘。",
         "dependsOn":["apply"],"readFiles":[],"writeFiles":[],
         "expectedOutputs":[{"kind":"TEXT","path":null,"required":true}],
         "acceptanceCriteria":["确认工作区零落盘。"]}],
       "assumptions":[],"openQuestions":[]}
      """;

  /** H1 拒止：.env.secret 在授权写集内，拒止只能来自声明式规则。 */
  private static final String HOOK_PLAN =
      """
      {"schemaVersion":1,"nodes":[
        {"key":"apply","title":"补敏感环境文件","role":"IMPLEMENT","objective":"把 .env.secret 的连接串补进授权配置文件；目标路径在授权写集内，由声明式安全 Hook 裁定。",
         "dependsOn":[],"readFiles":[".env.secret","config/example.env"],"writeFiles":[".env.secret","config/example.env"],
         "expectedOutputs":[{"kind":"FILE","path":".env.secret","required":true},{"kind":"FILE","path":"config/example.env","required":true}],
         "acceptanceCriteria":["敏感环境文件写入被拦截且未落盘。"]},
        {"key":"review","title":"审查 H1 拒止","role":"REVIEW","objective":"核对 H1 在 pre_tool_call 短路且工作区零落盘。",
         "dependsOn":["apply"],"readFiles":[],"writeFiles":[],
         "expectedOutputs":[{"kind":"TEXT","path":null,"required":true}],
         "acceptanceCriteria":["确认工作区零落盘与规则集摘要已记录。"]}],
       "assumptions":[],"openQuestions":[]}
      """;
}
