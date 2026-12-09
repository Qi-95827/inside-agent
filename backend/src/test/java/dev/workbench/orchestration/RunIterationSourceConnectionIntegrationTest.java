package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.plan.CandidateRunPlan;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.PlanningRunReader;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.persistence.repository.RunRepository;
import dev.workbench.persistence.repository.TaskRepository;
import dev.workbench.planning.CandidatePlanCopyService;
import dev.workbench.planning.CandidateRunDispatcher;
import dev.workbench.planning.CandidateRunPersister;
import dev.workbench.domain.RunLimits;
import dev.workbench.planning.PlanService;
import dev.workbench.store.RunCreationStore;
import dev.workbench.store.RunEvidenceRecordService;
import dev.workbench.store.RunIterationRecordService;
import dev.workbench.store.TaskRecordService;
import dev.workbench.task.CostService;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import dev.workbench.workspace.WorkspaceService;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * M4A：迭代必须沿用源运行实际生效的 BYOK 连接。
 *
 * <p>真实 Spring/H2 + 真实 {@link RunIterationService}/工作区授权/迭代记录：省略覆写时沿用源连接（含第 2 轮覆盖），
 * 源连接被删除时拒绝且 0 落库，显式覆写仍按新连接记录。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:iteration_source_connection;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-iteration-source",
      "workbench.retention.enabled=false"
    })
class RunIterationSourceConnectionIntegrationTest {
  @Autowired TaskRecordService tasks;
  @Autowired RunRepository runRows;
  @Autowired TaskRepository taskRows;
  @Autowired PlanService plans;
  @Autowired CandidatePlanCopyService planCopies;
  @Autowired WorkspaceAuthorizationService authorization;
  @Autowired RunCreationStore runCreation;
  @Autowired ModelConnectionService connections;
  @Autowired RunEvidenceRecordService evidence;
  @Autowired RunIterationRecordService iterationRecords;
  @Autowired CostService costs;
  @Autowired TransactionTemplate tx;
  @Autowired WorkflowScheduler workflows;
  @Autowired ModelPolicyService modelPolicies;
  @Autowired WorkspaceService workspaces;
  @Autowired CandidateRunPersister persister;
  @Autowired PlanningRunReader records;
  @Autowired JdbcTemplate db;

  @Test
  void omittedOverrideReusesSourceByokConnection() {
    var connection = createConnection("M4 源连接");
    String source = seed(Mode.USER, connection.id(), "sort.js");
    var iterated = service().iterate(source, new RunIterationService.Request("补充说明", null, null, null));
    assertEquals("user", note(iterated.runId()).get("MODEL_MODE"));
    assertEquals(connection.id(), note(iterated.runId()).get("MODEL_CONNECTION_ID"));
  }

  @Test
  void omittedOverrideReusesTheRoundTwoConnectionFromIterationNote() {
    var connection = createConnection("M4 第 2 轮连接");
    String source = seed(Mode.MOCK, null, "sort.js");
    iterationRecords.record(
        source,
        taskIdOf(source),
        "round-1-run",
        2,
        null,
        "user",
        connection.id(),
        "第 2 轮改用自备模型",
        "上一轮交付",
        "2026-01-01T00:00:00Z");
    var iterated = service().iterate(source, new RunIterationService.Request("继续补充", null, null, null));
    assertEquals("user", note(iterated.runId()).get("MODEL_MODE"));
    assertEquals(connection.id(), note(iterated.runId()).get("MODEL_CONNECTION_ID"));
  }

  @Test
  void deletedSourceConnectionIsRejectedWithoutPersistingAnything() {
    var connection = createConnection("M4 已删除连接");
    String source = seed(Mode.USER, connection.id(), "sort.js");
    connections.delete(connection.id());
    long runsBefore = count("runs");
    long notesBefore = count("run_iterations");
    var rejected =
        assertThrows(
            RuntimeException.class,
            () -> service().iterate(source, new RunIterationService.Request("补充说明", null, null, null)));
    assertFalse(String.valueOf(rejected.getMessage()).isBlank());
    assertEquals(runsBefore, count("runs"), "源连接不可用时不得落库新运行");
    assertEquals(notesBefore, count("run_iterations"), "源连接不可用时不得写入迭代记录");
  }

