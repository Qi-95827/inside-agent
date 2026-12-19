package dev.workbench.bug;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.Handoff;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import dev.workbench.orchestration.CreateTaskRequest;
import dev.workbench.orchestration.RunService;
import dev.workbench.planning.PlanService;
import dev.workbench.store.RunRecordService;
import dev.workbench.workspace.WorkspaceService;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;

/**
 * 旧构造请求只有 bugId、没有 entryKind：必须进入只读 bug-analysis，而不是要求写授权的 bug-fix。
 *
 * <p>本测试只覆盖已明确保留的旧只读分析契约；写入流程由 BugDynamicWorkflowIntegrationTest 的显式 BUG 入口覆盖。
 */
@EnabledIfEnvironmentVariable(named = "RUN_DOCKER_TESTS", matches = "true")
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:legacy_readonly_bug_analysis;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-test-workspaces"
    })
class LegacyBugReadOnlyCompatibilityIntegrationTest {
  @Autowired WorkspaceService workspaces;
  @Autowired RunService runs;
  @Autowired RunRecordService repository;
  @Autowired BugService bugs;
  @Autowired PlanService plans;
  @Autowired org.springframework.jdbc.core.JdbcTemplate db;
  @Autowired io.agentscope.core.state.AgentStateStore agentStates;
  @TempDir Path temp;

  @Test
  void legacyReadOnlyBugTaskReproducesAnalysesAndStaysUnresolvedWithoutWriting() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo"));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "test@example.invalid");
    git(repo, "config", "user.name", "Test");
    String original = "def add(a,b):\n    return a-b\n";
    Files.writeString(repo.resolve("calculator.py"), original);
    Files.createDirectory(repo.resolve("tests"));
    Files.writeString(
        repo.resolve("tests/test_calc.py"),
        "import unittest\n"
            + "from calculator import add\n"
            + "class TestCalc(unittest.TestCase):\n"
            + "    def test_add(self):\n"
            + "        self.assertEqual(add(2,1),3)\n");
    git(repo, "add", ".");
    git(repo, "commit", "-m", "fixture");
    var workspace = workspaces.create(repo.toString(), "main");
    String otherCheckId = UUID.randomUUID().toString();
    db.update(
        "INSERT INTO"
            + " bug_checks(id,bug_id,workspace_id,kind,status,output,duration_ms,created_at,workspace_fingerprint,run_id)"
            + " VALUES(?,?,?,?,?,?,?,?,?,?)",
        otherCheckId,
        "MOCK-PY-001",
        workspace.id(),
        "REPRODUCE",
        "FAILURES_OBSERVED",
        "OTHER_RUN_UNTRUSTED_MARKER",
        1,
        "9999-01-01T00:00:00Z",
        "a".repeat(64),
        null);

    // 故意沿用旧的十参写法：没有 entryKind，只有 bugId 与 writeEnabled=false。
    String id =
        runs.create(
            new CreateTaskRequest(
                "分析 Bug",
                "normal",
                4,
                2,
                30,
                "mock",
                workspace.id(),
                "calculator.py",
                false,
                "MOCK-PY-001"));
    java.util.Map<String, Object> run = null;
    for (int i = 0; i < 300; i++) {
      run = repository.run(id);
      if (!Set.of("PENDING", "RUNNING", "PAUSED").contains(run.get("STATUS"))) break;
      Thread.sleep(100);
    }

    assertNotNull(run);
    assertEquals("BLOCKED", run.get("STATUS"), String.valueOf(run.get("REASON")));
    assertEquals("VALIDATION_MISSING", run.get("STOP_CAUSE"));
    assertEquals("EXECUTION_BLOCKED", run.get("BLOCK_CATEGORY"));
    assertTrue(run.get("REASON").toString().contains("未执行"));
    var plan = plans.workflowPlan(id);
    assertEquals("bug-analysis", plan.templateId());
    assertEquals(WorkflowTemplate.Scope.WORKSPACE_READ_ONLY, plan.scope());

