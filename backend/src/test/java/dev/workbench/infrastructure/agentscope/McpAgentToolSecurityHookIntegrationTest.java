package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.tool.AgentToolContext;
import dev.workbench.framework.tool.SecurityHookPort;
import dev.workbench.framework.tool.ToolApprovalAction;
import dev.workbench.framework.tool.ToolApprovalDecision;
import dev.workbench.framework.tool.ToolRiskAssessment;
import dev.workbench.framework.tool.WorkspaceSnapshotPort;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.infrastructure.mcp.McpClientManager;
import dev.workbench.infrastructure.mcp.McpToolProvider;
import dev.workbench.persistence.entity.UserMcpServerEntity;
import dev.workbench.persistence.entity.UserMcpToolEntity;
import dev.workbench.tool.DeclarativeSecurityHookEngine;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.DefaultResourceLoader;

/**
 * H1 真实联动：生产 {@link McpAgentTool} → 生产 {@code ToolGateway} → 生产 {@link
 * DeclarativeSecurityHookEngine}（真实 YAML 规则）。
 *
 * <p>回归 S-06 的 H1 断链：{@code McpAgentTool} 曾用 3 参构造器创建网关，H1 端口与工作区标识全部丢失，
 * 因此即使启用声明式 Hook，MCP 调用也会被记为 {@code NOT_ENABLED} 直接放行。这里只替换外部 MCP 通道
 * （记录型 {@link McpClientManager} 与不发起真实连接的实体绑定），其余全是生产实现。
 */
class McpAgentToolSecurityHookIntegrationTest {
  private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();

  /** 记录型 MCP 客户端：只统计真实 external call，绝不发起任何进程或网络连接。 */
  private static final class RecordingMcpClients extends McpClientManager {
    private final AtomicInteger calls = new AtomicInteger();
    private final AtomicReference<String> lastTool = new AtomicReference<>();
    private final AtomicReference<String> lastArgsJson = new AtomicReference<>();

    private RecordingMcpClients() {
      // executor/guard 不会被使用：本假件只覆写 call，永远不创建底层 transport。
      super(JSON, null, null, "", 1);
    }

    @Override
    public String call(UserMcpServerEntity server, String toolName, String argsJson) {
      calls.incrementAndGet();
      lastTool.set(toolName);
      lastArgsJson.set(argsJson);
      return "{\"ok\":true}";
    }

    private int callCount() {
      return calls.get();
    }
  }

  /** 记录型运行控制：只观测 Gate 5.5 决策时的外部调用计数与玻璃盒轨迹。 */
  private static final class RecordingRuntime implements AgentRuntime {
    private final RecordingMcpClients clients;
    private final AtomicInteger approvals = new AtomicInteger();
    private final AtomicInteger callsWhenApprovalRequested = new AtomicInteger(-1);
    private final AtomicReference<GlassboxModels.ToolCallTrace> trace = new AtomicReference<>();
    private ToolApprovalDecision decision = ToolApprovalDecision.approve();

    private RecordingRuntime(RecordingMcpClients clients) {
      this.clients = clients;
    }

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(dev.workbench.domain.ModelKind modelName) { return dev.workbench.framework.trace.ModelHandle.UNBOUND; }

    @Override
    public void modelResult(Integer inputTokens, Integer outputTokens) {}

    @Override
    public void assemblyResolved(AgentAssemblySnapshot.Components components) {}

    @Override
    public UUID beforeTool(ToolKind tool, int version, String fingerprint) {
      return UUID.randomUUID();
    }

    @Override
    public void check() {}

    @Override
    public void event(EventType type, String message) {}

    @Override
    public void toolResult(String result) {}

    @Override
    public void toolRejected(String safeMessage) {}

