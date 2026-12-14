package dev.workbench.app;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.sun.net.httpserver.HttpServer;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.framework.memory.KnowledgeVectorIndex;
import dev.workbench.framework.memory.MemoryEmbeddingProvider;
import dev.workbench.framework.memory.MemoryVectorIndex;
import dev.workbench.framework.model.AgentModelProvider;
import dev.workbench.framework.model.AgentModelRegistry;
import dev.workbench.framework.model.ModelClient;
import dev.workbench.framework.outbound.OutboundHttpClients;
import dev.workbench.framework.tool.AgentToolProvider;
import dev.workbench.framework.tool.ToolSpecification;
import dev.workbench.orchestration.CreateTaskRequest;
import dev.workbench.store.RunStateStore;
import io.agentscope.core.model.Model;
import io.micrometer.core.instrument.Measurement;
import io.micrometer.core.instrument.Meter;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.servlet.http.HttpSessionAttributeListener;
import jakarta.servlet.http.HttpSessionBindingEvent;
import jakarta.servlet.http.HttpSessionEvent;
import jakarta.servlet.http.HttpSessionListener;
import java.io.IOException;
import java.lang.reflect.Proxy;
import java.net.InetSocketAddress;
import java.net.ProxySelector;
import java.net.SocketAddress;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.BeansException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.boot.test.autoconfigure.actuate.observability.AutoConfigureObservability;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * A0 只读路径零副作用独立探针（对应详细设计 06 §3）。
 *
 * <p>验证顺序：
 * <ol>
 *   <li>阳性对照：先确认探针能真实抓到 SQL 写、磁盘写、出站 HTTP、模型调用、向量检索与工具调用；
 *   <li>真实运行：用受控 MOCK 模型跑完一次真实任务并等待后台队列与工作线程归于平静；
 *   <li>只读遍历：带已登录会话遍历既有运行与执行视图只读 GET 接口，验证 8 类副作用通道零触发；
 *   <li>写路径对照：单独窗口触发真实控制写操作，证明写链路仍如期触发副作用；
 *   <li>外部报告：将探针报告写往系统临时目录（位于被测工作区与数据库之外）。
 * </ol>
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:a0_readonly_probe;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-a0-probe",
      "workbench.model.allow-mock-runs=true",
      "workbench.outbound.allow-loopback=true"
    })
@AutoConfigureMockMvc
@AutoConfigureObservability
@Import(ReadOnlySideEffectProbeA0Test.ProbeConfig.class)
class ReadOnlySideEffectProbeA0Test {
  private static final ProxySelector ORIGINAL_PROXY_SELECTOR = ProxySelector.getDefault();
  private static final List<URI> OUTBOUND_URIS = new CopyOnWriteArrayList<>();
  private static final AtomicBoolean HTTP_PROBE_ACTIVE = new AtomicBoolean(false);

  static {
    // 必须在 OutboundHttpClients.Holder 初始化之前安装默认 ProxySelector，以捕获共享 HttpClient 的出站目标。
    ProxySelector.setDefault(
        new ProxySelector() {
          @Override
          public List<java.net.Proxy> select(URI uri) {
            if (HTTP_PROBE_ACTIVE.get() && uri != null) OUTBOUND_URIS.add(uri);
            return ORIGINAL_PROXY_SELECTOR != null
                ? ORIGINAL_PROXY_SELECTOR.select(uri)
                : List.of(java.net.Proxy.NO_PROXY);
          }

          @Override
          public void connectFailed(URI uri, SocketAddress sa, IOException ioe) {
            if (ORIGINAL_PROXY_SELECTOR != null) ORIGINAL_PROXY_SELECTOR.connectFailed(uri, sa, ioe);
          }
        });
  }

  @AfterAll
  static void restoreProxySelector() {
    HTTP_PROBE_ACTIVE.set(false);
    ProxySelector.setDefault(ORIGINAL_PROXY_SELECTOR);
  }

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired ProbeState probe;
  @Autowired DataSource dataSource;
  @Autowired MeterRegistry meters;
  @Autowired AgentModelRegistry modelRegistry;
  @Autowired List<AgentToolProvider> toolProviders;
  @Autowired(required = false) List<MemoryVectorIndex> memoryVectorIndexes;
  @Autowired(required = false) List<KnowledgeVectorIndex> knowledgeVectorIndexes;
  @Autowired(required = false) List<MemoryEmbeddingProvider> embeddingProviders;
  @Autowired RunStateStore runStateStore;

  @TempDir Path temp;

