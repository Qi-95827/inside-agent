package dev.workbench.planning;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.workflow.check.AuthorizedReadEvidenceCheck;
import dev.workbench.framework.workflow.plan.PlanNodeSpec;
import dev.workbench.framework.workflow.plan.WorkflowTemplate;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * 标准代码模板的节点规格落库。
 *
 * <p>标准模板（{@code workspace-change}）与带系统检查的只读模板都必须为每个 Agent 节点冻结一条规格： 模板版本、授权摘要与本次已授权文件集合决定来源摘要；读写集合只能等于任务已授权文件， 既不能扩大授权，也不能为系统检查节点伪造规格。图摘要同时绑定规格，执行前的守卫会重算校验。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:standard_template_specs;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-standard-template-specs"
    })
class StandardTemplateNodeSpecPersistenceTest {
  @Autowired PlanService plans;
  @Autowired JdbcTemplate db;

  private static final ObjectMapper JSON = new ObjectMapper();

  @Test
  void standardCodeTemplateFreezesTemplateVersionAndAuthorizedReadWriteScope() throws Exception {
    WorkflowTemplate template =
        new WorkflowTemplate(
            "workspace-change",
            1,
            WorkflowTemplate.Scope.WORKSPACE_WRITE_AUTHORIZED,
            List.of(
                new WorkflowTemplate.Step(
                    "analyze",
                    "分析授权文件",
                    "analysis",
                    new AgentDefinitionRef("workspace-analysis", 1),
                    List.of()),
                new WorkflowTemplate.Step(
                    "edit",
                    "按授权修改",
                    "implementation",
                    new AgentDefinitionRef("workspace-edit", 1),
                    List.of("analyze")),
                new WorkflowTemplate.Step(
                    "review",
                    "独立审查修改证据",
                    "review",
                    new AgentDefinitionRef("workspace-change-review", 1),
                    List.of("analyze", "edit"))));
    TaskDefinition task = task(true, List.of("sort.js", "index.html"));
    String authorization = template.scope().authorizationDigest(task);
    String runId = newRun();

    plans.initializeWorkflow(runId, template, task, false, "2026-12-06T12:00:00Z");

    assertEquals(
        1,
        db.queryForObject(
            "SELECT template_version FROM workflow_plans WHERE run_id=?", Integer.class, runId),
        "模板版本必须按创建时的版本冻结");
    var rows = specRows(runId);
    assertEquals(3, rows.size(), "三个 Agent 节点各有一条冻结规格");
    String sourceSha =
        PlanInitializationWriter.templateSpecSourceSha(template, authorization, task.fileScopes());
    String readAll = JSON.writeValueAsString(task.fileScopes());
    for (var row : rows) {
      assertEquals(sourceSha, row.candidateSha256(), "规格来源必须绑定冻结的模板版本与授权集合");
      assertEquals(
          PlanNodeSpec.digest(
              row.candidateSha256(),
              row.nodeKey(),
              read(row.readFilesJson()),
              read(row.writeFilesJson()),
              List.of(),
              List.of()),
          row.specSha256());
    }
    var byKey =
        rows.stream().collect(java.util.stream.Collectors.toMap(SpecRow::nodeKey, row -> row));
    assertEquals(readAll, byKey.get("analyze").readFilesJson(), "读节点只能读取已授权文件");
    assertEquals("[]", byKey.get("analyze").writeFilesJson());
    assertEquals(readAll, byKey.get("edit").readFilesJson());
    assertEquals(readAll, byKey.get("edit").writeFilesJson(), "写节点只能写已授权文件");
    assertEquals("[]", byKey.get("review").readFilesJson(), "无工具节点不得被塞入读取范围");
    assertEquals("[]", byKey.get("review").writeFilesJson());
    // 任何一行都不允许出现任务授权之外的文件；模板路径绝不扩大授权。
    Set<String> authorized = Set.copyOf(task.fileScopes());
    for (var row : rows) {
      assertTrue(authorized.containsAll(read(row.readFilesJson())));
      assertTrue(authorized.containsAll(read(row.writeFilesJson())));
    }
    var checked = plans.checkedWorkflowNodes(runId, plans.workflowPlan(runId));
    assertEquals(3, checked.size(), "图摘要已绑定规格，执行前守卫必须整图通过");

    // 同一模板升级版本后来源摘要必须变化：规格的“版本”不是可以忽略的元数据。
    WorkflowTemplate upgraded =
        new WorkflowTemplate(
            "workspace-change",
            2,
            template.scope(),
            template.steps());
    assertNotEquals(
        sourceSha,
        PlanInitializationWriter.templateSpecSourceSha(upgraded, authorization, task.fileScopes()));
  }

