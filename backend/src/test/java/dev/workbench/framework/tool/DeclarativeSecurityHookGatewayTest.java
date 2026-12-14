package dev.workbench.framework.tool;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

/** M4 H1: disabled keeps NOT_ENABLED; enabled short-circuits and can force approval. */
class DeclarativeSecurityHookGatewayTest {

  private static class Runtime implements AgentRuntime {
    private final AtomicInteger approvals = new AtomicInteger();
    private GlassboxModels.ToolCallTrace trace;
    private ToolApprovalDecision decision = ToolApprovalDecision.approve();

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
    public void toolTrace(UUID callId, GlassboxModels.ToolCallTrace value) {
      this.trace = value;
    }

    @Override
    public ToolApprovalDecision approvalDecision(
        String toolName, int version, String argsJson, ToolRiskAssessment risk) {
      approvals.incrementAndGet();
      return decision;
    }
  }

  private static SecurityHookPort disabledHooks() {
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(false);
    return hooks;
  }

  private static ObjectMapper json() {
    return new ObjectMapper().findAndRegisterModules();
  }

  @Test
  void disabledHookKeepsNotEnabledAndDoesNotCallSnapshot() {
    var runtime = new Runtime();
    var snapshot = mock(WorkspaceSnapshotPort.class);
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            disabledHooks(),
            snapshot,
            "ws");
    var executed = new AtomicBoolean();

    gateway.execute(
        ToolKind.SIMULATED_INSPECTION,
        "simulated_inspection",
        1,
        "fp",
        "{}",
        ToolEffect.READ_ONLY,
        "start",
        value -> "ok",
        null,
        () -> {},
        null,
        null,
        null,
        List.of(),
        () -> {
          executed.set(true);
          return "ok";
        });