  @Test
  void positiveControlsReadTraversalAndMutationControlAreVerifiedAndReported() throws Exception {
    // 1. 阳性对照窗口：确保每一类探针都不是空转
    Path probeRoot = temp.resolve("probe-fs");
    Files.createDirectories(probeRoot);
    Path ctrlFile = probeRoot.resolve("positive-control.tmp");

    HttpServer ctrlServer = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    AtomicInteger serverHits = new AtomicInteger();
    ctrlServer.createContext(
        "/probe",
        exchange -> {
          serverHits.incrementAndGet();
          byte[] body = "ok".getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
          exchange.close();
        });
    ctrlServer.start();

    Map<String, Object> positiveControlReport = new LinkedHashMap<>();
    try {
      probe.reset();
      var fsBeforeCtrl = snapshotDirectory(probeRoot);
      var metersBeforeCtrl = snapshotMeters(meters);
      probe.setActive(true);

      // SQL 写阳性对照
      try (Connection conn = dataSource.getConnection();
          Statement st = conn.createStatement()) {
        st.execute("CREATE LOCAL TEMPORARY TABLE IF NOT EXISTS a0_probe_ctrl(id INT)");
        st.executeUpdate("INSERT INTO a0_probe_ctrl(id) VALUES (1)");
      }
      // 磁盘写阳性对照
      Files.writeString(ctrlFile, "probe-disk-write", StandardCharsets.UTF_8);
      // 出站 HTTP 阳性对照（走平台统一 OutboundHttpClients.shared()）
      URI probeUri = URI.create("http://127.0.0.1:" + ctrlServer.getAddress().getPort() + "/probe");
      HttpResponse<String> httpResp =
          OutboundHttpClients.shared()
              .send(HttpRequest.newBuilder(probeUri).GET().build(), HttpResponse.BodyHandlers.ofString());
      assertEquals(200, httpResp.statusCode());
      // 模型客户端包装阳性对照
      var selectedCtrl =
          modelRegistry.select(
              new dev.workbench.framework.agent.execution.AgentExecutionRequest(
                  dev.workbench.domain.AgentRole.ANALYST,
                  UUID.randomUUID().toString(),
                  "probe-input",
                  UUID.randomUUID().toString(),
                  List.of("shipping.js"),
                  false,
                  Scenario.NORMAL,
                  ModelMode.MOCK,
                  dev.workbench.domain.CheckpointStage.BEFORE_TOOL,
                  "",
                  org.mockito.Mockito.mock(
                      dev.workbench.framework.agent.execution.AgentRuntime.class)));
      if (selectedCtrl.client().nativeClient() instanceof Model ctrlModel) {
        ctrlModel
            .stream(
                List.of(io.agentscope.core.message.Msg.builder().textContent("probe").build()),
                List.of(),
                io.agentscope.core.model.GenerateOptions.builder().build())
            .take(1)
            .collectList()
            .block();
      }
      // 工具客户端阳性对照
      var toolSpec =
          toolProviders.getFirst().create(
              new AgentToolProvider.Scope(
                  UUID.randomUUID().toString(),
                  List.of("shipping.js"),
                  Scenario.NORMAL,
                  "zh-CN",
                  UUID.randomUUID().toString()));
      try {
        toolSpec.action().execute(Map.of("path", "missing.js"), () -> {});
      } catch (Exception ignored) {
        // 工具缺失工作区时抛错属正常行为，阳性对照仅验证执行前工具探针已捕获调用
      }
      // 向量/嵌入阳性对照
      if (memoryVectorIndexes != null && !memoryVectorIndexes.isEmpty()) {
        memoryVectorIndexes.getFirst().available();
      }
      if (embeddingProviders != null && !embeddingProviders.isEmpty()) {
        embeddingProviders.getFirst().isAvailable();
      }

      // 指标遥测阳性对照（领域指标命名空间）
      meters.counter("workbench.a0.probe.positive_control").increment();

      probe.setActive(false);
      var fsDiffCtrl = diffSnapshots(fsBeforeCtrl, snapshotDirectory(probeRoot));
      var meterDiffCtrl = diffDomainMeters(metersBeforeCtrl, snapshotMeters(meters));

      assertTrue(probe.sqlWriteCount() >= 1, "SQL 写探针阳性对照必须触发");
      assertFalse(fsDiffCtrl.isEmpty(), "磁盘写探针阳性对照必须触发");
      assertTrue(serverHits.get() >= 1, "本地测试 HTTP 服务必须收到出站探活请求");
      assertFalse(probe.outboundUris().isEmpty(), "ProxySelector 出站 HTTP 探针阳性对照必须触发");
      assertTrue(probe.modelFactoryCount() >= 1, "模型装配探针阳性对照必须触发");
      assertTrue(probe.modelStreamCount() >= 1, "模型流式调用探针阳性对照必须触发");
      assertTrue(probe.toolCallCount() >= 1, "工具执行探针阳性对照必须触发");
      assertTrue(probe.vectorCallCount() >= 1, "向量客户端探针阳性对照必须触发");
      assertTrue(
          meterDiffCtrl.keySet().stream()
              .anyMatch(k -> k.startsWith("workbench.a0.probe.positive_control")),
          "领域遥测探针阳性对照必须触发");

      positiveControlReport.put("sqlWriteCount", probe.sqlWriteCount());
      positiveControlReport.put("diskDiffCount", fsDiffCtrl.size());
      positiveControlReport.put("outboundUriCount", probe.outboundUris().size());
      positiveControlReport.put("positiveHttpServerHits", serverHits.get());
      positiveControlReport.put("modelFactoryCount", probe.modelFactoryCount());
      positiveControlReport.put("modelStreamCount", probe.modelStreamCount());
      positiveControlReport.put("toolCallCount", probe.toolCallCount());
      positiveControlReport.put("vectorCallCount", probe.vectorCallCount());
      positiveControlReport.put("domainMeterDiffKeysSample", meterDiffCtrl.keySet().stream().limit(5).toList());
    } finally {
      probe.setActive(false);
      ctrlServer.stop(0);
    }

    // 2. 初始化用户会话并运行一条真实 MOCK 任务至终态
    MockHttpSession session = initializeAndLoginSession();
    Path repo = prepareGitWorkspaceFixture();
    String wsRes =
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
    String workspaceId = json.readTree(wsRes).get("id").asText();

    var taskReq =
        CreateTaskRequest.builder()
            .goal("A0 只读零副作用探针基准任务")
            .scenario(Scenario.NORMAL.code())
            .modelMode(ModelMode.MOCK.code())
            .workspace(workspaceId, null)
            .fileScopes(List.of("shipping.js"))
            .writeEnabled(false)
            .entryKind(TaskEntryKind.TEST)
            .acceptanceCriteria(List.of("进入终态后只读接口不得产生副作用"))
            .maxCostMicros(10_000L)
            .build();

    String createTaskRes =
        mvc.perform(
                post("/api/tasks")
                    .session(session)
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsString(taskReq)))
            .andExpect(status().isOk())
            .andReturn()
            .getResponse()
            .getContentAsString();
    String runId = json.readTree(createTaskRes).get("runId").asText();