    assertEquals(
        Set.of("ANALYST", "REVIEWER"),
        repository.agents(id).stream()
            .map(agent -> agent.get("ROLE_CODE").toString())
            .collect(Collectors.toSet()));
    assertFalse(repository.tools(id).isEmpty(), "分析者必须实际读取获授权材料");
    assertEquals("读取授权文件", repository.tools(id).getFirst().get("TOOL_NAME"));
    assertTrue(
        repository.tools(id).stream()
            .noneMatch(
                tool ->
                    dev.workbench.domain.ToolKind.WORKSPACE_WRITE
                        .recordName()
                        .equals(tool.get("TOOL_NAME"))),
        "只读兼容流程不得出现任何写入调用");
    assertEquals(original, Files.readString(repo.resolve("calculator.py")));

    var types =
        repository.events(id).stream()
            .map(event -> event.get("EVENT_TYPE").toString())
            .collect(Collectors.toSet());
    assertTrue(types.contains("TEST_FINISHED"));
    assertTrue(
        repository.events(id).stream()
            .anyMatch(
                event ->
                    "CHECKPOINT_SKIPPED".equals(event.get("EVENT_TYPE"))
                        && event.get("MESSAGE").toString().contains("Bug 任务")));

    var evidence = bugs.checksForRun(id);
    assertEquals(1, evidence.size());
    assertEquals(id, evidence.getFirst().get("RUN_ID"));
    assertEquals("REPRODUCE", evidence.getFirst().get("KIND"));
    assertEquals("FAILURES_OBSERVED", evidence.getFirst().get("STATUS"));
    assertNotNull(evidence.getFirst().get("WORKSPACE_FINGERPRINT"));

    String analystId =
        repository.agents(id).stream()
            .filter(agent -> "ANALYST".equals(agent.get("ROLE_CODE")))
            .findFirst()
            .orElseThrow()
            .get("ID")
            .toString();
    var state =
        agentStates
            .get(null, analystId, "agent_state", io.agentscope.core.state.AgentState.class)
            .orElseThrow();
    String modelContext =
        state.getContext().stream()
            .map(io.agentscope.core.message.Msg::getTextContent)
            .filter(java.util.Objects::nonNull)
            .collect(Collectors.joining("\n"));
    assertTrue(modelContext.contains(evidence.getFirst().get("ID").toString()));
    assertFalse(modelContext.contains("OTHER_RUN_UNTRUSTED_MARKER"));

    var transfers =
        repository.handoffs(id).stream()
            .filter(row -> "AGENT_TRANSFER".equals(row.get("DIRECTION")))
            .map(row -> (Handoff) row.get("PAYLOAD"))
            .toList();
    assertEquals(1, transfers.size());
    var transfer = transfers.getFirst();
    UUID checkId = UUID.fromString(evidence.getFirst().get("ID").toString());
    assertEquals("ANALYSIS_AGENT", transfer.sender().name());
    assertEquals("REVIEW_AGENT", transfer.receiver().name());
    assertEquals(2, transfer.schemaVersion());
    assertEquals(java.util.List.of(checkId), transfer.testCheckIds());
    assertThrows(
        IllegalArgumentException.class,
        () ->
            repository.handoff(
                dev.workbench.domain.HandoffDirection.AGENT_TRANSFER,
                transfer.withTestChecks(java.util.List.of(UUID.fromString(otherCheckId)))));
    assertThrows(
        IllegalArgumentException.class,
        () ->
            repository.handoff(
                dev.workbench.domain.HandoffDirection.AGENT_TRANSFER,
                transfer.withTestChecks(java.util.List.of(checkId, checkId))));
  }

  private void git(Path dir, String... args) throws Exception {
    var command = new java.util.ArrayList<String>();
    command.add("git");
    command.add("-C");
    command.add(dir.toString());
    command.addAll(java.util.List.of(args));
    Process p = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, p.waitFor(), output);
  }
}
