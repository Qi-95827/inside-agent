package dev.workbench.framework.tool;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

/** M2：规范 8 门 + 独立 H1 的真实执行顺序、证据与非文件写反例。 */
class ToolGatewayM2GatesTest {
  private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();

  @Test
  void successfulWorkspaceWriteEmitsCanonicalOrderAndAtomicEvidence() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    String args =
        json.createObjectNode()
            .put("path", "demo/sort.js")
            .put("expectedSha256", "a".repeat(64))
            .put("content", "const a = 1;")
            .toString();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            args,
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            value -> ResourceVersion.encode(Map.of("demo/sort.js", "b".repeat(64))),
            null,
            null,
            List.of("demo/sort.js"),
            () -> "ok",
            ToolRiskLevel.LOW,
            "",
            value ->
                Map.of(
                    "targetPath", "demo/sort.js",
                    "beforeSha256", "a".repeat(64),
                    "beforeResourceVersion", ResourceVersion.encode(Map.of("demo/sort.js", "a".repeat(64))),
                    "afterSha256", "b".repeat(64),
                    "afterResourceVersion", ResourceVersion.encode(Map.of("demo/sort.js", "b".repeat(64))),
                    "atomicReplace", true,
                    "postWriteSampled", true,
                    "matchesWrittenContent", true,
                    "expectedWrittenSha256", "b".repeat(64)));

    assertEquals("SUCCEEDED", read(output).path("status").asText());
    List<String> gates = runtime.trace.gatewayChecks().stream().map(GlassboxModels.GatewayCheck::gate).toList();
    assertEquals(
        List.of(
            "BUDGET_AND_LOOP",
            "CANCEL_STATE",
            "OWNERSHIP_AND_SCOPE",
            "TOOL_REGISTRY_GRANT",
            "PATH_WHITELIST",
            "DECLARATIVE_SECURITY_HOOK",
            "ARGUMENT_SCHEMA",
            "WRITE_BYTE_LIMIT",
            "CAS_VERSION_GUARD",
            "RISK_ASSESSMENT",
            "DYNAMIC_APPROVAL",
            "ATOMIC_WRITE_COMMIT",
            "POST_WRITE_VERIFY"),
        gates);
    var hook = check(runtime, "DECLARATIVE_SECURITY_HOOK");
    assertEquals("NOT_ENABLED", hook.status());
    assertEquals(false, hook.evidence().get("enabled"));
    var commit = check(runtime, "ATOMIC_WRITE_COMMIT");
    assertEquals("PASS", commit.status());
    assertEquals(true, commit.evidence().get("atomicReplace"));
    assertEquals("PASS", check(runtime, "POST_WRITE_VERIFY").status());
  }

  @Test
  void pathDenyShortCircuitsHookAndAllLaterGates() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    var actionRan = new AtomicBoolean();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            "{\"path\":\".env.secret\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {
              throw new IllegalArgumentException("文件不在授权范围内。");
            },
            () -> {},
            null,
            null,
            null,
            List.of(".env.secret"),
            () -> {
              actionRan.set(true);
              return "should-not-run";
            },
            ToolRiskLevel.HIGH,
            "");

    assertEquals("REJECTED", read(output).path("status").asText());
    assertFalse(actionRan.get());
    assertEquals("DENY", check(runtime, "PATH_WHITELIST").status());
    for (String gate : List.of("DECLARATIVE_SECURITY_HOOK", "ARGUMENT_SCHEMA", "WRITE_BYTE_LIMIT", "CAS_VERSION_GUARD", "RISK_ASSESSMENT", "DYNAMIC_APPROVAL", "ATOMIC_WRITE_COMMIT")) {
      var item = check(runtime, gate);
      assertEquals("SKIP", item.status(), gate);
      assertEquals("UPSTREAM_DENIED", item.evidence().get("skipReason"), gate);
    }
    assertEquals("NOT_EXECUTED", check(runtime, "POST_WRITE_VERIFY").status());
    assertFalse(read(output).toString().contains("should-not-run"));
  }

  @Test
  void writeByteLimitDeniesBeforeAction() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    var actionRan = new AtomicBoolean();
    String huge = "x".repeat(1_000_001);
    String args =
        json.createObjectNode()
            .put("path", "a.txt")
            .put("expectedSha256", "a".repeat(64))
            .put("content", huge)
            .toString();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            args,
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            null,
            null,
            null,
            List.of("a.txt"),
            () -> {
              actionRan.set(true);
              return "should-not-run";
            });

    assertEquals("REJECTED", read(output).path("status").asText());
    assertFalse(actionRan.get());
    assertEquals("DENY", check(runtime, "WRITE_BYTE_LIMIT").status());
    assertEquals(1_000_000, check(runtime, "WRITE_BYTE_LIMIT").evidence().get("maxBytes"));
    assertEquals(1_000_001, check(runtime, "WRITE_BYTE_LIMIT").evidence().get("actualBytes"));
  }

  @Test
  void nonFileWriteWithSuccessNeverClaimsAtomicCommit() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    String args = "{\"url\":\"https://example.test\",\"body\":\"x\"}";

    String output =
        gateway.execute(
            ToolKind.MCP,
            "mcp__demo__send",
            1,
            "fp",
            args,
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            null,
            null,
            null,
            List.of(),
            () -> "sent");

    assertEquals("SUCCEEDED", read(output).path("status").asText());
    assertEquals("NOT_APPLICABLE", check(runtime, "ATOMIC_WRITE_COMMIT").status());
    assertEquals("NOT_APPLICABLE", check(runtime, "POST_WRITE_VERIFY").status());
    assertEquals("NON_WORKSPACE_WRITE", check(runtime, "ATOMIC_WRITE_COMMIT").evidence().get("reason"));
  }

  @Test
  void noPathToolReportsSkipWithNoPathParam() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    gateway.execute(
        ToolKind.SIMULATED_INSPECTION,
        1,
        "fp",
        ToolEffect.READ_ONLY,
        "开始",
        value -> "摘要",
        () -> {},
        () -> "ok");
    var path = check(runtime, "PATH_WHITELIST");
    assertEquals("SKIP", path.status());
    assertEquals("NO_PATH_PARAM", path.evidence().get("skipReason"));
  }

  @Test
  void editedApprovalDeniedAtExecutionTimeNeverStartsAction() {
    var runtime =
        new ApprovalRuntime(
            new ToolApprovalDecision(
                ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                "{\"path\":\"../escape.js\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
                "用户改参"));
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    var editedExecuted = new AtomicBoolean();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            value -> ResourceVersion.encode(Map.of("demo/sort.js", "b".repeat(64))),
            editedArgs -> {
              throw new IllegalArgumentException("文件不在授权范围内。");
            },
            editedArgs -> {
              editedExecuted.set(true);
              return "edited";
            },
            List.of("demo/sort.js"),
            () -> "ok",
            ToolRiskLevel.HIGH,
            "",
            value -> Map.of());

    assertEquals("REJECTED", read(output).path("status").asText());
    var revalidation = check(runtime, "EDITED_ARGS_REVALIDATION");
    assertEquals("DENY", revalidation.status());
    assertEquals("pre_action", revalidation.evidence().get("stage"));
    assertEquals("NOT_EXECUTED", check(runtime, "ATOMIC_WRITE_COMMIT").status());
    assertEquals("NOT_EXECUTED", check(runtime, "POST_WRITE_VERIFY").status());
    assertFalse(editedExecuted.get(), "执行期复验拒绝后改参动作绝不能执行");
  }

  @Test
  void missingReceiptNeverFakesAtomicOrPostWriteSuccess() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    String args =
        json.createObjectNode()
            .put("path", "demo/sort.js")
            .put("expectedSha256", "a".repeat(64))
            .put("content", "x")
            .toString();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            args,
            ToolEffect.WRITE,
            "开始",
            value -> "摘要",
            () -> {},
            () -> {},
            value -> null,
            null,
            null,
            List.of("demo/sort.js"),
            () -> "ok",
            ToolRiskLevel.LOW,
            "",
            value -> null);

    assertEquals("SUCCEEDED", read(output).path("status").asText());
    assertEquals("NOT_RECORDED", check(runtime, "CAS_VERSION_GUARD").status());
    assertEquals("NOT_RECORDED", check(runtime, "ATOMIC_WRITE_COMMIT").status());
    assertEquals("NOT_RECORDED", check(runtime, "POST_WRITE_VERIFY").status());
    assertEquals("MISSING_ATOMIC_RECEIPT", check(runtime, "ATOMIC_WRITE_COMMIT").evidence().get("reason"));
    assertNull(check(runtime, "CAS_VERSION_GUARD").evidence().get("actualVersion"));
  }

  @Test
  void editedTargetPathIsUsedWhenReceiptOmitsTarget() {
    var edited = "{\"path\":\"demo/edited.js\",\"expectedSha256\":\"a\",\"content\":\"y\"}";
    var runtime =
        new ApprovalRuntime(
            new ToolApprovalDecision(
                ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, edited, "换目标路径"));
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        editedArgs -> {},
        editedArgs -> "ok",
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.HIGH,
        "",
        value ->
            Map.of(
                "beforeSha256", "a".repeat(64),
                "afterSha256", "b".repeat(64),
                "atomicReplace", true,
                "postWriteSampled", true,
                "matchesWrittenContent", true,
                "expectedWrittenSha256", "b".repeat(64)));

    var commit = check(runtime, "ATOMIC_WRITE_COMMIT");
    assertEquals("PASS", commit.status());
    assertEquals("demo/edited.js", commit.evidence().get("targetPath"));
    assertEquals("PASS", check(runtime, "CAS_VERSION_GUARD").status());
    assertEquals("a".repeat(64), check(runtime, "CAS_VERSION_GUARD").evidence().get("actualVersion"));
  }

  @Test
  void versionConflictPublishesSingleDenyWithRealDiskActualVersion() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    String actual = "c".repeat(64);

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        null,
        null,
        List.of("demo/sort.js"),
        () -> {
          throw new dev.workbench.domain.WorkspaceVersionConflict("文件已变化", actual);
        },
        ToolRiskLevel.LOW,
        "",
        value -> null);

    var cas = runtime.trace.gatewayChecks().stream()
        .filter(item -> "CAS_VERSION_GUARD".equals(item.gate()))
        .toList();
    assertEquals(1, cas.size(), "CAS 只能发布唯一真实结论：" + cas);
    assertEquals("DENY", cas.get(0).status());
    assertEquals(actual, cas.get(0).evidence().get("actualVersion"));
    assertEquals("NOT_EXECUTED", check(runtime, "ATOMIC_WRITE_COMMIT").status());
  }

  @Test
  void editedExpectedShaBecomesFinalExpectedVersionOnCasPass() {
    String edited =
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\""
            + "d".repeat(64)
            + "\",\"content\":\"y\"}";
    var runtime =
        new ApprovalRuntime(
            new ToolApprovalDecision(
                ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, edited, "改期望版本"));
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        editedArgs -> {},
        editedArgs -> "ok",
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.HIGH,
        "",
        value ->
            Map.of(
                "beforeSha256", "a".repeat(64),
                "afterSha256", "b".repeat(64),
                "atomicReplace", true,
                "postWriteSampled", true,
                "matchesWrittenContent", true,
                "expectedWrittenSha256", "b".repeat(64)));

    var cas = check(runtime, "CAS_VERSION_GUARD");
    assertEquals("PASS", cas.status());
    assertEquals(
        "d".repeat(64),
        cas.evidence().get("expectedVersion"),
        "改参后的最终期望摘要必须进入 05 证据，绝不残留原参旧值");
  }

  @Test
  void editedExpectedShaBecomesFinalExpectedVersionOnCasConflict() {
    String edited =
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\""
            + "d".repeat(64)
            + "\",\"content\":\"y\"}";
    var runtime =
        new ApprovalRuntime(
            new ToolApprovalDecision(
                ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, edited, "改期望版本"));
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        editedArgs -> {},
        editedArgs -> {
          throw new dev.workbench.domain.WorkspaceVersionConflict("文件已变化", "c".repeat(64));
        },
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.HIGH,
        "",
        value -> null);

    var cas = check(runtime, "CAS_VERSION_GUARD");
    assertEquals("DENY", cas.status());
    assertEquals("d".repeat(64), cas.evidence().get("expectedVersion"));
    assertEquals("c".repeat(64), cas.evidence().get("actualVersion"));
    var revalidations =
        ((RecordingRuntime) runtime)
            .trace.gatewayChecks().stream()
            .filter(item -> "EDITED_ARGS_REVALIDATION".equals(item.gate()))
            .toList();
    var executionDeny =
        revalidations.stream()
            .filter(item -> "DENY".equals(item.status()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("缺少执行期改参复验 DENY：" + revalidations));
    assertEquals("execution", executionDeny.evidence().get("stage"));
  }

  @Test
  void postWriteReadMismatchDeniesInsteadOfFakingPass() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        null,
        null,
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.LOW,
        "",
        value ->
            Map.of(
                "beforeSha256", "a".repeat(64),
                "afterSha256", "b".repeat(64),
                "atomicReplace", true,
                "postWriteSampled", true,
                "matchesWrittenContent", false,
                "expectedWrittenSha256", "e".repeat(64)));

    var postWrite = check(runtime, "POST_WRITE_VERIFY");
    assertEquals("DENY", postWrite.status(), "写后同次读盘与写入内容不一致时绝不伪造 PASS");
    assertEquals("b".repeat(64), postWrite.evidence().get("afterSha256"));
    assertEquals("e".repeat(64), postWrite.evidence().get("expectedWrittenSha256"));
    assertEquals(true, postWrite.evidence().get("postWriteSampled"));
    assertEquals(false, postWrite.evidence().get("matchesWrittenContent"));
  }

  @Test
  void missingPostWriteSampleStaysNotRecordedEvenWithAtomicReceipt() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        null,
        null,
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.LOW,
        "",
        value ->
            Map.of(
                "beforeSha256", "a".repeat(64),
                "afterSha256", "b".repeat(64),
                "atomicReplace", true,
                "postWriteSampled", false,
                "matchesWrittenContent", true,
                "expectedWrittenSha256", "b".repeat(64)));

    assertEquals("NOT_RECORDED", check(runtime, "POST_WRITE_VERIFY").status());
    assertEquals(
        "MISSING_POST_WRITE_SAMPLE", check(runtime, "POST_WRITE_VERIFY").evidence().get("reason"));
  }

  @Test
  void atomicCommitPassesWhileFailedPostWriteReadStaysNotRecorded() {
    var runtime = new RecordingRuntime();
    var gateway = new ToolGateway(json, runtime, new AtomicReference<>());
    var receipt = new java.util.LinkedHashMap<String, Object>();
    receipt.put("targetPath", "demo/sort.js");
    receipt.put("beforeSha256", "a".repeat(64));
    receipt.put("afterSha256", null);
    receipt.put("atomicReplace", true);
    receipt.put("postWriteSampled", false);
    receipt.put("matchesWrittenContent", false);
    receipt.put("expectedWrittenSha256", "e".repeat(64));
    receipt.put("postWriteSampleError", "写后重读注入失败");

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"demo/sort.js\",\"expectedSha256\":\"" + "a".repeat(64) + "\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "开始",
        value -> "摘要",
        () -> {},
        () -> {},
        value -> null,
        null,
        null,
        List.of("demo/sort.js"),
        () -> "ok",
        ToolRiskLevel.LOW,
        "",
        value -> receipt);

    var commit = check(runtime, "ATOMIC_WRITE_COMMIT");
    assertEquals("PASS", commit.status(), "原子替换已真实发生，07 必须记录 PASS");
    assertEquals(true, commit.evidence().get("atomicReplace"));
    assertNull(commit.evidence().get("afterResourceVersion"));
    assertEquals("写后重读注入失败", commit.evidence().get("sampleError"));

    var postWrite = check(runtime, "POST_WRITE_VERIFY");
    assertEquals("NOT_RECORDED", postWrite.status());
    assertNull(postWrite.evidence().get("afterSha256"));
    assertEquals(false, postWrite.evidence().get("postWriteSampled"));
    assertEquals("写后重读注入失败", postWrite.evidence().get("sampleError"));
  }

  private com.fasterxml.jackson.databind.JsonNode read(String output) {
    try {
      return json.readTree(output);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private static GlassboxModels.GatewayCheck check(RecordingRuntime runtime, String gate) {
    return runtime.trace.gatewayChecks().stream()
        .filter(item -> gate.equals(item.gate()))
        .findFirst()
        .orElseThrow(() -> new AssertionError("缺少门 " + gate + "：" + runtime.trace.gatewayChecks()));
  }

  private static class ApprovalRuntime extends RecordingRuntime {
    private final ToolApprovalDecision decision;

    private ApprovalRuntime(ToolApprovalDecision decision) {
      this.decision = decision;
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName, int version, String argsJson, ToolRiskAssessment risk) {
      return decision;
    }
  }

  private static class RecordingRuntime implements AgentRuntime {
    private GlassboxModels.ToolCallTrace trace;

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(ModelKind modelName) { return dev.workbench.framework.trace.ModelHandle.UNBOUND; }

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
    public void toolTrace(UUID callId, GlassboxModels.ToolCallTrace trace) {
      this.trace = trace;
    }
  }
}