    @Override
    public void toolTrace(UUID callId, GlassboxModels.ToolCallTrace value) {
      this.trace.set(value);
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName, int version, String argsJson, ToolRiskAssessment assessment) {
      return recordApproval();
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName,
        int version,
        String argsJson,
        ToolRiskAssessment assessment,
        String specSha256) {
      return recordApproval();
    }

    private ToolApprovalDecision recordApproval() {
      approvals.incrementAndGet();
      // 审批时刻必须还没有任何外部调用：H1 的 REQUIRE_APPROVAL 必须在动作之前生效。
      callsWhenApprovalRequested.set(clients.callCount());
      return decision;
    }
  }

  /** 只记录调用次数与工作区标识的只读快照端口。 */
  private static final class RecordingSnapshots implements WorkspaceSnapshotPort {
    private final AtomicInteger calls = new AtomicInteger();
    private final AtomicReference<String> workspaceId = new AtomicReference<>();

    @Override
    public String snapshot(String workspaceId) {
      calls.incrementAndGet();
      this.workspaceId.set(workspaceId);
      return "workspace-sha";
    }
  }

  private static DeclarativeSecurityHookEngine engine(Path rules) {
    return new DeclarativeSecurityHookEngine(
        true, rules.toUri().toString(), new DefaultResourceLoader());
  }

  private static Path rules(Path temp, String yaml) throws Exception {
    Path file = temp.resolve("security-hooks.yaml");
    Files.writeString(file, yaml);
    return file;
  }

  private static McpAgentTool tool(
      RecordingMcpClients clients,
      RecordingRuntime runtime,
      SecurityHookPort hooks,
      WorkspaceSnapshotPort snapshots,
      String riskLevel) {
    var server = mock(UserMcpServerEntity.class);
    when(server.getId()).thenReturn("server-1");
    when(server.getSlug()).thenReturn("notes");
    var definition = mock(UserMcpToolEntity.class);
    when(definition.getName()).thenReturn("create");
    when(definition.getDescription()).thenReturn("外部 MCP 工具");
    when(definition.getRiskLevel()).thenReturn(riskLevel);
    when(definition.getInputSchemaJson())
        .thenReturn("{\"type\":\"object\",\"required\":[\"title\"]}");
    var binding = new McpToolProvider.Binding(server, definition);
    var context =
        new AgentToolContext(
            JSON,
            "ws-h1",
            java.util.List.of("src/app.ts"),
            Scenario.NORMAL,
            runtime,
            new AtomicReference<RuntimeException>(),
            java.util.List.of(),
            "zh-CN",
            "run-h1",
            false,
            java.util.List.of(),
            hooks,
            snapshots);
    return new McpAgentTool(binding, clients, context);
  }

  private static String call(McpAgentTool tool, Map<String, Object> input) {
    return text(tool.callAsync(callParam(input)).block());
  }

  /** ToolResultBlock 的可见正文由其输出块拼接而成。 */
  private static String text(io.agentscope.core.message.ToolResultBlock block) {
    if (block == null || block.getOutput() == null) return "";
    var builder = new StringBuilder();
    for (var output : block.getOutput())
      if (output instanceof io.agentscope.core.message.TextBlock text && text.getText() != null)
        builder.append(text.getText());
    return builder.toString();
  }

  private static io.agentscope.core.tool.ToolCallParam callParam(Map<String, Object> input) {
    var block =
        io.agentscope.core.message.ToolUseBlock.builder()
            .id("call-1")
            .name("mcp::notes::create")
            .input(input)
            .build();
    var param = mock(io.agentscope.core.tool.ToolCallParam.class);
    when(param.getInput()).thenReturn(input);
    when(param.getToolUseBlock()).thenReturn(block);
    return param;
  }

  private static GlassboxModels.GatewayCheck check(
      GlassboxModels.ToolCallTrace trace, String gate) {
    assertNotNull(trace, "工具轨迹必须被记录");
    return trace.gatewayChecks().stream()
        .filter(item -> gate.equals(item.gate()))
        .findFirst()
        .orElseThrow(() -> new AssertionError("缺少安检门：" + gate));
  }