  @Test
  void explicitOverrideStillUsesTheRequestedConnection() {
    var sourceConnection = createConnection("M4 源连接 2");
    var override = createConnection("M4 覆写连接");
    String source = seed(Mode.USER, sourceConnection.id(), "sort.js");
    var iterated =
        service()
            .iterate(
                source,
                new RunIterationService.Request("换连接", "user", override.id(), null));
    assertEquals("user", note(iterated.runId()).get("MODEL_MODE"));
    assertEquals(override.id(), note(iterated.runId()).get("MODEL_CONNECTION_ID"));
  }

  // ------------------------------------------------------------------ helpers

  private RunIterationService service() {
    CandidateRunDispatcher dispatcher =
        new CandidateRunDispatcher() {
          @Override
          public void dispatchConfirmed(String runId) {}
        };
    return new RunIterationService(
        tasks,
        runRows,
        taskRows,
        plans,
        planCopies,
        authorization,
        runCreation,
        dispatcher,
        connections,
        evidence,
        iterationRecords,
        costs,
        tx,
        workflows,
        modelPolicies);
  }

  private enum Mode {
    MOCK,
    USER
  }

  private String seed(Mode mode, String connectionId, String file) {
    String workspaceId = workspaces.createIdeaWorkspace(List.of(file)).id();
    var prepared = authorization.prepare(workspaceId, List.of(file), List.of(), List.of());
    UUID taskId = UUID.randomUUID();
    UUID runId = UUID.randomUUID();
    var task =
        new TaskDefinition(
            taskId,
            "M4A 迭代源运行",
            Scenario.NORMAL,
            mode == Mode.USER ? ModelMode.USER : ModelMode.MOCK,
            workspaceId,
            file,
            true,
            null,
            false,
            List.of(),
            List.of("排序可核对"),
            TaskEntryKind.CODE,
            List.of(file),
            Map.of(),
            Map.of(),
            mode == Mode.USER ? connectionId : null,
            "zh-CN");
    var impl =
        new CandidateRunPlan.Node(
            "impl",
            "修改授权文件",
            "implementation",
            new AgentDefinitionRef("workspace-edit", 1),
            List.of(),
            List.of(file),
            List.of(file),
            List.of(new PlanNodeSpec.Output(PlanNodeSpec.Kind.FILE, file, true)),
            List.of("修改正确"),
            null);
    var review =
        new CandidateRunPlan.Node(
            "review",
            "独立审查改动",
            "review",
            new AgentDefinitionRef("workspace-change-review", 1),
            List.of("impl"),
            List.of(),
            List.of(),
            List.of(new PlanNodeSpec.Output(PlanNodeSpec.Kind.TEXT, null, true)),
            List.of("审查通过"),
            null);
    persister.persistFromCandidate(
        task,
        runId,
        new RunLimits(12, 12, 6, null, 3, 240, 10, 10),
        "源运行创建",
        new CandidateRunPlan(1, "a".repeat(64), List.of(impl, review), List.of()),
        prepared,
        null);
    db.update("update runs set status = 'COMPLETED' where id = ?", runId.toString());
    return runId.toString();
  }

  private String taskIdOf(String runId) {
    return runRows.findRunById(runId).orElseThrow().taskId();
  }

  private Map<String, Object> note(String runId) {
    return db.queryForMap(
        "select model_mode, model_connection_id from run_iterations where run_id = ?", runId);
  }

  private ModelConnectionService.ConnectionView createConnection(String name) {
    return connections.create(
        new ModelConnectionService.SaveRequest(
            name,
            "CUSTOM_OPENAI",
            "https://api.example.invalid/v1",
            "example-model",
            "sk-test-1234",
            true,
            false,
            1.0,
            2.0,
            "CNY"));
  }

  private long count(String table) {
    Long value = db.queryForObject("select count(*) from " + table, Long.class);
    return value == null ? 0 : value;
  }
}
