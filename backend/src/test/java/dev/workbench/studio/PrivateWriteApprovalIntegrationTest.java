package dev.workbench.studio;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ModelMode;
import dev.workbench.framework.agent.execution.AgentExecutionRequest;
import dev.workbench.framework.model.AgentModelProvider;
import dev.workbench.framework.model.AgentModelRegistry;
import dev.workbench.framework.model.ModelClient;
import dev.workbench.infrastructure.agentscope.AgentScopeModelClient;
import dev.workbench.studio.BlueprintModels.Budget;
import dev.workbench.studio.BlueprintModels.Draft;
import dev.workbench.studio.BlueprintModels.Edge;
import dev.workbench.studio.BlueprintModels.HandoffContract;
import dev.workbench.studio.BlueprintModels.LaunchRequest;
import dev.workbench.studio.BlueprintModels.Node;
import dev.workbench.studio.BlueprintModels.PublishRequest;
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
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;

/**
 * 私有 CODER 只挂私有 WRITE（内置仅 READ）写入闭环：批准恰写一次、拒绝写 0 次。
 *
 * <p>模型只调用装配清单里真实存在的 {@code write_private_*}，不绕过网关、审批与路径模式。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:private_write_approval;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-private-write"
    })
@Import(PrivateWriteApprovalIntegrationTest.StubModel.class)
class PrivateWriteApprovalIntegrationTest {
  private static final ObjectMapper JSON = new ObjectMapper();
  private static final java.util.concurrent.atomic.AtomicReference<String> EXPECTED_SHA =
      new java.util.concurrent.atomic.AtomicReference<>("");
  private static final java.util.concurrent.atomic.AtomicReference<String> TARGET_PATH =
      new java.util.concurrent.atomic.AtomicReference<>("a.txt");
  private static final java.util.Map<String, String> SHA_BY_PATH =
      new java.util.concurrent.ConcurrentHashMap<>();
  private static volatile boolean multiFile;
  private static String toolConfig(String pattern) {
    return "{\"allowedPathPatterns\":[\"" + pattern + "\"]}";
  }

  @TestConfiguration
  static class StubModel {
    @Bean
    @Primary
    AgentModelRegistry writeToolRegistry() {
      return new AgentModelRegistry(
          List.of(
              new AgentModelProvider() {
                @Override
                public ModelMode mode() {
                  return ModelMode.MOCK;
                }

                @Override
                public ModelClient create(AgentExecutionRequest request) {
                  return new AgentScopeModelClient(new WriteToolCallModel());
                }
              }));
    }
  }

  /** 只发出一次私有写调用；参数按单文件写入工具的 schema（expectedSha256 + content）。 */
  private static final class WriteToolCallModel implements Model {
    private final AtomicBoolean called = new AtomicBoolean();

    @Override
    public String getModelName() {
      return "private-write-stub";
    }

    @Override
    public int getContextWindowSize() {
      return 0;
    }

    @Override
    public reactor.core.publisher.Flux<ChatResponse> stream(
        List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
      boolean toolResultSeen =
          messages.stream()
              .flatMap(message -> message.getContent().stream())
              .anyMatch(block -> block instanceof ToolResultBlock);
      if (toolResultSeen || called.getAndSet(true)) {
        return reactor.core.publisher.Flux.just(text("写入调用结束"));
      }
      var tool =
          tools.stream()
              .filter(schema -> schema.getName().startsWith("write_private_"))
              .findFirst()
              .orElse(null);
      if (tool == null) return reactor.core.publisher.Flux.just(text("没有可用的私有写工具"));
      java.util.Map<String, Object> input = new java.util.LinkedHashMap<>();
      if (multiFile) {
        input.put("path", TARGET_PATH.get());
        input.put("expectedSha256", SHA_BY_PATH.getOrDefault(TARGET_PATH.get(), ""));
      } else {
        input.put("expectedSha256", EXPECTED_SHA.get());
      }
      input.put("content", "updated by private write\n");
      try {
        return reactor.core.publisher.Flux.just(
            ChatResponse.builder()
                .content(
                    List.of(
                        ToolUseBlock.builder()
                            .id("private-write-" + java.util.UUID.randomUUID())
                            .name(tool.getName())
                            .input(input)
                            .content(JSON.writeValueAsString(input))
                            .build()))
                .build());
      } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
        return reactor.core.publisher.Flux.just(text("参数序列化失败"));
      }
    }

    /** 从读取工具回填的摘要里取当前版本；缺省为空串会让网关按版本冲突拒绝，不会误写。 */
    private String expectedSha(List<Msg> messages) {
      for (Msg message : messages) {
        for (var block : message.getContent()) {
          String text = block.toString();
          int marker = text.indexOf("sha256=");
          if (marker >= 0 && text.length() >= marker + 71) {
            return text.substring(marker + 7, marker + 71);
          }
        }
      }
      return "";
    }

    private ChatResponse text(String value) {
      return ChatResponse.builder().content(List.of(TextBlock.builder().text(value).build())).build();
    }
  }

  @org.junit.jupiter.api.BeforeEach
  void resetModelTarget() {
    multiFile = false;
    TARGET_PATH.set("a.txt");
    SHA_BY_PATH.clear();
  }

  @Autowired private BlueprintService blueprints;
  @Autowired private BlueprintLaunchService launches;
  @Autowired private WorkspaceService workspaces;
  @Autowired private RunRecordService runs;
  @Autowired private dev.workbench.privateagent.PrivateComponentService components;
  @Autowired private dev.workbench.privateagent.PrivateToolConfigService tools;
  @Autowired private dev.workbench.tool.ToolApprovalService approvals;

  private static LaunchRequest request(String ws, String key) {
    return new LaunchRequest(ws, "目标", "mock", null, key, List.of(), List.of());
  }

  private String workspace(String... files) {
    return workspaces
        .createIdeaWorkspace(
            files.length == 0
                ? List.of("index.html", "app.js", "a.txt")
                : java.util.Arrays.asList(files))
        .id();
  }

  private String blueprint(String pattern) {
    return blueprint(pattern, List.of("a.txt"), List.of("a.txt"));
  }

  private String blueprint(String pattern, List<String> readPaths, List<String> writePaths) {
    var tool =
        components.publishTool(
            components
                .createTool(
                    new dev.workbench.privateagent.PrivateComponentModels.ToolRequest(
                        "私有写入", "受限写入", "WRITE", List.of(".txt"), "v2", "HIGH",
                        toolConfig(pattern), null, null))
                .id());
    int version = tools.toolVersions(tool.id()).getFirst().currentVersion();
    var agent =
        components.publishAgent(
            components
                .createAgent(
                    new dev.workbench.privateagent.PrivateComponentModels.AgentRequest(
                        "写入 Coder", "只写 a.txt", "按目标写入", "返回写入路径", "CODER", true,
                        "mock", List.of(),
                        List.of(
                            new dev.workbench.privateagent.PrivateComponentModels.ComponentRef(
                                tool.id(), version)),
                        "FIXED", "private-agent-v2", List.of(), List.of(),
                        new dev.workbench.privateagent.PrivateComponentModels.BudgetSpec(2, 2),
                        java.util.Map.of()))
                .id());
    var write =
        new Node(
            "write", "实现", "WORKER", "private", "pa-" + agent.id(), 1,
            readPaths, writePaths, List.of(), new Budget(2, 2), null, false, 0, 0);
    var review =
        new Node(
            "review", "审查", "REVIEWER", "reviewer", "builtin-reviewer", null,
            List.of(), List.of(), List.of(), new Budget(2, 2), null, false, 0, 0);
    var created =
        blueprints.create(
            new Draft(
                "私有写入蓝图", "集成测试", "WORKSPACE_WRITE_AUTHORIZED", 1,
                List.of(write, review),
                List.of(new Edge("write", "review", new HandoffContract(List.of(), "复核"), false)),
                List.of()));
    return blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
  }

  @Autowired dev.workbench.store.GlassboxTraceStore glassbox;

  private dev.workbench.tool.ToolApprovalService.ApprovalView awaitPending(String runId)
      throws InterruptedException {
    for (int attempt = 0; attempt < 200; attempt++) {
      var pending =
          approvals.list(runId).stream()
              .filter(view -> "PENDING".equals(view.status()))
              .findFirst();
      if (pending.isPresent()) return pending.get();
      Thread.sleep(100);
    }
    throw new AssertionError("私有写未进入审批暂停");
  }

  private void awaitTerminal(String runId) throws InterruptedException {
    for (int attempt = 0; attempt < 300; attempt++) {
      String status = String.valueOf(runs.run(runId).get("STATUS"));
      if (java.util.Set.of("COMPLETED", "FAILED", "LIMITED", "CANCELLED", "BLOCKED").contains(status))
        return;
      Thread.sleep(100);
    }
  }

  private long successfulWrites(String runId) {
    return runs.tools(runId).stream()
        .filter(tool -> "COMPLETED".equals(tool.get("STATUS")))
        .count();
  }

  @Test
  void approveWritesExactlyOnce() throws Exception {
    String ws = workspace();
    EXPECTED_SHA.set(workspaces.read(ws, "a.txt").sha256());
    var launched = launches.launch(blueprint("a.txt"), 1, request(ws, "private-write-approve"));
    assertNotNull(launched.runId());
    var approval = awaitPending(launched.runId());
    approvals.decide(
        launched.runId(),
        approval.id(),
        dev.workbench.framework.tool.ToolApprovalAction.APPROVE,
        null,
        null);
    awaitTerminal(launched.runId());
    assertEquals(1, successfulWrites(launched.runId()), "批准后必须恰有一条成功写证据：" + runs.tools(launched.runId()));
    assertEquals(
        "updated by private write\n",
        workspaces.read(ws, "a.txt").content(),
        "批准后必须恰好写入一次");
  }

  @Test
  void rejectWritesNothing() throws Exception {
    String ws = workspace();
    String original = workspaces.read(ws, "a.txt").content();
    EXPECTED_SHA.set(workspaces.read(ws, "a.txt").sha256());
    var launched = launches.launch(blueprint("a.txt"), 1, request(ws, "private-write-reject"));
    var approval = awaitPending(launched.runId());
    approvals.decide(
        launched.runId(),
        approval.id(),
        dev.workbench.framework.tool.ToolApprovalAction.REJECT,
        null,
        "用户拒绝本次写入");
    awaitTerminal(launched.runId());
    assertEquals(0, successfulWrites(launched.runId()), "拒绝后不得有成功写证据");
    assertEquals(original, workspaces.read(ws, "a.txt").content(), "拒绝后文件不得变化");
    assertTrue(
        String.valueOf(runs.run(launched.runId()).get("STATUS")).matches("FAILED|LIMITED|BLOCKED"));
  }

  @Test
  void readOnlyFileCannotBeWritten() throws Exception {
    String ws = workspace("index.html", "app.js", "a.txt", "b.txt");
    String a = workspaces.read(ws, "a.txt").content();
    String b = workspaces.read(ws, "b.txt").content();
    var launched =
        launches.launch(
            blueprint("b.txt", List.of("a.txt", "b.txt"), List.of("a.txt")),
            1,
            request(ws, "private-write-readonly"));
    awaitTerminal(launched.runId());
    assertEquals(0, successfulWrites(launched.runId()), "只在读集的文件不得产生写证据");
    assertEquals(a, workspaces.read(ws, "a.txt").content());
    assertEquals(b, workspaces.read(ws, "b.txt").content());
  }

  @Test
  void patternMismatchRegistersNoWriteAndLeavesFile() throws Exception {
    String ws = workspace();
    String original = workspaces.read(ws, "a.txt").content();
    var launched = launches.launch(blueprint("b.txt"), 1, request(ws, "private-write-pattern"));
    awaitTerminal(launched.runId());
    assertEquals(0, successfulWrites(launched.runId()), "模式不匹配不得产生写证据");
    assertEquals(original, workspaces.read(ws, "a.txt").content(), "模式不匹配不得写入");
  }

  @Test
  void editedArgsToUnauthorizedPathWritesNothing() throws Exception {
    String ws = workspace("index.html", "app.js", "a.txt", "b.txt", "c.txt");
    String a = workspaces.read(ws, "a.txt").content();
    String b = workspaces.read(ws, "b.txt").content();
    String c = workspaces.read(ws, "c.txt").content();
    multiFile = true;
    TARGET_PATH.set("a.txt");
    SHA_BY_PATH.clear();
    SHA_BY_PATH.put("a.txt", workspaces.read(ws, "a.txt").sha256());
    SHA_BY_PATH.put("b.txt", workspaces.read(ws, "b.txt").sha256());
    var launched =
        launches.launch(
            blueprint("*.txt", List.of("a.txt", "b.txt"), List.of("a.txt", "b.txt")),
            1,
            request(ws, "private-write-edited-path"));
    var approval = awaitPending(launched.runId());
    String edited =
        "{\"path\":\"c.txt\",\"expectedSha256\":\""
            + workspaces.read(ws, "c.txt").sha256()
            + "\",\"content\":\"hijacked by edited args\\n\"}";
    var error =
        org.junit.jupiter.api.Assertions.assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                approvals.decide(
                    launched.runId(),
                    approval.id(),
                    dev.workbench.framework.tool.ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
                    edited,
                    "改参测试"));
    org.junit.jupiter.api.Assertions.assertEquals(
        "EDITED_ARGS_PRECHECK_DENIED", error.errorCode());
    org.junit.jupiter.api.Assertions.assertEquals("path", error.field());
    org.junit.jupiter.api.Assertions.assertEquals(
        "PENDING",
        approvals.list(launched.runId()).stream()
            .filter(view -> approval.id().equals(view.id()))
            .findFirst()
            .orElseThrow()
            .status(),
        "同步预检失败后审批单必须保持 PENDING，允许修改后重提或拒绝");
    approvals.decide(
        launched.runId(),
        approval.id(),
        dev.workbench.framework.tool.ToolApprovalAction.REJECT,
        null,
        "越权路径不可放行");
    awaitTerminal(launched.runId());
    assertEquals(0, successfulWrites(launched.runId()), "越权改参不得产生写证据");
    assertEquals(a, workspaces.read(ws, "a.txt").content());
    assertEquals(b, workspaces.read(ws, "b.txt").content());
    assertEquals(c, workspaces.read(ws, "c.txt").content());
  }

  @Test
  void externalChangeBetweenAcceptAndWakeIsRejectedByExecutionTimeCas() throws Exception {
    String ws = workspace();
    var original = workspaces.read(ws, "a.txt");
    EXPECTED_SHA.set(original.sha256());
    var launched = launches.launch(blueprint("a.txt"), 1, request(ws, "private-write-toctou"));
    var approval = awaitPending(launched.runId());
    String edited =
        "{\"expectedSha256\":\""
            + original.sha256()
            + "\",\"content\":\"edited by user\\n\"}";
    approvals.decide(
        launched.runId(),
        approval.id(),
        dev.workbench.framework.tool.ToolApprovalAction.APPROVE_WITH_EDITED_ARGS,
        edited,
        "改参受理");

    // 受理返回后、工作线程唤醒前，外部真实修改目标文件：执行期 CAS 必须拒绝覆盖。
    var external = "externally changed after acceptance\n";
    workspaces.write(ws, "a.txt", original.sha256(), external);

    awaitTerminal(launched.runId());
    assertEquals(external, workspaces.read(ws, "a.txt").content(), "执行期复验拒绝后不得覆盖外部修改");
    assertEquals(0, successfulWrites(launched.runId()), "TOCTOU 拒绝不得产生成功写证据");

    var trace =
        glassbox.toolTracesByRun(launched.runId()).values().stream()
            .filter(item -> item.gatewayChecks().stream().anyMatch(check -> "CAS_VERSION_GUARD".equals(check.gate())))
            .findFirst()
            .orElseThrow(() -> new AssertionError("缺少真实工具轨迹"));
    var cas =
        trace.gatewayChecks().stream()
            .filter(check -> "CAS_VERSION_GUARD".equals(check.gate()))
            .toList();
    assertEquals(1, cas.size(), "CAS 只能一条真实结论：" + cas);
    assertEquals("DENY", cas.get(0).status());
    assertEquals(
        workspaces.read(ws, "a.txt").sha256(),
        cas.get(0).evidence().get("actualVersion"),
        "actualVersion 必须是冲突时真实磁盘摘要");
    var revalidation =
        trace.gatewayChecks().stream()
            .filter(check -> "EDITED_ARGS_REVALIDATION".equals(check.gate()))
            .findFirst()
            .orElseThrow();
    assertEquals(approval.id(), revalidation.evidence().get("approvalId"));
    assertEquals(
        "DENY",
        approvals.list(launched.runId()).stream()
            .filter(view -> approval.id().equals(view.id()))
            .findFirst()
            .orElseThrow()
            .revalidationStatus(),
        "本审批单必须显示自己的执行期复验结论");
  }
}