    RunStatus status = waitForTerminalStatus(runId, 15_000L);
    assertFalse(status.canCancel(), "基准运行应进入终态，实际为：" + status);
    // 等待异步统计/事件刷盘彻底归于平静
    Thread.sleep(300L);

    // 获取执行视图首节点与首条交接边（此步不计入只读遍历窗口）
    JsonNode viewTree =
        json.readTree(
            mvc.perform(get("/api/runs/{id}/execution-view", runId).session(session))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    String firstNodeId = null;
    if (viewTree.has("nodes") && viewTree.get("nodes").isArray() && !viewTree.get("nodes").isEmpty()) {
      firstNodeId = viewTree.get("nodes").get(0).path("id").asText(null);
    }
    String fromNodeId = null;
    String toNodeId = null;
    if (viewTree.has("edges") && viewTree.get("edges").isArray() && !viewTree.get("edges").isEmpty()) {
      JsonNode edge = viewTree.get("edges").get(0);
      fromNodeId = edge.path("fromNodeId").asText(null);
      toNodeId = edge.path("toNodeId").asText(null);
    }

    // 预探测 Reader 首条动作与结构化记录锚点（不计入只读遍历窗口）
    String readerActionId = null;
    String readerRecordId = null;
    Integer readerRecordRev = null;
    String readerBlockId = null;
    JsonNode readerActions =
        json.readTree(
            mvc.perform(get("/api/runs/{id}/reader/actions", runId).param("limit", "20").session(session))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    if (readerActions.path("items").isArray() && !readerActions.get("items").isEmpty()) {
      readerActionId = readerActions.get("items").get(0).path("actionId").asText(null);
      if (readerActionId != null) {
        JsonNode readerDetail =
            json.readTree(
                mvc.perform(
                        get("/api/runs/{id}/reader/actions/{aid}", runId, readerActionId)
                            .session(session))
                    .andExpect(status().isOk())
                    .andReturn()
                    .getResponse()
                    .getContentAsString());
        if (readerDetail.path("records").isArray() && !readerDetail.get("records").isEmpty()) {
          JsonNode rec = readerDetail.get("records").get(0);
          readerRecordId = rec.path("recordId").asText(null);
          readerRecordRev = rec.path("revision").asInt(1);
          if (rec.path("blocks").isArray() && !rec.get("blocks").isEmpty()) {
            readerBlockId = rec.get("blocks").get(0).path("blockId").asText(null);
          }
        }
      }
    }

    // 3. 只读遍历窗口
    List<String> endpoints = new ArrayList<>();
    endpoints.add("/api/tasks");
    endpoints.add("/api/overview");
    endpoints.add("/api/entry-policies");
    endpoints.add("/api/lessons");
    endpoints.add("/api/mechanisms");
    endpoints.add("/api/runs/" + runId + "?includeEvents=true");
    endpoints.add("/api/runs/" + runId + "/execution-view");
    if (firstNodeId != null) {
      endpoints.add("/api/runs/" + runId + "/execution-view/nodes/" + firstNodeId);
    }
    if (fromNodeId != null && toNodeId != null) {
      endpoints.add("/api/runs/" + runId + "/execution-view/handoff-edges/" + fromNodeId + "/" + toNodeId);
    }
    endpoints.add("/api/runs/" + runId + "/timeline");
    endpoints.add("/api/runs/" + runId + "/checkpoints");
    endpoints.add("/api/runs/" + runId + "/architecture-xray");
    endpoints.add("/api/runs/" + runId + "/trace-export?format=glassbox");
    endpoints.add("/api/runs/" + runId + "/trace-export?format=otel");
    endpoints.add("/api/runs/" + runId + "/skills");
    endpoints.add("/api/runs/" + runId + "/memory-load");
    endpoints.add("/api/runs/" + runId + "/agent-sessions");
    endpoints.add("/api/runs/" + runId + "/tool-grants");
    endpoints.add("/api/runs/" + runId + "/debug-control");
    endpoints.add("/api/runs/" + runId + "/handover");
    endpoints.add("/api/runs/" + runId + "/agent-metrics");
    endpoints.add("/api/runs/" + runId + "/delivery");
    endpoints.add("/api/runs/" + runId + "/delivery/files?path=shipping.js");
    endpoints.add("/api/runs/" + runId + "/reader");
    endpoints.add("/api/runs/" + runId + "/reader/actions");
    endpoints.add("/api/runs/" + runId + "/reader/mechanisms");
    if (readerActionId != null) {
      endpoints.add("/api/runs/" + runId + "/reader/actions/" + readerActionId);
    }
    if (readerRecordId != null && readerRecordRev != null) {
      endpoints.add(
          "/api/runs/" + runId + "/reader/records/" + readerRecordId + "?revision=" + readerRecordRev);
      endpoints.add(
          "/api/runs/"
              + runId
              + "/reader/records/"
              + readerRecordId
              + "/content?revision="
              + readerRecordRev);
    }

    Path configuredWorkspaceRoot =
        Path.of(System.getProperty("java.io.tmpdir"), "agent-workbench-a0-probe");
    var repoFsBefore = snapshotDirectory(repo);
    var wsRootFsBefore = snapshotDirectory(configuredWorkspaceRoot);
    var dataFsBefore = snapshotDirectory(Path.of("data"));
    var metersBeforeRead = snapshotMeters(meters);
    Map<String, Object> sessionAttrsBefore = snapshotSessionAttributes(session);
    String sessionIdBefore = session.getId();

    probe.reset();
    probe.setActive(true);
    List<Map<String, Object>> traversedResults = new ArrayList<>();
    List<String> setCookieHeaders = new ArrayList<>();
    try {
      for (String endpoint : endpoints) {
        MvcResult result = mvc.perform(get(endpoint).session(session)).andReturn();
        int httpStatus = result.getResponse().getStatus();
        boolean allowedDenialOnUndeliveredFile =
            endpoint.contains("/delivery/files")
                && (httpStatus == 400 || httpStatus == 403 || httpStatus == 404);
        assertTrue(
            httpStatus == 200 || allowedDenialOnUndeliveredFile,
            "只读端点状态异常：" + endpoint + " status=" + httpStatus);
        var cookies = result.getResponse().getHeaders("Set-Cookie");
        if (!cookies.isEmpty()) setCookieHeaders.add(endpoint + " -> " + cookies);
        traversedResults.add(
            Map.of(
                "endpoint",
                endpoint,
                "status",
                httpStatus,
                "responseBytes",
                result.getResponse().getContentAsByteArray().length));
      }
      if (readerRecordId != null && readerRecordRev != null && readerBlockId != null) {
        String relationsEndpoint = "/api/runs/" + runId + "/reader/relations";
        MvcResult relRes =
            mvc.perform(
                    post(relationsEndpoint)
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            json.writeValueAsString(
                                Map.of(
                                    "anchor",
                                    Map.of(
                                        "recordId",
                                        readerRecordId,
                                        "revision",
                                        readerRecordRev,
                                        "blockId",
                                        readerBlockId),
                                    "direction",
                                    "BOTH"))))
                .andReturn();
        int relStatus = relRes.getResponse().getStatus();
        assertEquals(200, relStatus, "Reader 关联只读查询 POST 端点状态异常：" + relStatus);
        var relCookies = relRes.getResponse().getHeaders("Set-Cookie");
        if (!relCookies.isEmpty()) setCookieHeaders.add(relationsEndpoint + " -> " + relCookies);
        traversedResults.add(
            Map.of(
                "endpoint",
                "POST " + relationsEndpoint,
                "status",
                relStatus,
                "responseBytes",
                relRes.getResponse().getContentAsByteArray().length));

        String searchEndpoint = "/api/runs/" + runId + "/reader/search";
        MvcResult searchRes =
            mvc.perform(
                    post(searchEndpoint)
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            json.writeValueAsString(
                                Map.of(
                                    "recordId",
                                    readerRecordId,
                                    "revision",
                                    readerRecordRev,
                                    "literal",
                                    "shipping"))))
                .andReturn();
        assertEquals(200, searchRes.getResponse().getStatus());
        traversedResults.add(
            Map.of(
                "endpoint",
                "POST " + searchEndpoint,
                "status",
                searchRes.getResponse().getStatus(),
                "responseBytes",
                searchRes.getResponse().getContentAsByteArray().length));
      }

      if (readerActionId != null) {
        String compareEndpoint = "/api/runs/" + runId + "/reader/compare";
        MvcResult cmpRes =
            mvc.perform(
                    post(compareEndpoint)
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            json.writeValueAsString(
                                Map.of(
                                    "left",
                                    Map.of("actionId", readerActionId),
                                    "right",
                                    Map.of("actionId", readerActionId)))))
                .andReturn();
        assertEquals(200, cmpRes.getResponse().getStatus());
        traversedResults.add(
            Map.of(
                "endpoint",
                "POST " + compareEndpoint,
                "status",
                cmpRes.getResponse().getStatus(),
                "responseBytes",
                cmpRes.getResponse().getContentAsByteArray().length));

        String expEndpoint = "/api/runs/" + runId + "/reader/experiments";
        MvcResult expRes =
            mvc.perform(
                    post(expEndpoint)
                        .session(session)
                        .with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(
                            json.writeValueAsString(
                                Map.of(
                                    "actionId",
                                    readerActionId,
                                    "actionRevision",
                                    1,
                                    "ruleVersion",
                                    "assembly-v1",
                                    "kind",
                                    "E02",
                                    "change",
                                    "REMOVE_WRITE_GRANT"))))
                .andReturn();
        int expStatus = expRes.getResponse().getStatus();
        assertTrue(expStatus == 200 || expStatus == 422, "推演只读接口返回非预期状态: " + expStatus);
        traversedResults.add(
            Map.of(
                "endpoint",
                "POST " + expEndpoint,
                "status",
                expStatus,
                "responseBytes",
                expRes.getResponse().getContentAsByteArray().length));
      }

