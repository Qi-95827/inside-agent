package dev.workbench.app;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.model.AgentModelProvider;
import dev.workbench.framework.model.ModelClient;
import dev.workbench.infrastructure.agentscope.AgentScopeModelClient;
import dev.workbench.orchestration.CreateTaskRequest;
import dev.workbench.persistence.repository.EvidenceBlockRepository;
import dev.workbench.persistence.repository.EvidenceLinkRepository;
import dev.workbench.persistence.repository.EvidenceRecordRepository;
import dev.workbench.persistence.repository.InvocationRepository;
import dev.workbench.persistence.repository.ToolCallTraceRepository;
import dev.workbench.store.EvidenceCaptureSettings;
import dev.workbench.store.EvidenceLedgerService;
import dev.workbench.store.RunStateStore;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import reactor.core.publisher.Flux;

/**
 * A1 首条端到端贯通集成验证 {@code ReaderEvidenceChainIT}（严格对应详细设计 06 §1 第 1~4、6 步及 03 §1–2）。
 *
 * <p>使用真实 Spring Boot、Flyway V25 库、WorkflowScheduler、AgentScope 2.0.4 ReActAgent、
 * ControlledModel、ToolGateway、ControlledAgentRuntime、EvidenceLedgerService 与 ReaderController HTTP 接口，
 * 禁止通过直接写库造视图替代真实执行链路。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a1_reader_chain;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-a1-chain",
      "workbench.model.allow-mock-runs=true",
      "workbench.outbound.allow-loopback=true"
    })
@AutoConfigureMockMvc
@Import(ReaderEvidenceChainIT.DeterministicProtocolModelConfig.class)
class ReaderEvidenceChainIT {
  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired RunStateStore runStateStore;
  @Autowired InvocationRepository invocationRepo;
  @Autowired ToolCallTraceRepository toolTraceRepo;
  @Autowired EvidenceRecordRepository recordRepo;
  @Autowired EvidenceBlockRepository blockRepo;
  @Autowired EvidenceLinkRepository linkRepo;
  @Autowired EvidenceLedgerService ledger;
  @Autowired EvidenceCaptureSettings settings;

  @TempDir Path temp;

  @AfterEach
  void resetCaptureSettings() {
    settings.setCaptureEnabled(true);
    settings.setReaderEnabled(true);
    settings.setMaxRecordBytes(8L * 1024 * 1024);
    settings.setMaxRunContentBytes(64L * 1024 * 1024);
    ProtocolScriptHolder.resetToStandardTwoTurn();
  }

  @Test
  void endToEndChainLinksQ7ToT7ToB9AndSupportsBidirectionalLookupOwnership404AndPartialCoverage()
      throws Exception {
    MockHttpSession ownerSession = ensureOwnerSession("a1reader-owner");
    Path repo =
        prepareGitFixtures(
            Map.of(
                "shipping.js",
                "export function shippingCost(total) { return total >= 100 ? 0 : 10; }\n",
                "helper.js",
                "export const currency = 'CNY';\n"));
    String workspaceId = createWorkspace(ownerSession, repo);

    // 1. 发起真实任务（单节点直接运行完成两轮：M1 调 read_authorized_file(shipping.js) -> T7 -> M2 收到结果作答）
    String runId =
        launchTask(
            ownerSession,
            workspaceId,
            List.of("shipping.js", "helper.js"),
            "验证 A1 端到端完整证据链");
    RunStatus terminal = waitForTerminalStatus(runId, 15_000L);
    assertEquals(RunStatus.COMPLETED, terminal, () -> "运行应正常完成，事件=" + fetchRunJson(ownerSession, runId));
    Thread.sleep(200L);

    // 校验 Step 1 & Step 2：两张工具表均存有真实 M1 model_call_id、Q7 request_ref 与 p7 provider_tool_call_id
    var toolCalls = invocationRepo.findToolCalls(runId);
    assertFalse(toolCalls.isEmpty(), "应真实执行过工具 read_authorized_file");
    var t7 =
        toolCalls.stream()
            .filter(
                t ->
                    dev.workbench.domain.ToolKind.WORKSPACE_READ
                        .recordName()
                        .equals(t.toolName()))
            .findFirst()
            .orElseThrow();
    assertNotNull(t7.modelCallId(), "tool_invocations.model_call_id 不能为空");
    assertNotNull(t7.requestRef(), "tool_invocations.request_ref 不能为空");
    assertEquals("p7", t7.providerToolCallId(), "tool_invocations 应记录真实供应方 ID p7");

    var t7Trace = toolTraceRepo.findByRunIdAndToolCallIdIn(runId, List.of(t7.id())).getFirst();
    assertEquals(t7.modelCallId(), t7Trace.getModelCallId(), "tool_call_traces.model_call_id 应与调用表一致");
    assertEquals(t7.requestRef(), t7Trace.getRequestRef(), "tool_call_traces.request_ref 应与调用表一致");
    assertEquals("p7", t7Trace.getProviderToolCallId());

    String m1Id = t7.modelCallId();
    String q7Ref = t7.requestRef();
    String t7Id = t7.id();

    // 校验 HTTP GET /reader 与 /reader/actions
    JsonNode overview =
        getJson(ownerSession, "/api/runs/" + runId + "/reader");
    assertEquals(runId, overview.get("runId").asText());
    assertTrue(overview.get("capabilities").get("hasStructuredEvidence").asBoolean());

    JsonNode actionsPage =
        getJson(ownerSession, "/api/runs/" + runId + "/reader/actions?limit=50");
    JsonNode items = actionsPage.get("items");
    assertTrue(items.size() >= 3, "至少应包含 M1、T7、M2 三个动作");

    String m1ActionId = null;
    String m1NodeId = null;
    String m2ActionId = null;
    for (JsonNode item : items) {
      if ("MODEL_CALL".equals(item.get("kind").asText())) {
        String mcId = item.get("args").get("modelCallId").asText();
        String nodeId = item.path("scope").path("nodeId").asText(null);
        if (m1Id.equals(mcId)) {
          m1ActionId = item.get("actionId").asText();
          m1NodeId = nodeId;
        } else if (m1ActionId != null && m2ActionId == null && (m1NodeId == null || m1NodeId.equals(nodeId))) {
          m2ActionId = item.get("actionId").asText();
        }
      }
    }
    assertNotNull(m1ActionId, "应找到发起调用 M1 动作");
    assertNotNull(m2ActionId, "应找到消费调用 M2 动作");
    assertNotEquals(m1ActionId, m2ActionId);

    // Step 3：查询 M2 详情，应拿到消息装配 occurrence，且 B9 的 sourceToolCallId == T7，且 M2 不替代 M1
    JsonNode m2Detail =
        getJson(ownerSession, "/api/runs/" + runId + "/reader/actions/" + m2ActionId);
    assertEquals("module.context_assembly", m2Detail.get("modules").get(0).get("moduleKey").asText());

    JsonNode b9Block = null;
    String d2RecordId = null;
    int d2Rev = 0;
    for (JsonNode rec : m2Detail.get("records")) {
      if ("INPUT".equals(rec.get("direction").asText())) {
        d2RecordId = rec.get("recordId").asText();
        d2Rev = rec.get("revision").asInt();
        for (JsonNode blk : rec.get("blocks")) {
          if (t7Id.equals(blk.path("sourceToolCallId").asText(null))) {
            b9Block = blk;
            break;
          }
        }
      }
    }
    assertNotNull(d2RecordId, "M2 详情必须返回 INPUT 投影记录 D2");
    assertNotNull(b9Block, "D2 必须包含 sourceToolCallId == T7 的块 B9");
    assertEquals(q7Ref, b9Block.get("requestRef").asText());
    String b9BlockId = b9Block.get("blockId").asText();
    var received = m2Detail.path("summary").path("args").path("consumed");
    assertEquals(1, received.size());
    assertEquals("act_tc_" + t7Id, received.get(0).path("actionId").asText());
    assertEquals(b9BlockId, received.get(0).path("blockId").asText());

    // Step 4：POST /reader/relations 从 B9 向上游查唯一链 B9 -> T7(RESULT) -> T7(INPUT) -> Q7(M1 OUTPUT)
    JsonNode upstreamResp =
        postJson(
            ownerSession,
            "/api/runs/" + runId + "/reader/relations",
            Map.of(
                "anchor",
                Map.of("recordId", d2RecordId, "revision", d2Rev, "blockId", b9BlockId),
                "direction",
                "UPSTREAM"));
    JsonNode upConfirmed = upstreamResp.get("confirmed");
    assertTrue(upConfirmed.size() >= 3, "B9 向上游至少应追溯出 RESULT_INCLUDED + EXECUTED + REQUESTED 三跳边界边");

    JsonNode q7Endpoint = null;
    boolean sawResultIncluded = false;
    boolean sawExecuted = false;
    boolean sawRequested = false;
    for (JsonNode edge : upConfirmed) {
      String kind = edge.get("kind").asText();
      if ("RESULT_INCLUDED".equals(kind)
          && t7Id.equals(edge.get("from").get("sourceId").asText())) {
        sawResultIncluded = true;
      }
      if ("EXECUTED".equals(kind) && t7Id.equals(edge.get("from").get("sourceId").asText())) {
        sawExecuted = true;
      }
      if ("REQUESTED".equals(kind) && q7Ref.equals(edge.get("from").get("requestRef").asText())) {
        sawRequested = true;
        q7Endpoint = edge.get("from");
      }
    }
    assertTrue(sawResultIncluded, "上游链必须包含 RESULT_INCLUDED (T7 -> B9)");
    assertTrue(sawExecuted, "上游链必须包含 EXECUTED (T7 INPUT -> T7 RESULT)");
    assertTrue(sawRequested, "上游链必须包含 REQUESTED (Q7 -> T7)");
    assertNotNull(q7Endpoint);
    assertEquals(m1Id, q7Endpoint.get("sourceId").asText(), "Q7 必须归属发起模型 M1，不能被消费方 M2 替代");

    // 反向 DOWNSTREAM 从 Q7 查应包含 B9
    JsonNode downstreamResp =
        postJson(
            ownerSession,
            "/api/runs/" + runId + "/reader/relations",
            Map.of(
                "anchor",
                Map.of(
                    "recordId",
                    q7Endpoint.get("recordId").asText(),
                    "revision",
                    q7Endpoint.get("revision").asInt(),
                    "blockId",
                    q7Endpoint.get("blockId").asText()),
                "direction",
                "DOWNSTREAM"));
    boolean reachesB9 = false;
    for (JsonNode edge : downstreamResp.get("confirmed")) {
      if (b9BlockId.equals(edge.get("to").path("blockId").asText(null))) {
        reachesB9 = true;
        break;
      }
    }
    assertTrue(reachesB9, "从 Q7 向下游反查必须直达 B9");

    // 点击每一步记录均可读元数据与分片正文
    JsonNode d2Meta =
        getJson(
            ownerSession,
            "/api/runs/" + runId + "/reader/records/" + d2RecordId + "?revision=" + d2Rev);
    assertEquals("COMPLETE", d2Meta.get("captureState").asText());
    JsonNode d2Slice =
        getJson(
            ownerSession,
            "/api/runs/" + runId + "/reader/records/" + d2RecordId + "/content?revision=" + d2Rev);
    assertTrue(d2Slice.get("text").asText().contains("shippingCost"), "正文切片应包含真实读取到的 shipping.js 内容");
    assertTrue(d2Slice.get("atStoredEnd").asBoolean());

    // 边界检查：跨人/他人 runId 一律 404；篡改游标 409；互斥参数或过小 maxBytes 422；Reader 关闭 503
    String otherRunId = UUID.randomUUID().toString();
    mvc.perform(
            post("/api/runs/{id}/reader/relations", otherRunId)
                .session(ownerSession)
                .with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "anchor",
                            Map.of("recordId", d2RecordId, "revision", d2Rev, "blockId", b9BlockId),
                            "direction",
                            "UPSTREAM"))))
        .andExpect(status().isNotFound())
        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));

    mvc.perform(
            get("/api/runs/{id}/reader/actions", runId)
                .session(ownerSession)
                .param("cursor", "invalid.token"))
        .andExpect(status().isConflict());

    mvc.perform(
            get("/api/runs/{id}/reader/actions", runId)
                .session(ownerSession)
                .param("cursor", "abc")
                .param("aroundAction", m1ActionId))
        .andExpect(status().isUnprocessableEntity());

    // Step 6 变体 A：超长结果进入旧限长裁剪且仅能 PARTIAL 留存时，新表结构边仍能追踪且明确标覆盖不足
    settings.setMaxRunContentBytes(250_000L);
    settings.setMaxRecordBytes(2_000L); // 故意限制单条仅留 2000 字节产生 PARTIAL，而大文件 > 70KB 也会触发旧表截断
    String bigFileContent = "export const row = '0123456789ABCDEF';\n".repeat(2_000); // ~80 KB
    Path bigRepo =
        prepareGitFixtures(
            Map.of("shipping.js", bigFileContent, "helper.js", "export const ok = true;\n"));
    String bigWsId = createWorkspace(ownerSession, bigRepo);
    String partialRunId =
        launchTask(
            ownerSession,
            bigWsId,
            List.of("shipping.js", "helper.js"),
            "验证大结果 PARTIAL 覆盖追踪");
    RunStatus partialTerminal = waitForTerminalStatus(partialRunId, 15_000L);
    assertFalse(partialTerminal.canCancel());
    Thread.sleep(200L);

    var partialT7 = invocationRepo.findToolCalls(partialRunId).getFirst();
    var partialD2 =
        recordRepo
            .findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(partialRunId)
            .stream()
            .filter(r -> "MODEL_CALL".equals(r.getSourceKind()) && "INPUT".equals(r.getDirection()))
            .filter(r -> !r.getSourceId().equals(partialT7.modelCallId()))
            .findFirst()
            .orElseThrow();
    assertEquals("PARTIAL", partialD2.getCaptureState(), "受限后 D2 应诚实标为 PARTIAL");
    var partialB9 =
        blockRepo.findPublishedByRunIdAndSourceToolCallId(partialRunId, partialT7.id()).stream()
            .filter(b -> partialD2.getRecordId().equals(b.getRecordId()))
            .findFirst()
            .orElseThrow();
    JsonNode partialUp =
        postJson(
            ownerSession,
            "/api/runs/" + partialRunId + "/reader/relations",
            Map.of(
                "anchor",
                Map.of(
                    "recordId",
                    partialD2.getRecordId(),
                    "revision",
                    partialD2.getRevision(),
                    "blockId",
                    partialB9.getBlockId()),
                "direction",
                "UPSTREAM"));
    assertTrue(partialUp.get("confirmed").size() >= 3, "PARTIAL 记录仍必须沿精确引用链追踪回 Q7");
    assertTrue(
        partialUp.get("gaps").toString().contains("PARTIAL")
            || partialUp.get("gaps").toString().contains("RECORD_SIZE_LIMIT"),
        "PARTIAL 追溯响应必须明确提示覆盖不足: " + partialUp.get("gaps"));

    // Step 6 变体 B：模型请求但剥离结构边（模拟无 ToolOrigin / 缺证），绝不按时间接近回退猜边
    var unlinkedM2 =
        ledger
            .captureAndPublish(
                new EvidenceLedgerService.PublishRequest(
                    partialRunId,
                    null,
                    null,
                    null,
                    "agent-unlinked",
                    "main",
                    "MODEL_CALL",
                    "m-unlinked",
                    0,
                    "INPUT",
                    "JSON",
                    "RECONSTRUCTED",
                    "{\"messages\":[]}",
                    "MISSING_TOOL_ORIGIN",
                    List.of(
                        new EvidenceLedgerService.BlockDraft(
                            0,
                            0,
                            "TOOL",
                            "TOOL_RESULT",
                            null,
                            "p7",
                            null,
                            "deadbeef",
                            0L,
                            15L,
                            "UNKNOWN")),
                    List.of()))
            .orElseThrow();
    JsonNode unlinkedRel =
        postJson(
            ownerSession,
            "/api/runs/" + partialRunId + "/reader/relations",
            Map.of(
                "anchor",
                Map.of(
                    "recordId",
                    unlinkedM2.recordId(),
                    "revision",
                    unlinkedM2.revision(),
                    "blockId",
                    unlinkedM2.blocks().getFirst().getBlockId()),
                "direction",
                "UPSTREAM"));
    assertEquals(0, unlinkedRel.get("confirmed").size(), "剥离结构引用后绝不得靠相邻时间或 p7 猜边");
    assertTrue(unlinkedRel.get("gaps").toString().contains("MISSING_TOOL_ORIGIN"));

    // 开关降级验证：关闭 readerEnabled 返回 503
    settings.setReaderEnabled(false);
    mvc.perform(get("/api/runs/{id}/reader", runId).session(ownerSession))
        .andExpect(status().isServiceUnavailable());
  }

  private MockHttpSession ensureOwnerSession(String userPrefix) throws Exception {
    String username = userPrefix + "-" + UUID.randomUUID().toString().substring(0, 6);
    String password = "ReaderPass!123456";
    var statusNode =
        json.readTree(
            mvc.perform(get("/api/auth/status"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    if (!statusNode.path("initialized").asBoolean(false)) {
      mvc.perform(
              post("/api/auth/initialize")
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content(
                      json.writeValueAsString(
                          Map.of(
                              "username",
                              username,
                              "password",
                              password,
                              "displayName",
                              "A1 Owner",
                              "claimLegacyHistory",
                              false))))
          .andExpect(status().isOk());
    } else {
      // 其他测试先初始化了 auth 时，使用统一创建或登录已有账号方式；本测试独立 H2 库总是首次初始化
      throw new IllegalStateException("独立内存库 auth 状态意外已初始化");
    }
    var res =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) res.getRequest().getSession(false);
  }

  private Path prepareGitFixtures(Map<String, String> files) throws Exception {
    Path repo = Files.createDirectory(temp.resolve("repo-" + UUID.randomUUID()));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "a1@example.invalid");
    git(repo, "config", "user.name", "A1");
    for (var entry : files.entrySet()) {
      Files.writeString(repo.resolve(entry.getKey()), entry.getValue(), StandardCharsets.UTF_8);
    }
    git(repo, "add", ".");
    git(repo, "commit", "-m", "fixture");
    return repo;
  }

  private String fetchRunJson(MockHttpSession session, String runId) {
    try {
      return mvc.perform(get("/api/runs/{id}?includeEvents=true", runId).session(session))
          .andReturn()
          .getResponse()
          .getContentAsString(StandardCharsets.UTF_8);
    } catch (Exception e) {
      return e.getMessage();
    }
  }

  private static void git(Path dir, String... args) throws Exception {
    var cmd = new ArrayList<String>(List.of("git", "-C", dir.toString()));
    cmd.addAll(List.of(args));
    var p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, p.waitFor(), out);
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
    return json.readTree(body).get("id").asText();
  }

  private String launchTask(
      MockHttpSession session, String workspaceId, List<String> fileScopes, String goal)
      throws Exception {
    var req =
        CreateTaskRequest.builder()
            .goal(goal)
            .scenario(Scenario.NORMAL.code())
            .modelMode(ModelMode.MOCK.code())
            .workspace(workspaceId, null)
            .fileScopes(fileScopes)
            .writeEnabled(false)
            .entryKind(TaskEntryKind.TEST)
            .acceptanceCriteria(List.of("完成真实读文件与证据入库"))
            .maxCostMicros(null)
            .build();
    String body =
        mvc.perform(
                post("/api/tasks")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(req)))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    return json.readTree(body).get("runId").asText();
  }

  private RunStatus waitForTerminalStatus(String runId, long timeoutMs)
      throws InterruptedException {
    long deadline = System.currentTimeMillis() + timeoutMs;
    RunStatus status = RunStatus.PENDING;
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
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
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
            .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
            .andReturn()
            .getResponse()
            .getContentAsString(StandardCharsets.UTF_8);
    return json.readTree(body);
  }

  static final class ProtocolScriptHolder {
    static void resetToStandardTwoTurn() {}
  }

  @TestConfiguration
  static class DeterministicProtocolModelConfig {
    @Bean
    static BeanPostProcessor deterministicMockModelPostProcessor() {
      return new BeanPostProcessor() {
        @Override
        public Object postProcessAfterInitialization(Object bean, String beanName)
            throws BeansException {
          if (bean instanceof AgentModelProvider provider && provider.mode() == ModelMode.MOCK) {
            return new AgentModelProvider() {
              @Override
              public ModelMode mode() {
                return ModelMode.MOCK;
              }

              @Override
              public int configurationVersion() {
                return provider.configurationVersion();
              }

              @Override
              public ModelClient create(AgentExecutionRequest request) {
                return new AgentScopeModelClient(new TwoTurnDeterministicReadModel());
              }
            };
          }
          return bean;
        }
      };
    }
  }

  /** 测试作用域两轮确定性协议模型：首轮请求 p7 读 shipping.js，次轮收到工具结果后输出终态文本并上报真实用量。 */
  static final class TwoTurnDeterministicReadModel implements Model {
    private final AtomicInteger calls = new AtomicInteger();

    @Override
    public String getModelName() {
      return "a1-deterministic-protocol-model";
    }

    @Override
    public int getContextWindowSize() {
      return 32_768;
    }

    @Override
    public Flux<ChatResponse> stream(
        List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
      int turn = calls.getAndIncrement();
      boolean hasToolResult =
          messages != null
              && messages.stream()
                  .anyMatch(
                      m ->
                          m.getContent() != null
                              && m.getContent().stream()
                                  .anyMatch(b -> b instanceof ToolResultBlock));
      boolean hasReadTool =
          tools != null
              && tools.stream().anyMatch(t -> "read_authorized_file".equals(t.getName()));
      if (turn == 0 && !hasToolResult && hasReadTool) {
        var use =
            ToolUseBlock.builder()
                .id("p7")
                .name("read_authorized_file")
                .input(Map.of("path", "shipping.js"))
                .content("{\"path\":\"shipping.js\"}")
                .build();
        return Flux.just(
            ChatResponse.builder()
                .id("resp-" + turn)
                .content(List.<ContentBlock>of(use))
                .usage(ChatUsage.builder().inputTokens(100).outputTokens(25).build())
                .finishReason("tool_calls")
                .build());
      }
      return Flux.just(
          ChatResponse.builder()
              .id("resp-" + turn)
              .content(
                  List.<ContentBlock>of(
                      TextBlock.builder().text("已核对 shipping.js 真实实现并完成验证。").build()))
              .usage(ChatUsage.builder().inputTokens(150).outputTokens(30).build())
              .finishReason("stop")
              .build());
    }
  }
}
