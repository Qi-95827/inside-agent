package dev.workbench.app;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.RunStatus;
import dev.workbench.persistence.repository.ReaderInputOriginRepository;
import dev.workbench.store.RunStateStore;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * 2.2 来源绑定贯穿验证：不是向 snapshot 塞伪造行，而是由真实 Scheduler 生成带 Origin 的输入， 交给
 * AgentScopeExecutor/ControlledModel 实际交付并落库，再由 Reader API 组装 S03/S04。
 *
 * <p>模型为测试环境启用的确定性 DemoModel：每个有工具的角色先读授权文件，再交回文本。任务只允许在 本用例界定的临时 Git
 * 工作区运行；真实网页只读旧运行与这里的内存数据库没有任何关系。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:reader_handoff_origin_chain;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-handoff-origin-chain",
      "workbench.model.allow-mock-runs=true",
      "workbench.outbound.allow-loopback=true",
      "teaching.enabled=true",
      "teaching.capture-origins=true"
    })
@AutoConfigureMockMvc
class ReaderHandoffOriginChainTest {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired RunStateStore runStateStore;
  @Autowired ReaderInputOriginRepository inputOrigins;
  @TempDir Path temp;

  @Test
  void schedulerExecutorControlledModelLedgerAndReaderExposeFreshBoundHandoffOrigins()
      throws Exception {
    MockHttpSession session = initializeOwner();
    String workspaceId = createWorkspace(session, createLedgerRepository());

    var payload = new LinkedHashMap<String, Object>();
    payload.put("goal", "仅阅读 alpha.txt 和 beta.txt，不修改文件，用一句话指出两份账本的标记。");
    payload.put("entryKind", "CODE");
    payload.put("modelMode", "mock");
    payload.put("scenario", "normal");
    payload.put("workspaceId", workspaceId);
    payload.put("fileScopes", List.of("alpha.txt", "beta.txt"));
    payload.put("directoryScopes", List.of());
    payload.put("excludedPaths", List.of());
    // CODE 入口要求显式写授权；这是新建的临时仓库，确定性 DemoModel 只读，不会修改任何文件。
    payload.put("writeEnabled", true);
    payload.put("reviewPlan", false);
    payload.put("maxRounds", 8);
    payload.put("maxTools", 6);
    payload.put("maxSeconds", 90);
    payload.put("locale", "zh-CN");
    JsonNode created = postJson(session, "/api/tasks", payload);
    String runId = created.path("runId").asText();
    assertFalse(runId.isBlank());

    RunStatus terminal = awaitTerminal(runId, 30_000L);
    assertFalse(terminal.canCancel(), "确定性两角色工作流必须进入终态");
    assertEquals(RunStatus.BLOCKED, terminal, () -> "模拟模型不改写文件，终态应如实留下待验证缺口而不是伪造成功。实际=" + terminal);

    // 1. ControlledModel 从初始 USER 消息 metadata 读出来源提示，只有最终真实块定位时才写入这些行。
    var rows = inputOrigins.findByRunIdOrderByOriginKeyAsc(runId);
    assertFalse(rows.isEmpty(), "串起 Scheduler→ControlledModel→Ledger 后，新运行的来源行不能是 0 条");
    var resultRows =
        rows.stream()
            .filter(
                r ->
                    "DERIVED_FROM".equals(r.getRelationKind())
                        && "RESULT".equals(r.getFieldKind())
                        && "WORKFLOW_ATTEMPT".equals(r.getSourceKind()))
            .toList();
    assertFalse(resultRows.isEmpty(), "必须落有上传文本结果进入接收尝试的记录");
    assertTrue(
        resultRows.stream().map(r -> r.getReceiverAttemptId()).distinct().count() >= 2,
        "独立分析者、实现者等不同接收尝试都应留下自己的来源行");
    assertTrue(rows.stream().anyMatch(r -> r.getOriginKey().matches("[0-9a-f]{64}")));
    assertTrue(
        rows.stream()
            .allMatch(
                r ->
                    r.getRecordId() != null
                        && r.getBlockId() != null
                        && r.getSchemaVersion() == 1));
    assertTrue(
        rows.stream()
            .anyMatch(
                r ->
                    "TOOL_EVIDENCE".equals(r.getFieldKind())
                        && "TOOL_CALL".equals(r.getSourceKind())
                        && r.getSourceExecutionId().matches("[0-9a-fA-F-]{36}")),
        "交接携带的工具回执引用应单独成行，不能与文本结果或在执行证据混为一条");

    // 2. 工作流记录是权威收发身份；每一行必须和实际接受交接的接收尝试、发送尝试、依赖节点逐项一致。
    JsonNode detail = getJson(session, "/api/runs/" + runId);
    var actualHandoffs = detail.path("workflowHandoffs");
    assertTrue(actualHandoffs.size() >= 2, "确定性双角色必须产生至少两次真实结构化交接");
    for (var row : resultRows) {
      boolean matched = false;
      for (var handoff : actualHandoffs) {
        if (handoff.path("receiverAttemptId").asText().equals(row.getReceiverAttemptId())
            && handoff.path("senderAttemptId").asText().equals(row.getSourceExecutionId())
            && handoff.path("dependencyNodeId").asText().equals(row.getDependencyNodeId())
            && handoff.path("sourceRunId").asText().equals(runId)) {
          matched = true;
          break;
        }
      }
      assertTrue(matched, "来源行没有匹配的已接受交接，不能靠候选文字或时间补边");
    }

    // 3. Reader 端必须从这些真实行给出绑定 HANDOFF 主卡，并仍提供原块与上游来源内容。
    JsonNode actionsPage = getJson(session, "/api/runs/" + runId + "/reader/actions?limit=50");
    assertTrue(actionsPage.path("items").isArray() && actionsPage.path("items").size() > 0);
    List<JsonNode> handoffs = new ArrayList<>();
    List<JsonNode> requests = new ArrayList<>();
    for (var item : actionsPage.path("items")) {
      if ("HANDOFF".equals(item.path("kind").asText())) handoffs.add(item);
      if ("TOOL_REQUEST".equals(item.path("kind").asText())) requests.add(item);
    }
    assertFalse(handoffs.isEmpty(), "新运行必须保留 HANDOFF 可导航对象");
    assertFalse(requests.isEmpty(), "新运行必须保留 TOOL_REQUEST 可导航对象");

    JsonNode bound = null;
    String boundActionId = null;
    for (var handoff : handoffs) {
      String actionId = handoff.path("actionId").asText();
      JsonNode cardPage =
          getJson(
              session,
              "/api/runs/"
                  + runId
                  + "/reader/teaching?focus=ACTION&actionId="
                  + actionId
                  + "&mode=GUIDED");
      JsonNode primary = cardPage.path("primary");
      if ("S03".equals(primary.path("ruleKey").asText())
          && "DERIVED_FROM".equals(primary.path("relation").asText())) {
        bound = primary;
        boundActionId = actionId;
        break;
      }
    }
    assertNotNull(bound, "新采集来源行存在时，用户选 HANDOFF 的第一落点必须是真实来源绑定的 S03 主卡");
    assertNotNull(boundActionId);
    assertEquals("teaching.s03.handoff.boundTitle", bound.path("title").path("key").asText());
    assertTrue(
        bound
            .path("facts")
            .findValuesAsText("key")
            .contains("teaching.s03.handoff.fact.resultDerived"));
    assertTrue(
        bound.path("bases").findValuesAsText("kind").contains("ORIGIN"),
        "主卡必须保留 ORIGIN 依据供用户核对来源行");
    assertTrue(
        bound
            .path("materials")
            .findValuesAsText("key")
            .contains("teaching.s03.handoff.material.receiverInput"));
    assertTrue(
        bound
            .path("limits")
            .findValuesAsText("key")
            .contains("teaching.s03.handoff.limit.boundNotAdoption"));
    assertTrue(
        bound
            .path("facts")
            .findValuesAsText("key")
            .contains("teaching.s03.handoff.fact.toolReferenceLocated"));
    assertEquals(
        1,
        bound.path("facts").findValuesAsText("key").stream()
            .filter("teaching.s03.handoff.fact.toolReferenceLocated"::equals)
            .count(),
        "同一个工具引用身份只展示一次，不能因多条采集路径重复成多张事实");

    // 4. 同一条链在选中请求时优先抬到 S04；工具请求可直达对应派发的真实输入来源卡。
    JsonNode s04 = null;
    for (var request : requests) {
      String actionId = request.path("actionId").asText();
      JsonNode page =
          getJson(
              session,
              "/api/runs/"
                  + runId
                  + "/reader/teaching?focus=ACTION&actionId="
                  + actionId
                  + "&mode=GUIDED");
      var primary = page.path("primary");
      if ("S04".equals(primary.path("ruleKey").asText())
          && "DERIVED_FROM".equals(primary.path("relation").asText())) {
        s04 = primary;
        break;
      }
    }
    assertNotNull(s04, "从接收方的实际工具请求应能直达同派发的 S04 输入来源卡");

    // 5. 同一条真实运行的模型派发若确有缓存观测，优先 S06；首屏放不下的其它候选仍完整保留在 related。
    boolean sawS06 = false;
    boolean sawRelatedBeyondFirstScreen = false;
    for (var action : actionsPage.path("items")) {
      if (!"MODEL_CALL".equals(action.path("kind").asText())) continue;
      String actionId = action.path("actionId").asText();
      JsonNode page =
          getJson(
              session,
              "/api/runs/"
                  + runId
                  + "/reader/teaching?focus=ACTION&actionId="
                  + actionId
                  + "&mode=GUIDED");
      if ("S06".equals(page.path("primary").path("ruleKey").asText())) sawS06 = true;
      if (page.path("related").size() > page.path("others").size())
        sawRelatedBeyondFirstScreen = true;
    }
    assertTrue(sawS06, "有真实前缀观测的模型动作应优先得到 S06 主卡");
    assertTrue(sawRelatedBeyondFirstScreen, "首屏最多两项之外的真实候选必须出现在 related 中");
  }