    assertTrue(executed.get());
    verifyNoInteractions(snapshot);
    assertEquals("NOT_ENABLED", check(runtime.trace, "DECLARATIVE_SECURITY_HOOK").status());
  }

  @Test
  void hardDenyShortCircuitsBeforeActionAndKeepsWorkspaceSnapshotsEqual() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("a".repeat(64));
    var order = new java.util.ArrayList<String>();
    when(hooks.evaluate(any()))
        .thenAnswer(
            invocation -> {
              order.add("evaluate");
              return SecurityHookDecision.hardDeny(
                  "block-sensitive-env",
                  "a".repeat(64),
                  "sensitive path",
                  "path",
                  "block",
                  Map.of());
            });
    var snapshot = mock(WorkspaceSnapshotPort.class);
    var snapshotCount = new AtomicInteger();
    when(snapshot.snapshot("ws"))
        .thenAnswer(
            invocation -> {
              order.add("snapshot-" + snapshotCount.incrementAndGet());
              return "same-sha";
            });
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            snapshot,
            "ws");
    var executed = new AtomicBoolean();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            "{\"path\":\".env.secret\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
            ToolEffect.WRITE,
            "start",
            value -> "ok",
            () -> {},
            () -> {},
            null,
            null,
            null,
            List.of(".env.secret"),
            () -> {
              executed.set(true);
              return "ok";
            });

    assertFalse(executed.get(), "H1 deny must happen before action");
    assertTrue(output.contains("SECURITY_HOOK_DENIED"), output);
    verify(snapshot, times(2)).snapshot("ws");
    assertEquals(List.of("snapshot-1", "evaluate", "snapshot-2"), order);
    var h1 = check(runtime.trace, "DECLARATIVE_SECURITY_HOOK");
    assertEquals("DENY", h1.status());
    assertEquals("block-sensitive-env", h1.evidence().get("ruleId"));
    assertEquals("pre_tool_call", h1.evidence().get("shortCircuitStage"));
    assertEquals("same-sha", h1.evidence().get("beforeWorkspaceSha256"));
    assertEquals("same-sha", h1.evidence().get("afterWorkspaceSha256"));
    assertEquals(Boolean.TRUE, h1.evidence().get("workspaceUnchanged"));
    for (String gate :
        List.of(
            "ARGUMENT_SCHEMA",
            "WRITE_BYTE_LIMIT",
            "CAS_VERSION_GUARD",
            "RISK_ASSESSMENT",
            "DYNAMIC_APPROVAL",
            "ATOMIC_WRITE_COMMIT")) {
      assertEquals("SKIP", check(runtime.trace, gate).status(), gate);
    }
    assertEquals("NOT_EXECUTED", check(runtime.trace, "POST_WRITE_VERIFY").status());
  }

  @Test
  void requireApprovalForcesGateEvenWhenRiskPolicyWouldNot() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            SecurityHookDecision.requireApproval(
                "approve-sensitive-write", "b".repeat(64), "requires approval", "approval"));
    runtime.decision =
        new ToolApprovalDecision(
            ToolApprovalAction.APPROVE, null, "approved", "approval-1", "b".repeat(64));
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            null,
            null);
    var executed = new AtomicBoolean();

    gateway.execute(
        ToolKind.SIMULATED_INSPECTION,
        "simulated_inspection",
        1,
        "fp",
        "{}",
        ToolEffect.READ_ONLY,
        "start",
        value -> "ok",
        null,
        () -> {},
        null,
        null,
        null,
        List.of(),
        () -> {
          executed.set(true);
          return "ok";
        });

    assertEquals(1, runtime.approvals.get());
    assertTrue(executed.get());
    assertEquals("REQUIRE_APPROVAL", check(runtime.trace, "DECLARATIVE_SECURITY_HOOK").status());
  }

  @Test
  void editedApprovalWithNullRuleDigestIsDeniedBeforeAction() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            SecurityHookDecision.requireApproval(
                "approve-sensitive-write", "b".repeat(64), "requires approval", "approval"));
    String edited = "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"x\"}";
    runtime.decision =
        new ToolApprovalDecision(
            ToolApprovalAction.APPROVE_WITH_EDITED_ARGS, edited, "edited", "approval-1");
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            null,
            null);
    var executed = new AtomicBoolean();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"old\"}",
            ToolEffect.WRITE,
            "start",
            value -> "ok",
            () -> {},
            () -> {},
            null,
            args -> {},
            args -> {
              executed.set(true);
              return "ok";
            },
            List.of("src/a.ts"),
            () -> "unreachable");

    assertFalse(executed.get(), "stale/missing hook digest must block edited action");
    assertTrue(output.contains("SECURITY_HOOK_DENIED"), output);
    var revalidation = check(runtime.trace, "EDITED_ARGS_REVALIDATION");
    assertEquals("DENY", revalidation.status());
    assertEquals(Boolean.FALSE, revalidation.evidence().get("hookDigestMatched"));
    assertEquals("NOT_EXECUTED", check(runtime.trace, "ATOMIC_WRITE_COMMIT").status());
    assertEquals("NOT_EXECUTED", check(runtime.trace, "POST_WRITE_VERIFY").status());
  }

  @Test
  void unavailableSnapshotRecordsNullMatchInsteadOfFakingConsistency() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("a".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            SecurityHookDecision.hardDeny(
                "block-sensitive-env", "a".repeat(64), "sensitive path", "path", "block", Map.of()));
    var snapshot = mock(WorkspaceSnapshotPort.class);
    when(snapshot.snapshot("ws")).thenReturn(null);
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            snapshot,
            "ws");

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\".env.secret\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "start",
        value -> "ok",
        () -> {},
        () -> {},
        null,
        null,
        null,
        List.of(".env.secret"),
        () -> "unreachable");

    var h1 = check(runtime.trace, "DECLARATIVE_SECURITY_HOOK");
    assertEquals("DENY", h1.status());
    assertNull(h1.evidence().get("beforeWorkspaceSha256"), "missing snapshot must stay null");
    assertNull(h1.evidence().get("afterWorkspaceSha256"), "missing snapshot must stay null");
    assertNull(
        h1.evidence().get("snapshotSha256Match"),
        "unavailable snapshot must never be reported as matching");
    assertNull(h1.evidence().get("workspaceUnchanged"));
  }

  @Test
  void editedDigestMismatchDeniesBeforeEditedAction() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("b".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            SecurityHookDecision.requireApproval(
                "approve-sensitive-write", "b".repeat(64), "requires approval", "approval"));
    String edited = "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"x\"}";
    runtime.decision =
        new ToolApprovalDecision(
            ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
            edited,
            "edited",
            "approval-1",
            "c".repeat(64));
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            null,
            null);
    var editedExecuted = new AtomicBoolean();

    String output =
        gateway.execute(
            ToolKind.WORKSPACE_WRITE,
            "write_authorized_file",
            1,
            "fp",
            "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"old\"}",
            ToolEffect.WRITE,
            "start",
            value -> "ok",
            () -> {},
            () -> {},
            null,
            args -> {},
            args -> {
              editedExecuted.set(true);
              return "ok";
            },
            List.of("src/a.ts"),
            () -> "unreachable");

    assertFalse(editedExecuted.get(), "hot-reloaded rule digest must block the edited action");
    assertTrue(output.contains("SECURITY_HOOK_DENIED"), output);
    var revalidation = check(runtime.trace, "EDITED_ARGS_REVALIDATION");
    assertEquals("DENY", revalidation.status());
    assertEquals(Boolean.FALSE, revalidation.evidence().get("hookDigestMatched"));
    assertEquals("c".repeat(64), revalidation.evidence().get("approvedHookRuleSetSha256"));
    assertEquals("NOT_EXECUTED", check(runtime.trace, "ATOMIC_WRITE_COMMIT").status());
    assertEquals("NOT_EXECUTED", check(runtime.trace, "POST_WRITE_VERIFY").status());
  }

  @Test
  void requireApprovalForcesDynamicApprovalEvenWhenRiskIsLow() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("d".repeat(64));
    when(hooks.evaluate(any()))
        .thenReturn(
            SecurityHookDecision.requireApproval(
                "approve-any-write", "d".repeat(64), "needs human", "approval"));
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            null,
            null);

    gateway.execute(
        ToolKind.WORKSPACE_WRITE,
        "write_authorized_file",
        1,
        "fp",
        "{\"path\":\"src/a.ts\",\"expectedSha256\":\"a\",\"content\":\"x\"}",
        ToolEffect.WRITE,
        "start",
        value -> "ok",
        () -> {},
        () -> {},
        null,
        null,
        null,
        List.of("src/a.ts"),
        () -> "ok");

    assertEquals(1, runtime.approvals.get(), "H1 REQUIRE_APPROVAL must open Gate 5.5");
    var risk = check(runtime.trace, "RISK_ASSESSMENT");
    assertEquals("MEDIUM", risk.status(), "authorized in-scope write is only medium risk");
    assertEquals(Boolean.FALSE, risk.evidence().get("requiresApproval"));
    var dynamicApproval = check(runtime.trace, "DYNAMIC_APPROVAL");
    assertEquals("PASS", dynamicApproval.status());
    assertEquals(Boolean.TRUE, dynamicApproval.evidence().get("required"));
  }

  @Test
  void allowDecisionKeepsLaterGatesAndNeverClaimsSnapshotConsistency() {
    var runtime = new Runtime();
    var hooks = mock(SecurityHookPort.class);
    when(hooks.enabled()).thenReturn(true);
    when(hooks.ruleSetSha256()).thenReturn("e".repeat(64));
    when(hooks.evaluate(any())).thenReturn(SecurityHookDecision.allow("e".repeat(64)));
    var snapshot = mock(WorkspaceSnapshotPort.class);
    var gateway =
        new ToolGateway(
            json(),
            runtime,
            new AtomicReference<RuntimeException>(),
            new ConservativeToolRiskPolicy(),
            hooks,
            snapshot,
            "ws");
    var executed = new AtomicBoolean();

    gateway.execute(
        ToolKind.SIMULATED_INSPECTION,
        "simulated_inspection",
        1,
        "fp",
        "{}",
        ToolEffect.READ_ONLY,
        "start",
        value -> "ok",
        null,
        () -> {},
        null,
        null,
        null,
        List.of(),
        () -> {
          executed.set(true);
          return "ok";
        });

    assertTrue(executed.get(), "ALLOW must not short-circuit the action");
    var h1 = check(runtime.trace, "DECLARATIVE_SECURITY_HOOK");
    assertEquals("PASS", h1.status());
    assertEquals("pre_tool_call", h1.evidence().get("stage"));
    assertEquals(Boolean.FALSE, h1.evidence().get("matched"));
    assertEquals("e".repeat(64), h1.evidence().get("ruleSetSha256"));
    assertEquals("PASS", check(runtime.trace, "ARGUMENT_SCHEMA").status());
    // B3: enabled H1 samples before the rule evaluation even on PASS; no after sample unless deny.
    verify(snapshot, times(1)).snapshot("ws");
    assertNull(h1.evidence().get("snapshotSha256Match"));
    assertNull(h1.evidence().get("beforeWorkspaceSha256"));
  }

  private static GlassboxModels.GatewayCheck check(
      GlassboxModels.ToolCallTrace trace, String gate) {
    assertNotNull(trace, "tool trace must be recorded");
    return trace.gatewayChecks().stream()
        .filter(item -> gate.equals(item.gate()))
        .findFirst()
        .orElseThrow(() -> new AssertionError("missing gate: " + gate));
  }
}