  @Test
  void hardDenyByMcpToolNameBlocksBeforeAnyExternalCall(@TempDir Path temp) throws Exception {
    var clients = new RecordingMcpClients();
    var runtime = new RecordingRuntime(clients);
    var snapshots = new RecordingSnapshots();
    var hooks =
        engine(
            rules(
                temp,
                """
                version: 1
                rules:
                  - id: deny-mcp-notes-create
                    description: 禁止调用该 MCP 工具
                    action: HARD_DENY
                    tools: ["mcp::notes::create"]
                    reason: 该 MCP 工具被声明式策略禁用
                """));
    // 低风险只读工具：唯一可能阻止调用的来源就是 H1，风险策略本身不会触发审批或拒绝。
    var tool = tool(clients, runtime, hooks, snapshots, "LOW");

    String output = call(tool, Map.of("title", "会议记录"));

    assertTrue(output.contains("SECURITY_HOOK_DENIED"), output);
    assertEquals(0, clients.callCount(), "H1 硬拒绝后绝不能触达外部 MCP 服务");
    assertEquals(0, runtime.approvals.get(), "硬拒绝必须发生在 Gate 5.5 之前");
    // 工作区快照端口 + workspaceId 也被 7 参构造器带进网关：拒绝前后各采样一次。
    assertEquals(2, snapshots.calls.get(), "硬拒绝必须采样拒绝前后两次工作区快照");
    assertEquals("ws-h1", snapshots.workspaceId.get());
    var hook = check(runtime.trace.get(), "DECLARATIVE_SECURITY_HOOK");
    assertEquals("DENY", hook.status());
    assertEquals("deny-mcp-notes-create", hook.evidence().get("ruleId"));
    assertEquals("pre_tool_call", hook.evidence().get("shortCircuitStage"));
    assertEquals("workspace-sha", hook.evidence().get("beforeWorkspaceSha256"));
    assertEquals("workspace-sha", hook.evidence().get("afterWorkspaceSha256"));
    assertEquals(Boolean.TRUE, hook.evidence().get("workspaceUnchanged"));
  }

  @Test
  void hardDenyByWriteEffectBlocksBeforeAnyExternalCall(@TempDir Path temp) throws Exception {
    var clients = new RecordingMcpClients();
    var runtime = new RecordingRuntime(clients);
    var snapshots = new RecordingSnapshots();
    var hooks =
        engine(
            rules(
                temp,
                """
                version: 1
                rules:
                  - id: deny-all-mcp-writes
                    description: 禁止所有外部 MCP 写操作
                    action: HARD_DENY
                    effects: [WRITE]
                    reason: 外部 MCP 写操作一律禁止
                """));
    // 高风险 MCP 工具会被映射为 WRITE，并会进入 Gate 5.5；H1 必须在此之前短路。
    var tool = tool(clients, runtime, hooks, snapshots, "HIGH");

    String output = call(tool, Map.of("title", "发布"));

    assertTrue(output.contains("SECURITY_HOOK_DENIED"), output);
    assertEquals(0, clients.callCount(), "按 effect WRITE 命中后绝不能触达外部 MCP 服务");
    assertEquals(0, runtime.approvals.get(), "硬拒绝必须发生在 Gate 5.5 之前");
    var hook = check(runtime.trace.get(), "DECLARATIVE_SECURITY_HOOK");
    assertEquals("DENY", hook.status());
    assertEquals("deny-all-mcp-writes", hook.evidence().get("ruleId"));
    assertEquals(Boolean.TRUE, hook.evidence().get("workspaceUnchanged"));
  }