      String ctrlPreviewEndpoint = "/api/runs/" + runId + "/reader/commands/control";
      MvcResult ctrlPreviewRes =
          mvc.perform(
                  post(ctrlPreviewEndpoint)
                      .session(session)
                      .with(csrf())
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          json.writeValueAsString(
                              Map.of("action", "CANCEL", "previewOnly", true))))
              .andReturn();
      assertEquals(200, ctrlPreviewRes.getResponse().getStatus());
      traversedResults.add(
          Map.of(
              "endpoint",
              "POST " + ctrlPreviewEndpoint + "?previewOnly=true",
              "status",
              ctrlPreviewRes.getResponse().getStatus(),
              "responseBytes",
              ctrlPreviewRes.getResponse().getContentAsByteArray().length));
    } finally {
      probe.setActive(false);
    }

    var repoFsDiff = diffSnapshots(repoFsBefore, snapshotDirectory(repo));
    var wsRootFsDiff = diffSnapshots(wsRootFsBefore, snapshotDirectory(configuredWorkspaceRoot));
    var dataFsDiff = diffSnapshots(dataFsBefore, snapshotDirectory(Path.of("data")));
    var meterDiffAfterRead = diffMeters(metersBeforeRead, snapshotMeters(meters));
    Map<String, Object> sessionAttrsAfter = snapshotSessionAttributes(session);

    // 区分 Spring/JVM 自动运行时指标与领域/业务遥测指标增量
    Map<String, Double> domainTelemetryDiff = filterDomainMeters(meterDiffAfterRead);

    assertEquals(0, probe.sqlWriteCount(), "只读路径不得产生 SQL DML：" + probe.sqlWriteStatements());
    assertEquals(0, probe.sessionEventCount(), "只读路径不得产生会话创建/属性变更：" + probe.sessionEvents());
    assertEquals(sessionIdBefore, session.getId(), "只读路径不得续期或替换 Session ID");
    assertEquals(sessionAttrsBefore, sessionAttrsAfter, "只读路径不得改动 HttpSession 属性");
    assertTrue(setCookieHeaders.isEmpty(), "只读路径不得下发 Set-Cookie：" + setCookieHeaders);
    assertTrue(repoFsDiff.isEmpty(), "只读路径不得修改工作区仓库文件：" + repoFsDiff);
    assertTrue(wsRootFsDiff.isEmpty(), "只读路径不得修改应用工作区目录：" + wsRootFsDiff);
    assertTrue(dataFsDiff.isEmpty(), "只读路径不得修改本地 data 目录：" + dataFsDiff);
    assertTrue(probe.outboundUris().isEmpty(), "只读路径不得产生出站 HTTP：" + probe.outboundUris());
    assertEquals(0, probe.modelStreamCount(), "只读路径不得调用模型：" + probe.modelCalls());
    assertEquals(0, probe.vectorCallCount(), "只读路径不得触发向量库或嵌入调用");
    assertEquals(0, probe.toolCallCount(), "只读路径不得执行任何工具：" + probe.toolCalls());
    assertTrue(domainTelemetryDiff.isEmpty(), "只读路径不得改动领域遥测指标：" + domainTelemetryDiff);

    // 4. 真实写路径对照（与只读窗口隔离）：调用控制面写接口确认 DML 探测生效
    probe.reset();
    probe.setActive(true);
    try {
      mvc.perform(
              put("/api/runs/{id}/debug-control", runId)
                  .session(session)
                  .with(csrf())
                  .contentType(MediaType.APPLICATION_JSON)
                  .content("{\"executionMode\":\"AUTO\",\"breakpoints\":[]}"))
          .andExpect(status().isOk());
    } finally {
      probe.setActive(false);
    }
    assertTrue(probe.sqlWriteCount() > 0, "真实写路径应产生可观测的 SQL 写副作用");

    // 5. 在被测仓库、工作区与数据库之外写独立 JSON 探针报告
    Map<String, Object> report = new LinkedHashMap<>();
    report.put("generatedAt", Instant.now().toString());
    report.put("runId", runId);
    report.put("terminalStatus", status.name());
    report.put("positiveControl", positiveControlReport);
    report.put("readTraversalEndpointCount", endpoints.size());
    report.put("readTraversalResults", traversedResults);
    Map<String, Object> readWindowObservations = new LinkedHashMap<>();
    readWindowObservations.put("sqlWriteCount", 0);
    readWindowObservations.put("sessionEventCount", 0);
    readWindowObservations.put("setCookieCount", setCookieHeaders.size());
    readWindowObservations.put("accessLogDbWrites", probe.accessLogWriteCount());
    readWindowObservations.put(
        "diskDiffCount", repoFsDiff.size() + wsRootFsDiff.size() + dataFsDiff.size());
    readWindowObservations.put("outboundHttpCount", 0);
    readWindowObservations.put("modelStreamCount", 0);
    readWindowObservations.put("vectorCallCount", 0);
    readWindowObservations.put("toolCallCount", 0);
    readWindowObservations.put("domainTelemetryDiffCount", domainTelemetryDiff.size());
    readWindowObservations.put(
        "runtimeInfrastructureMeterDiffCount", meterDiffAfterRead.size() - domainTelemetryDiff.size());
    readWindowObservations.put(
        "httpServerRequestsMeterKeys",
        meterDiffAfterRead.keySet().stream()
            .filter(k -> k.startsWith("http.server.requests"))
            .toList());
    report.put("readWindowObservations", readWindowObservations);
    report.put("mutationControlSqlWriteCount", probe.sqlWriteCount());

    Path reportPath =
        Path.of(System.getProperty("java.io.tmpdir"), "insideagent-a0-side-effect-probe-report.json");
    var prettyJson = json.copy().enable(SerializationFeature.INDENT_OUTPUT);
    Files.writeString(reportPath, prettyJson.writeValueAsString(report), StandardCharsets.UTF_8);
    assertTrue(Files.isRegularFile(reportPath) && Files.size(reportPath) > 0);
  }

  private MockHttpSession initializeAndLoginSession() throws Exception {
    String username = "a0probe-" + UUID.randomUUID().toString().substring(0, 8);
    String password = "ProbePass!123456";
    // 检查认证是否已初始化，若尚未初始化则先初始化，否则尝试或确保登录
    var authStatus =
        json.readTree(
            mvc.perform(get("/api/auth/status"))
                .andExpect(status().isOk())
                .andReturn()
                .getResponse()
                .getContentAsString());
    if (!authStatus.path("initialized").asBoolean(false)) {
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
                              "A0 Probe",
                              "claimLegacyHistory",
                              false))))
          .andExpect(status().isOk());
    }
    MvcResult login =
        mvc.perform(
                post("/api/auth/login")
                    .with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) login.getRequest().getSession(false);
  }

  private Path prepareGitWorkspaceFixture() throws Exception {
    Path repo = Files.createDirectory(temp.resolve("probe-repo-" + UUID.randomUUID()));
    git(repo, "init", "-b", "main");
    git(repo, "config", "user.email", "probe@example.invalid");
    git(repo, "config", "user.name", "Probe");
    Files.writeString(
        repo.resolve("shipping.js"),
        "export function shippingCost(total) { return total >= 100 ? 0 : 10; }\n",
        StandardCharsets.UTF_8);
    git(repo, "add", ".");
    git(repo, "commit", "-m", "fixture");
    return repo;
  }

  private static void git(Path dir, String... args) throws Exception {
    var cmd = new ArrayList<String>(List.of("git", "-C", dir.toString()));
    cmd.addAll(List.of(args));
    var p = new ProcessBuilder(cmd).redirectErrorStream(true).start();
    String out = new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, p.waitFor(), out);
  }

  private RunStatus waitForTerminalStatus(String runId, long timeoutMs) throws InterruptedException {
    long deadline = System.currentTimeMillis() + timeoutMs;
    RunStatus status = RunStatus.PENDING;
    while (System.currentTimeMillis() < deadline) {
      status = runStateStore.runSnapshot(runId).status();
      if (!status.canCancel() && status != RunStatus.PENDING) return status;
      Thread.sleep(50L);
    }
    return status;
  }

  private static Map<String, Object> snapshotSessionAttributes(MockHttpSession session) {
    var result = new TreeMap<String, Object>();
    var names = Collections.list(session.getAttributeNames());
    for (String name : names) {
      result.put(name, String.valueOf(session.getAttribute(name)));
    }
    return result;
  }

  private static Map<String, String> snapshotDirectory(Path root) throws IOException {
    var map = new TreeMap<String, String>();
    if (root == null || !Files.exists(root)) return map;
    try (var walk = Files.walk(root)) {
      for (Path p : walk.filter(Files::isRegularFile).toList()) {
        String rel = root.relativize(p).toString().replace('\\', '/');
        byte[] bytes = Files.readAllBytes(p);
        String digest = sha256(bytes);
        map.put(rel, bytes.length + ":" + digest);
      }
    }
    return map;
  }

  private static List<String> diffSnapshots(
      Map<String, String> before, Map<String, String> after) {
    var diffs = new ArrayList<String>();
    for (var e : after.entrySet()) {
      String prev = before.get(e.getKey());
      if (prev == null) diffs.add("ADDED:" + e.getKey());
      else if (!prev.equals(e.getValue())) diffs.add("MODIFIED:" + e.getKey());
    }
    for (var k : before.keySet()) {
      if (!after.containsKey(k)) diffs.add("DELETED:" + k);
    }
    return diffs;
  }

  private static Map<String, Double> snapshotMeters(MeterRegistry registry) {
    var snapshot = new TreeMap<String, Double>();
    for (Meter meter : registry.getMeters()) {
      String id = meter.getId().getName() + meter.getId().getTags();
      for (Measurement m : meter.measure()) {
        snapshot.put(id + ":" + m.getStatistic().name(), m.getValue());
      }
    }
    return snapshot;
  }

  private static Map<String, Double> diffDomainMeters(
      Map<String, Double> before, Map<String, Double> after) {
    return filterDomainMeters(diffMeters(before, after));
  }

  private static Map<String, Double> filterDomainMeters(Map<String, Double> diffs) {
    var domain = new TreeMap<String, Double>();
    diffs.forEach(
        (k, v) -> {
          if (!isRuntimeInfrastructureMeter(k)) domain.put(k, v);
        });
    return domain;
  }

  private static boolean isRuntimeInfrastructureMeter(String meterKey) {
    return meterKey.startsWith("http.server.requests")
        || meterKey.startsWith("spring.security.")
        || meterKey.startsWith("spring.data.repository.invocations")
        || meterKey.startsWith("hikaricp.")
        || meterKey.startsWith("jdbc.")
        || meterKey.startsWith("jvm.")
        || meterKey.startsWith("process.")
        || meterKey.startsWith("system.")
        || meterKey.startsWith("disk.")
        || meterKey.startsWith("executor.")
        || meterKey.startsWith("tomcat.");
  }

  private static Map<String, Double> diffMeters(
      Map<String, Double> before, Map<String, Double> after) {
    var diffs = new TreeMap<String, Double>();
    for (var e : after.entrySet()) {
      double prev = before.getOrDefault(e.getKey(), 0.0);
      if (Double.compare(prev, e.getValue()) != 0) diffs.put(e.getKey(), e.getValue() - prev);
    }
    return diffs;
  }

  private static String sha256(byte[] data) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  static final class ProbeState {
    private static final Pattern SQL_WRITE =
        Pattern.compile(
            "^\\s*(?:INSERT|UPDATE|DELETE|MERGE|REPLACE|CREATE|ALTER|DROP|TRUNCATE|CALL)\\b",
            Pattern.CASE_INSENSITIVE);
    private final AtomicBoolean active = new AtomicBoolean(false);
    private final List<String> sqlWriteStatements = new CopyOnWriteArrayList<>();
    private final List<String> accessLogWrites = new CopyOnWriteArrayList<>();
    private final List<String> sessionEvents = new CopyOnWriteArrayList<>();
    private final List<String> modelCalls = new CopyOnWriteArrayList<>();
    private final AtomicInteger modelFactoryCount = new AtomicInteger();
    private final List<String> vectorCalls = new CopyOnWriteArrayList<>();
    private final List<String> toolCalls = new CopyOnWriteArrayList<>();

    void setActive(boolean enabled) {
      HTTP_PROBE_ACTIVE.set(enabled);
      active.set(enabled);
    }

    void reset() {
      sqlWriteStatements.clear();
      accessLogWrites.clear();
      sessionEvents.clear();
      modelCalls.clear();
      modelFactoryCount.set(0);
      vectorCalls.clear();
      toolCalls.clear();
      OUTBOUND_URIS.clear();
    }

    boolean isActive() {
      return active.get();
    }

    void recordSql(String sql) {
      if (!active.get() || sql == null) return;
      String normalized = stripLeadingComments(sql);
      if (SQL_WRITE.matcher(normalized).find()) {
        sqlWriteStatements.add(normalized);
        String lower = normalized.toLowerCase(Locale.ROOT);
        if (lower.contains("audit") || lower.contains("access_log")) accessLogWrites.add(normalized);
      }
    }

    void recordWriteMethod(String hint) {
      if (!active.get()) return;
      sqlWriteStatements.add(hint);
    }

    void recordSession(String event) {
      if (active.get()) sessionEvents.add(event);
    }

    void recordModelFactory(String name) {
      if (active.get()) modelFactoryCount.incrementAndGet();
    }

    void recordModelStream(String name) {
      if (active.get()) modelCalls.add(name);
    }

    void recordVector(String call) {
      if (active.get()) vectorCalls.add(call);
    }

    void recordTool(String name) {
      if (active.get()) toolCalls.add(name);
    }

    int sqlWriteCount() {
      return sqlWriteStatements.size();
    }

    List<String> sqlWriteStatements() {
      return List.copyOf(sqlWriteStatements);
    }

    int accessLogWriteCount() {
      return accessLogWrites.size();
    }

    int sessionEventCount() {
      return sessionEvents.size();
    }

    List<String> sessionEvents() {
      return List.copyOf(sessionEvents);
    }

    int modelFactoryCount() {
      return modelFactoryCount.get();
    }

    int modelStreamCount() {
      return modelCalls.size();
    }

    List<String> modelCalls() {
      return List.copyOf(modelCalls);
    }

    int vectorCallCount() {
      return vectorCalls.size();
    }

    int toolCallCount() {
      return toolCalls.size();
    }

    List<String> toolCalls() {
      return List.copyOf(toolCalls);
    }

    List<URI> outboundUris() {
      return List.copyOf(OUTBOUND_URIS);
    }

    private static String stripLeadingComments(String raw) {
      String s = raw.stripLeading();
      while (s.startsWith("/*") || s.startsWith("--")) {
        if (s.startsWith("/*")) {
          int end = s.indexOf("*/");
          if (end < 0) break;
          s = s.substring(end + 2).stripLeading();
        } else {
          int end = s.indexOf('\n');
          if (end < 0) return "";
          s = s.substring(end + 1).stripLeading();
        }
      }
      return s;
    }
  }

  @TestConfiguration
  static class ProbeConfig {
    @Bean
    ProbeState probeState() {
      return new ProbeState();
    }

    @Bean
    HttpSessionListener probeSessionListener(ProbeState probe) {
      return new HttpSessionListener() {
        @Override
        public void sessionCreated(HttpSessionEvent se) {
          probe.recordSession("sessionCreated:" + se.getSession().getId());
        }

        @Override
        public void sessionDestroyed(HttpSessionEvent se) {
          probe.recordSession("sessionDestroyed:" + se.getSession().getId());
        }
      };
    }

    @Bean
    HttpSessionAttributeListener probeSessionAttributeListener(ProbeState probe) {
      return new HttpSessionAttributeListener() {
        @Override
        public void attributeAdded(HttpSessionBindingEvent event) {
          probe.recordSession("attrAdded:" + event.getName());
        }

        @Override
        public void attributeRemoved(HttpSessionBindingEvent event) {
          probe.recordSession("attrRemoved:" + event.getName());
        }

        @Override
        public void attributeReplaced(HttpSessionBindingEvent event) {
          probe.recordSession("attrReplaced:" + event.getName());
        }
      };
    }

    @Bean
    static BeanPostProcessor probeBeanPostProcessor(ProbeState probe) {
      return new BeanPostProcessor() {
        @Override
        public Object postProcessAfterInitialization(Object bean, String beanName)
            throws BeansException {
          if (bean instanceof DataSource ds) return wrapDataSource(ds, probe);
          if (bean instanceof AgentModelProvider provider) return wrapModelProvider(provider, probe);
          if (bean instanceof AgentToolProvider toolProvider)
            return wrapToolProvider(toolProvider, probe);
          if (bean instanceof MemoryVectorIndex idx) return wrapInterface(idx, MemoryVectorIndex.class, probe);
          if (bean instanceof KnowledgeVectorIndex idx)
            return wrapInterface(idx, KnowledgeVectorIndex.class, probe);
          if (bean instanceof MemoryEmbeddingProvider emb)
            return wrapInterface(emb, MemoryEmbeddingProvider.class, probe);
          return bean;
        }
      };
    }

    private static DataSource wrapDataSource(DataSource target, ProbeState probe) {
      return (DataSource)
          Proxy.newProxyInstance(
              DataSource.class.getClassLoader(),
              new Class<?>[] {DataSource.class},
              (proxy, method, args) -> {
                Object res = method.invoke(target, args);
                if (res instanceof Connection conn) return wrapConnection(conn, probe);
                return res;
              });
    }

    private static Connection wrapConnection(Connection target, ProbeState probe) {
      return (Connection)
          Proxy.newProxyInstance(
              Connection.class.getClassLoader(),
              new Class<?>[] {Connection.class},
              (proxy, method, args) -> {
                Object res = method.invoke(target, args);
                String name = method.getName();
                if (res instanceof CallableStatement cs) {
                  String sql = args != null && args.length > 0 && args[0] instanceof String s ? s : null;
                  return wrapStatement(cs, CallableStatement.class, sql, probe);
                }
                if (res instanceof PreparedStatement ps) {
                  String sql = args != null && args.length > 0 && args[0] instanceof String s ? s : null;
                  return wrapStatement(ps, PreparedStatement.class, sql, probe);
                }
                if (res instanceof Statement st && "createStatement".equals(name)) {
                  return wrapStatement(st, Statement.class, null, probe);
                }
                return res;
              });
    }

    private static <T extends Statement> T wrapStatement(
        T target, Class<T> iface, String preparedSql, ProbeState probe) {
      return iface.cast(
          Proxy.newProxyInstance(
              iface.getClassLoader(),
              new Class<?>[] {iface},
              (proxy, method, args) -> {
                String name = method.getName();
                if (name.startsWith("execute") || "addBatch".equals(name)) {
                  String argSql =
                      args != null && args.length > 0 && args[0] instanceof String s ? s : null;
                  String effectiveSql = argSql != null ? argSql : preparedSql;
                  if (effectiveSql != null) {
                    probe.recordSql(effectiveSql);
                  } else if (name.contains("Update") || name.contains("Batch")) {
                    probe.recordWriteMethod(name);
                  }
                }
                return method.invoke(target, args);
              }));
    }

    private static AgentModelProvider wrapModelProvider(
        AgentModelProvider target, ProbeState probe) {
      return new AgentModelProvider() {
        @Override
        public ModelMode mode() {
          return target.mode();
        }

        @Override
        public int configurationVersion() {
          return target.configurationVersion();
        }

        @Override
        public ModelClient create(
            dev.workbench.framework.agent.execution.AgentExecutionRequest request) {
          probe.recordModelFactory(target.mode().name());
          ModelClient inner = target.create(request);
          Object nativeObj = inner.nativeClient();
          Object wrappedNative =
              nativeObj instanceof Model nativeModel
                  ? Proxy.newProxyInstance(
                      Model.class.getClassLoader(),
                      new Class<?>[] {Model.class},
                      (p, m, a) -> {
                        if ("stream".equals(m.getName())) probe.recordModelStream(inner.modelName());
                        return m.invoke(nativeModel, a);
                      })
                  : nativeObj;
          return new ModelClient() {
            @Override
            public String modelName() {
              return inner.modelName();
            }

            @Override
            public Object nativeClient() {
              return wrappedNative;
            }

            @Override
            public boolean supportsNativeStructuredOutput() {
              return inner.supportsNativeStructuredOutput();
            }

            @Override
            public boolean supportsNativeStructuredOutputWithTools() {
              return inner.supportsNativeStructuredOutputWithTools();
            }

            @Override
            public int contextWindowSize() {
              return inner.contextWindowSize();
            }
          };
        }

        @Override
        public boolean isRateLimitRejection(Throwable error) {
          return target.isRateLimitRejection(error);
        }
      };
    }

    private static AgentToolProvider wrapToolProvider(
        AgentToolProvider target, ProbeState probe) {
      return new AgentToolProvider() {
        @Override
        public dev.workbench.domain.ToolKind kind() {
          return target.kind();
        }

        @Override
        public int contractVersion(int authorizedFileCount) {
          return target.contractVersion(authorizedFileCount);
        }

        @Override
        public ToolSpecification<?> create(Scope scope) {
          return wrapToolSpec(target.create(scope), probe);
        }

        private <T> ToolSpecification<T> wrapToolSpec(
            ToolSpecification<T> spec, ProbeState probe) {
          return new ToolSpecification<>(
              spec.name(),
              spec.description(),
              spec.parameters(),
              spec.fingerprintPrefix(),
              spec.startMessage(),
              spec.validate(),
              spec.scopeValidate(),
              (arguments, check) -> {
                probe.recordTool(spec.name());
                return spec.action().execute(arguments, check);
              },
              spec.summarize(),
              spec.resourceVersion());
        }
      };
    }

    private static <T> T wrapInterface(T target, Class<T> iface, ProbeState probe) {
      return iface.cast(
          Proxy.newProxyInstance(
              iface.getClassLoader(),
              new Class<?>[] {iface},
              (p, m, a) -> {
                if (m.getDeclaringClass() != Object.class) {
                  probe.recordVector(iface.getSimpleName() + "." + m.getName());
                }
                return m.invoke(target, a);
              }));
    }
  }
}