  @Test
  void readOnlyTemplateWithSystemCheckOnlyWritesSpecsForAgentNodes() throws Exception {
    WorkflowTemplate template =
        new WorkflowTemplate(
            "workspace-analysis",
            2,
            WorkflowTemplate.Scope.WORKSPACE_READ_ONLY,
            List.of(
                new WorkflowTemplate.Step(
                    "inspect",
                    "分析授权文件",
                    "analysis",
                    new AgentDefinitionRef("workspace-analysis", 1),
                    List.of()),
                WorkflowTemplate.Step.systemCheck(
                    "evidence-check",
                    "核对授权读取证据",
                    "verification",
                    AuthorizedReadEvidenceCheck.REF,
                    List.of("inspect")),
                new WorkflowTemplate.Step(
                    "summarize",
                    "汇总发现与证据",
                    "synthesis",
                    new AgentDefinitionRef("workspace-findings-summary", 1),
                    List.of("inspect", "evidence-check"))));
    TaskDefinition task = task(false, List.of("docs/report.md"));
    String runId = newRun();

    plans.initializeWorkflow(runId, template, task, false, "2026-12-06T12:00:00Z");

    var rows = specRows(runId);
    assertEquals(2, rows.size(), "系统检查节点不写规格，只保存 Agent 节点");
    assertTrue(rows.stream().noneMatch(row -> "evidence-check".equals(row.nodeKey())));
    var byKey =
        rows.stream().collect(java.util.stream.Collectors.toMap(SpecRow::nodeKey, row -> row));
    assertEquals(JSON.writeValueAsString(task.fileScopes()), byKey.get("inspect").readFilesJson());
    assertEquals("[]", byKey.get("summarize").readFilesJson(), "汇总节点不读取工作区");
    assertEquals(
        3,
        plans.checkedWorkflowNodes(runId, plans.workflowPlan(runId)).size(),
        "系统检查节点与 Agent 规格数量必须满足执行守卫");
  }

  private String newRun() {
    String runId = UUID.randomUUID().toString();
    String now = Instant.now().toString();
    db.update(
        "INSERT INTO runs(id, task_id, status, rounds, tools, elapsed_ms, created_at, updated_at)"
            + " VALUES(?,?,?,?,?,?,?,?)",
        runId,
        UUID.randomUUID().toString(),
        "PENDING",
        0,
        0,
        0L,
        now,
        now);
    return runId;
  }

  private List<SpecRow> specRows(String runId) {
    return db.query(
        "SELECT node_key, candidate_sha256, read_files_json, write_files_json, spec_sha256"
            + " FROM plan_node_specs WHERE run_id=? ORDER BY node_key",
        (rs, index) ->
            new SpecRow(
                rs.getString("node_key"),
                rs.getString("candidate_sha256"),
                rs.getString("read_files_json"),
                rs.getString("write_files_json"),
                rs.getString("spec_sha256")),
        runId);
  }

  private static List<String> read(String json) throws Exception {
    assertNotNull(json);
    return JSON.readValue(json, new TypeReference<List<String>>() {});
  }

  private static TaskDefinition task(boolean writeEnabled, List<String> files) {
    return new TaskDefinition(
        UUID.randomUUID(),
        "按标准代码模板修改排序页面",
        Scenario.NORMAL,
        ModelMode.MOCK,
        "ws-standard-template",
        files.getFirst(),
        writeEnabled,
        null,
        false,
        List.of("不要引入构建工具"),
        List.of("排序结果可核对"),
        TaskEntryKind.CODE,
        files,
        java.util.Map.of(),
        java.util.Map.of(),
        null,
        "zh-CN");
  }

  private record SpecRow(
      String nodeKey,
      String candidateSha256,
      String readFilesJson,
      String writeFilesJson,
      String specSha256) {}
}