  @Test
  void requireApprovalOpensGateBeforeExternalCallAndCallsExactlyOnceAfterApproval(
      @TempDir Path temp) throws Exception {
    var clients = new RecordingMcpClients();
    var runtime = new RecordingRuntime(clients);
    var snapshots = new RecordingSnapshots();
    var hooks =
        engine(
            rules(
                temp,
                """
                version: 1
                rules:
                  - id: deny-mcp-writes
                    description: 所有 MCP 写操作一律拒绝
                    action: HARD_DENY
                    effects: [WRITE]
                    reason: MCP 写操作不允许
                  - id: approve-mcp-readonly
                    description: 只读 MCP 调用需要人工确认
                    action: REQUIRE_APPROVAL
                    effects: [READ_ONLY]
                    reason: 只读 MCP 调用需要人工确认
                """));
    // 低风险只读工具：风险策略不会要求审批，只有 H1 REQUIRE_APPROVAL 能把调用挡在动作之前。
    // 生产审批单会带回批准时刻的规则集摘要；缺失摘要会被审批后的 H1 复验按 fail-closed 拒绝。
    runtime.decision =
        new ToolApprovalDecision(
            ToolApprovalAction.APPROVE, null, "已批准", "approval-1", hooks.ruleSetSha256());
    var tool = tool(clients, runtime, hooks, snapshots, "LOW");

    String output = call(tool, Map.of("title", "会议记录"));

    assertEquals(1, runtime.approvals.get(), "H1 REQUIRE_APPROVAL 必须打开 Gate 5.5");
    assertEquals(0, runtime.callsWhenApprovalRequested.get(), "审批时刻外部调用必须仍为 0 次");
    assertEquals(1, clients.callCount(), "批准后真实外部调用必须恰好一次：" + output);
    assertEquals("create", clients.lastTool.get());
    assertTrue(clients.lastArgsJson.get().contains("会议记录"), clients.lastArgsJson.get());
    assertTrue(output.contains("SUCCEEDED"), output);
    var hook = check(runtime.trace.get(), "DECLARATIVE_SECURITY_HOOK");
    assertEquals("REQUIRE_APPROVAL", hook.status());
    assertEquals("approve-mcp-readonly", hook.evidence().get("ruleId"));
    // 风险门本身是 LOW：审批要求完全来自 H1，证明 Hook 真的接进了 MCP 网关。
    var risk = check(runtime.trace.get(), "RISK_ASSESSMENT");
    assertEquals("LOW", risk.status());
    assertEquals(Boolean.FALSE, risk.evidence().get("requiresApproval"));
    var approval = check(runtime.trace.get(), "DYNAMIC_APPROVAL");
    assertEquals("PASS", approval.status());
    assertEquals(Boolean.TRUE, approval.evidence().get("required"));
  }

  @Test
  void rejectedApprovalNeverCallsExternalMcpTool(@TempDir Path temp) throws Exception {
    var clients = new RecordingMcpClients();
    var runtime = new RecordingRuntime(clients);
    runtime.decision = ToolApprovalDecision.reject("用户拒绝本次调用");
    var hooks =
        engine(
            rules(
                temp,
                """
                version: 1
                rules:
                  - id: approve-mcp-notes-create
                    description: MCP 工具调用需要人工确认
                    action: REQUIRE_APPROVAL
                    tools: ["mcp::notes::create"]
                """));
    var tool = tool(clients, runtime, hooks, new RecordingSnapshots(), "LOW");

    String output = call(tool, Map.of("title", "会议记录"));

    assertEquals(1, runtime.approvals.get());
    assertEquals(0, runtime.callsWhenApprovalRequested.get(), "审批时刻外部调用必须仍为 0 次");
    assertEquals(0, clients.callCount(), "审批被拒绝后绝不能触达外部 MCP 服务");
    assertTrue(output.contains("APPROVAL_REJECTED"), output);
    assertEquals("DENY", check(runtime.trace.get(), "DYNAMIC_APPROVAL").status());
    assertEquals("NOT_EXECUTED", check(runtime.trace.get(), "ATOMIC_WRITE_COMMIT").status());
  }
}