  private MockHttpSession initializeOwner() throws Exception {
    String status =
        mvc.perform(get("/api/auth/status"))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    assertFalse(json.readTree(status).path("initialized").asBoolean());
    MvcResult initialized =
        mvc.perform(
                post("/api/auth/initialize")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "username",
                                "origin-chain-owner",
                                "password",
                                "OriginChainPass!123",
                                "displayName",
                                "Origin Chain Owner",
                                "claimLegacyHistory",
                                false))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) initialized.getRequest().getSession(false);
  }

  private Path createLedgerRepository() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("ledger-repo-" + UUID.randomUUID()));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "origin-chain@example.invalid");
    git(repo, "config", "user.name", "Origin Chain");
    Files.writeString(
        repo.resolve("alpha.txt"), "north star ledger: comet-47\n", StandardCharsets.UTF_8);
    Files.writeString(
        repo.resolve("beta.txt"), "south pier ledger: heron-12\n", StandardCharsets.UTF_8);
    git(repo, "add", ".");
    git(repo, "commit", "-m", "isolated ledger fixture");
    return repo;
  }

  private static void git(Path dir, String... args) throws Exception {
    var command = new ArrayList<String>(List.of("git", "-C", dir.toString()));
    command.addAll(List.of(args));
    Process process = new ProcessBuilder(command).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
  }

  private String createWorkspace(MockHttpSession session, Path repo) throws Exception {
    String body =
        mvc.perform(
                post("/api/workspaces")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of(
                                "repositoryPath",
                                repo.toString(),
                                "baseBranch",
                                "main",
                                "autoGrantForAdmin",
                                true))))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return json.readTree(body).path("id").asText();
  }

  private RunStatus awaitTerminal(String runId, long timeoutMs) throws InterruptedException {
    long deadline = System.currentTimeMillis() + timeoutMs;
    RunStatus status = runStateStore.runSnapshot(runId).status();
    while (System.currentTimeMillis() < deadline) {
      status = runStateStore.runSnapshot(runId).status();
      if (!status.canCancel() && status != RunStatus.PENDING) return status;
      Thread.sleep(50L);
    }
    return status;
  }

  private JsonNode getJson(MockHttpSession session, String uri) throws Exception {
    String body =
        mvc.perform(get(uri).session(session))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    return json.readTree(body);
  }

  private JsonNode postJson(MockHttpSession session, String uri, Object payload) throws Exception {
    String body =
        mvc.perform(
                post(uri)
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(payload)))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    return json.readTree(body);
  }
}
