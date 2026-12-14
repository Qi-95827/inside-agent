package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.control.MultiTierContextCompactor;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.EventType;
import dev.workbench.domain.InvocationStatus;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.StopCause;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.context.CompactionScope;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.control.RunControl;
import dev.workbench.framework.control.RunControlStore;
import dev.workbench.framework.tool.AgentToolContext;
import dev.workbench.framework.tool.EffectiveToolGrant;
import dev.workbench.framework.tool.ToolEffect;
import dev.workbench.framework.tool.ToolRiskLevel;
import dev.workbench.framework.tool.ToolSpecification;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.Scope;
import dev.workbench.framework.trace.ToolOrigin;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.TraceCorrelation.OriginStatus;
import dev.workbench.framework.trace.TraceCorrelation.TraceGapCode;
import io.agentscope.core.ReActAgent;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import io.agentscope.core.tool.ToolCallParam;
import io.agentscope.core.tool.Toolkit;
import io.agentscope.core.tool.ToolkitConfig;
import io.agentscope.extensions.model.openai.compat.deepseek.DeepSeekFormatter;
import io.agentscope.extensions.model.openai.formatter.OpenAIChatFormatter;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Sinks;

/**
 * A0 核心技术可行性实证：锁定 AgentScope 2.0.4 真实 SDK（ReActAgent + Toolkit + ToolCallsAccumulator +
 * Formatter）下的「模型请求块 -> 工具执行 -> 工具结果块 -> 下一轮输入」逐跳身份传递链及六大放行反例。
 */
class AgentScopeIdentityChainA0Test {
  private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules();

  /** 真实运行控制记忆桩：记录每次模型与工具的真实 start/finish 与传入的 RequestRef。 */
  private static final class RecordingControlStore implements RunControlStore {
    final List<String> startedModels = new CopyOnWriteArrayList<>();
    final List<String> finishedModels = new CopyOnWriteArrayList<>();
    final List<String> startedTools = new CopyOnWriteArrayList<>();
    final List<String> finishedTools = new CopyOnWriteArrayList<>();
    final Map<String, InvocationStatus> toolStatusById = new ConcurrentHashMap<>();

    @Override
    public void update(
        String runId,
        RunStatus status,
        String reason,
        String result,
        int rounds,
        int tools,
        long elapsedMs) {}

    @Override
    public void update(
        String runId,
        RunStatus status,
        String reason,
        String result,
        int rounds,
        int tools,
        long elapsedMs,
        StopCause stopCause) {}

    @Override
    public void event(String runId, EventType type, String message) {}

    @Override
    public int countAgentModelCalls(String agentId) {
      return 0;
    }

    @Override
    public int countNodeModelCalls(String runId, UUID nodeId) {
      return 0;
    }

    @Override
    public ReportedTokenUsage reportedTokens(String runId) {
      return new ReportedTokenUsage(0, 0);
    }

    @Override
    public int countNodeToolCalls(String runId, UUID nodeId) {
      return 0;
    }

    @Override
    public int countAgentToolCalls(String agentId) {
      return 0;
    }

    @Override
    public int countToolCalls(String runId, ToolKind kind) {
      return 0;
    }

    @Override
    public int consecutiveToolAttempts(
        String runId, ToolKind kind, String fingerprint, int limit) {
      return 0;
    }

    @Override
    public AgentRole agentRole(String runId, String agentId) {
      return AgentRole.ANALYST;
    }

    @Override
    public void startTool(
        String id, String runId, String agentId, String toolName, Integer version) {
      startedTools.add(id);
    }

    @Override
    public void startTool(
        String id,
        String runId,
        String agentId,
        ToolKind kind,
        Integer version,
        String fingerprint) {
      startedTools.add(id);
    }

    @Override
    public void finishTool(
        String id,
        InvocationStatus status,
        String result,
        String error,
        long duration,
        String resourceVersion) {
      finishedTools.add(id);
      toolStatusById.put(id, status);
    }

    @Override
    public void startModel(String id, String runId, String agentId, ModelKind model) {
      startedModels.add(id);
    }

    @Override
    public void finishModel(
        String id,
        InvocationStatus status,
        Integer input,
        Integer output,
        String error,
        long duration) {
      finishedModels.add(id);
    }

    @Override
    public void finishModel(
        String id,
        InvocationStatus status,
        Integer input,
        Integer output,
        String error,
        long duration,
        ModelCallObservation observation) {
      finishedModels.add(id);
    }
  }

  /** 绑定真实 RunControl 的测试运行时：完整采集每跳 Dispatch、RequestRef、beforeTool 与入站 ToolOrigin。 */
  private static final class TraceRecordingRuntime implements AgentRuntime {
    final String runId;
    final String agentId;
    final RunControl control;
    final List<Dispatch> deliveredDispatches = new CopyOnWriteArrayList<>();
    final List<List<InboundToolResultOrigin>> inboundPerTurn = new CopyOnWriteArrayList<>();
    final List<List<Msg>> summaryMessagesPerTurn = new CopyOnWriteArrayList<>();
    final List<RequestRef> toolBeforeRefs = new CopyOnWriteArrayList<>();
    final Map<UUID, RequestRef> toolRefByCallId = new ConcurrentHashMap<>();
    final List<UUID> toolOrderStarted = new CopyOnWriteArrayList<>();
    final List<UUID> toolOrderFinished = new CopyOnWriteArrayList<>();
    final AtomicInteger modelFailedCount = new AtomicInteger();
    final List<Dispatch> cancelledDispatches = new CopyOnWriteArrayList<>();
    final List<Dispatch> completedDispatches = new CopyOnWriteArrayList<>();
    final List<OriginStatus> completedBlockStatuses = new CopyOnWriteArrayList<>();
    final List<List<RequestRef>> completedRefsPerDispatch = new CopyOnWriteArrayList<>();

    TraceRecordingRuntime(String runId, String agentId, RunControl control) {
      this.runId = runId;
      this.agentId = agentId;
      this.control = control;
    }

    @Override
    public ModelHandle beforeModel(ModelKind modelName) {
      UUID callId = control.beginModel(agentId, modelName, null);
      return new ModelHandle(
          new Scope(runId, "pv-1", "node-1", "att-1", agentId, "main"), callId.toString());
    }

    @Override
    public void beforeModelDelivery(
        Dispatch dispatch,
        List<String> deliveredMessages,
        List<InboundToolResultOrigin> inboundOrigins) {
      deliveredDispatches.add(dispatch);
      inboundPerTurn.add(List.copyOf(inboundOrigins));
    }

    @Override
    public void modelDispatchCompleted(
        Dispatch dispatch, List<RequestRef> requestRefs, OriginStatus blockMappingStatus) {
      completedDispatches.add(dispatch);
      completedRefsPerDispatch.add(List.copyOf(requestRefs));
      completedBlockStatuses.add(blockMappingStatus);
    }

    @Override
    public void modelDispatchCancelled(Dispatch dispatch) {
      cancelledDispatches.add(dispatch);
    }

    @Override
    public void modelResult(Integer inputTokens, Integer outputTokens) {
      control.finishModel(agentId, InvocationStatus.COMPLETED, inputTokens, outputTokens, null);
    }

    @Override
    public void modelResult(
        ModelHandle handle,
        Integer inputTokens,
        Integer outputTokens,
        ModelCallObservation observation) {
      control.finishModelById(
          handle.modelCallId(),
          agentId,
          InvocationStatus.COMPLETED,
          inputTokens,
          outputTokens,
          null,
          observation);
    }

    @Override
    public void modelFailed() {
      modelFailedCount.incrementAndGet();
    }

    @Override
    public void assemblyResolved(AgentAssemblySnapshot.Components components) {}

    @Override
    public UUID beforeTool(ToolKind tool, int version, String fingerprint) {
      return beforeTool(tool, version, fingerprint, null);
    }

    @Override
    public UUID beforeTool(
        ToolKind tool, int version, String fingerprint, RequestRef requestRef) {
      UUID callId = control.beginTool(agentId, tool, version, fingerprint);
      toolOrderStarted.add(callId);
      if (requestRef != null) {
        toolBeforeRefs.add(requestRef);
        toolRefByCallId.put(callId, requestRef);
      }
      return callId;
    }

    @Override
    public void check() {}

    @Override
    public void event(EventType type, String message) {}

    @Override
    public void toolResult(String result) {
      control.finishTool(agentId, InvocationStatus.COMPLETED, result, null);
    }

    @Override
    public void toolResult(UUID callId, String result, String resourceVersion) {
      toolOrderFinished.add(callId);
      control.finishToolById(
          callId, agentId, InvocationStatus.COMPLETED, result, null, resourceVersion);
    }

    @Override
    public void toolRejected(String safeMessage) {
      control.finishTool(agentId, InvocationStatus.FAILED, null, safeMessage);
    }

    @Override
    public void toolRejected(UUID callId, String safeMessage) {
      toolOrderFinished.add(callId);
      control.finishToolById(callId, agentId, InvocationStatus.FAILED, null, safeMessage, null);
    }
  }

  private static RunControl newRunControl(String runId, RecordingControlStore store) {
    var snapshot =
        new RunSnapshot(
            UUID.fromString(runId),
            UUID.randomUUID(),
            null,
            RunStatus.RUNNING,
            0,
            0,
            20,
            20,
            20,
            null,
            null,
            60,
            0L,
            20,
            20);
    return new RunControl(
        runId,
        snapshot,
        store,
        new Object(),
        ConcurrentHashMap.newKeySet(),
        ConcurrentHashMap.newKeySet(),
        Map.of(),
        Map.of());
  }

  private static GatewayAgentTool<Map<String, Object>> echoReadTool(
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Function<String, String> actionBody) {
    var spec =
        new ToolSpecification<Map<String, Object>>(
            "workspace_read",
            "读取受控文件",
            List.of(new ToolSpecification.Parameter("path", "文件路径")),
            List.of("workspace_read"),
            "开始读取文件",
            args -> {
              if (args.get("path") == null || args.get("path").isBlank())
                throw new IllegalArgumentException("path 不能为空");
            },
            (args, check) -> {
              String content = actionBody.apply(args.get("path"));
              return Map.of("path", args.get("path"), "content", content);
            },
            (args, result) -> "已读取 " + args.get("path") + ":" + result.get("content"));
    var ctx =
        new AgentToolContext(
            JSON,
            "ws-1",
            List.of("a.txt", "b.txt"),
            Scenario.NORMAL,
            runtime,
            failure,
            List.of(),
            "zh-CN",
            null,
            false,
            List.of(),
            null,
            null,
            null);
    var grant =
        new EffectiveToolGrant(
            "workspace_read",
            ToolKind.WORKSPACE_READ,
            EffectiveToolGrant.SOURCE_BUILTIN,
            "builtin:WORKSPACE_READ",
            1,
            "",
            ToolEffect.READ_ONLY,
            ToolRiskLevel.LOW,
            List.of("a.txt", "b.txt"),
            List.of());
    return new GatewayAgentTool<>(ToolKind.WORKSPACE_READ, 1, spec, ctx, grant);
  }

  private static Model scriptModel(List<List<ChatResponse>> turns) {
    var cursor = new AtomicInteger(0);
    return new Model() {
      @Override
      public Flux<ChatResponse> stream(
          List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
        int index = cursor.getAndIncrement();
        if (index >= turns.size()) {
          return Flux.just(
              ChatResponse.builder()
                  .content(List.of(TextBlock.builder().text("最终回答").build()))
                  .usage(new ChatUsage(10, 5, 0))
                  .build());
        }
        return Flux.fromIterable(turns.get(index));
      }

      @Override
      public String getModelName() {
        return "a0-test-model";
      }

      @Override
      public int getContextWindowSize() {
        return 32_000;
      }
    };
  }

  @Test
  void realReActAgentChainEstablishesVerifiableHopTraceWithoutPollutingModelPayload()
      throws Exception {
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-1", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    // 第一轮通过流式 __fragment__ 分片请求工具 p1；第二轮返回最终答案。
    var delegate =
        scriptModel(
            List.of(
                List.of(
                    ChatResponse.builder()
                        .content(
                            List.of(
                                ToolUseBlock.builder()
                                    .id("p1")
                                    .name("workspace_read")
                                    .input(Map.of())
                                    .content("{\"pa")
                                    .build()))
                        .build(),
                    ChatResponse.builder()
                        .content(
                            List.of(
                                ToolUseBlock.builder()
                                    .id("")
                                    .name("__fragment__")
                                    .input(Map.of())
                                    .content("th\":\"a.txt\"}")
                                    .build()))
                        .usage(new ChatUsage(20, 10, 0))
                        .build()),
                List.of(
                    ChatResponse.builder()
                        .content(List.of(TextBlock.builder().text("读取完成").build()))
                        .usage(new ChatUsage(45, 8, 0))
                        .build())));

    var controlled = new ControlledModel(delegate, ModelMode.MOCK, runtime, failure);
    var toolkit = new Toolkit();
    toolkit.registerAgentTool(echoReadTool(runtime, failure, path -> "hello-" + path));

    try (ReActAgent agent =
        ReActAgent.builder()
            .name("analyst")
            .sysPrompt("你是测试分析员")
            .model(controlled)
            .toolkit(toolkit)
            .maxIters(5)
            .build()) {
      Msg reply = agent.call(Msg.builder().role(MsgRole.USER).textContent("读 a.txt").build()).block();
      assertNotNull(reply);
      assertEquals("读取完成", reply.getTextContent());
    }

    assertEquals(2, runtime.deliveredDispatches.size());
    Dispatch m1Dispatch = runtime.deliveredDispatches.get(0);
    Dispatch m2Dispatch = runtime.deliveredDispatches.get(1);
    assertEquals(0, m1Dispatch.dispatchOrdinal());
    assertEquals(0, m2Dispatch.dispatchOrdinal());
    assertNotEquals(m1Dispatch.modelCallId(), m2Dispatch.modelCallId());

    // M1 分配 1 个 RequestRef，且被工具入口精确消费。
    assertEquals(1, runtime.completedRefsPerDispatch.get(0).size());
    RequestRef q1 = runtime.completedRefsPerDispatch.get(0).getFirst();
    assertEquals(m1Dispatch, q1.dispatch());
    assertEquals(0, q1.responseBlockIndex());
    assertEquals("p1", q1.providerToolCallId());
    assertEquals(1, runtime.toolRefByCallId.size());
    UUID t1 = runtime.toolRefByCallId.keySet().iterator().next();
    assertEquals(q1, runtime.toolRefByCallId.get(t1));

    // M2 入站精确读到上一轮工具执行 ID 与请求引用。
    assertTrue(runtime.inboundPerTurn.get(0).isEmpty());
    assertEquals(1, runtime.inboundPerTurn.get(1).size());
    var inbound = runtime.inboundPerTurn.get(1).getFirst();
    assertEquals(OriginStatus.VERIFIED, inbound.status());
    assertEquals(t1.toString(), inbound.sourceToolCallId());
    assertEquals(q1, inbound.requestRef());
    assertEquals("p1", inbound.providerToolCallId());
    assertNull(inbound.gapCode());

    // 实证 OpenAIChatFormatter 与 DeepSeekFormatter 不会把追踪 metadata 序列化到 LLM 请求体。
    var toolOrigin = new ToolOrigin(t1.toString(), q1);
    Msg assistantWithMeta =
        Msg.builder()
            .role(MsgRole.ASSISTANT)
            .name("analyst")
            .content(
                AgentScopeTraceMetadata.attachRequestRef(
                    ToolUseBlock.builder()
                        .id("p1")
                        .name("workspace_read")
                        .input(Map.of("path", "a.txt"))
                        .content("{\"path\":\"a.txt\"}")
                        .build(),
                    q1))
            .build();
    Msg assistantPlain =
        Msg.builder()
            .role(MsgRole.ASSISTANT)
            .name("analyst")
            .content(
                ToolUseBlock.builder()
                    .id("p1")
                    .name("workspace_read")
                    .input(Map.of("path", "a.txt"))
                    .content("{\"path\":\"a.txt\"}")
                    .build())
            .build();
    Msg toolWithMeta =
        Msg.builder()
            .role(MsgRole.TOOL)
            .name("workspace_read")
            .content(
                ToolResultBlock.builder()
                    .id("p1")
                    .name("workspace_read")
                    .output(TextBlock.builder().text("ok").build())
                    .metadata(
                        Map.of(
                            AgentScopeTraceMetadata.KEY_TOOL_ORIGIN,
                            AgentScopeTraceMetadata.encodeToolOrigin(toolOrigin)))
                    .build())
            .build();
    Msg toolPlain =
        Msg.builder()
            .role(MsgRole.TOOL)
            .name("workspace_read")
            .content(
                ToolResultBlock.builder()
                    .id("p1")
                    .name("workspace_read")
                    .output(TextBlock.builder().text("ok").build())
                    .build())
            .build();
    Msg userMsg = Msg.builder().role(MsgRole.USER).textContent("hi").build();

    var openaiFmt = new OpenAIChatFormatter();
    var deepseekFmt = new DeepSeekFormatter();
    assertEquals(
        JSON.writeValueAsString(openaiFmt.format(List.of(userMsg, assistantPlain, toolPlain))),
        JSON.writeValueAsString(openaiFmt.format(List.of(userMsg, assistantWithMeta, toolWithMeta))));
    assertEquals(
        JSON.writeValueAsString(deepseekFmt.format(List.of(userMsg, assistantPlain, toolPlain))),
        JSON.writeValueAsString(
            deepseekFmt.format(List.of(userMsg, assistantWithMeta, toolWithMeta))));
  }

  @Test
  void twoSameNameSameArgsToolsFinishingInReverseOrderKeepDistinctRefsAndOrigins()
      throws Exception {
    // 1) 通过真实 ReActAgent 验证同名同参工具在同一派发中获得不同 blockIndex / RequestRef / ToolCallId
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-rev", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    var delegate =
        scriptModel(
            List.of(
                List.of(
                    ChatResponse.builder()
                        .content(
                            List.of(
                                ToolUseBlock.builder()
                                    .id("p1")
                                    .name("workspace_read")
                                    .input(Map.of("path", "a.txt"))
                                    .content("{\"path\":\"a.txt\"}")
                                    .build(),
                                ToolUseBlock.builder()
                                    .id("p2")
                                    .name("workspace_read")
                                    .input(Map.of("path", "a.txt"))
                                    .content("{\"path\":\"a.txt\"}")
                                    .build()))
                        .usage(new ChatUsage(30, 15, 0))
                        .build()),
                List.of(
                    ChatResponse.builder()
                        .content(List.of(TextBlock.builder().text("双调用完成").build()))
                        .usage(new ChatUsage(60, 8, 0))
                        .build())));
    var controlled = new ControlledModel(delegate, ModelMode.MOCK, runtime, failure);
    var toolkit = new Toolkit(ToolkitConfig.builder().parallel(true).build());
    toolkit.registerAgentTool(echoReadTool(runtime, failure, path -> "same-content"));

    try (ReActAgent agent =
        ReActAgent.builder()
            .name("analyst")
            .sysPrompt("sys")
            .model(controlled)
            .toolkit(toolkit)
            .maxIters(5)
            .build()) {
      agent.call(Msg.builder().role(MsgRole.USER).textContent("读两次").build()).block();
    }

    assertEquals(2, runtime.inboundPerTurn.get(1).size());
    var in0 = runtime.inboundPerTurn.get(1).get(0);
    var in1 = runtime.inboundPerTurn.get(1).get(1);
    assertEquals(OriginStatus.VERIFIED, in0.status());
    assertEquals(OriginStatus.VERIFIED, in1.status());
    assertEquals("p1", in0.providerToolCallId());
    assertEquals("p2", in1.providerToolCallId());
    assertEquals(0, in0.requestRef().responseBlockIndex());
    assertEquals(1, in1.requestRef().responseBlockIndex());
    assertNotEquals(in0.sourceToolCallId(), in1.sourceToolCallId());

    // 2) 直接并发调度 GatewayAgentTool.callAsync 到 boundedElastic，强制 p1 晚于 p2 完成（逆序结束）
    String runId2 = UUID.randomUUID().toString();
    var store2 = new RecordingControlStore();
    var runtime2 = new TraceRecordingRuntime(runId2, "agent-async", newRunControl(runId2, store2));
    var failure2 = new AtomicReference<RuntimeException>();
    var firstEntered = new CountDownLatch(1);
    var secondFinished = new CountDownLatch(1);
    var invocations = new AtomicInteger(0);
    var asyncTool =
        echoReadTool(
            runtime2,
            failure2,
            path -> {
              int seq = invocations.getAndIncrement();
              if (seq == 0) {
                firstEntered.countDown();
                try {
                  secondFinished.await(2, TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                  Thread.currentThread().interrupt();
                }
                return "first-slow";
              }
              return "second-fast";
            });
    // 构造并发请求：p1 先发起，等待 p1 进入后改为让 p2 先跑完；注意 GatewayAgentTool 在进入 boundedElastic 前取引用，
    // ToolGateway 内部同步锁由不同 ToolCallParam 隔离时可分别验证入站提取与 ToolOrigin 回写。
    Dispatch d =
        new Dispatch(
            new ModelHandle(new Scope(runId2, null, "n1", null, "agent-async", null), "m-async"),
            0);
    RequestRef ref0 = RequestRef.forBlock(d, 0, "p1", "seed");
    RequestRef ref1 = RequestRef.forBlock(d, 1, "p2", "seed");
    ToolUseBlock b0 =
        AgentScopeTraceMetadata.attachRequestRef(
            ToolUseBlock.builder()
                .id("p1")
                .name("workspace_read")
                .input(Map.of("path", "a.txt"))
                .build(),
            ref0);
    ToolUseBlock b1 =
        AgentScopeTraceMetadata.attachRequestRef(
            ToolUseBlock.builder()
                .id("p2")
                .name("workspace_read")
                .input(Map.of("path", "a.txt"))
                .build(),
            ref1);

    // 独立 runtime 实例模拟可并发 tool 逆序完成，验证 callAsync 在进入 boundedElastic 前捕获引用不串位
    var rSlow = new TraceRecordingRuntime(runId2, "agent-async-slow", newRunControl(runId2, store2));
    var rFast = new TraceRecordingRuntime(runId2, "agent-async-fast", newRunControl(runId2, store2));
    var p1Gate = new CountDownLatch(1);
    var p2Done = new CountDownLatch(1);
    var slowTool =
        echoReadTool(
            rSlow,
            new AtomicReference<>(),
            path -> {
              p1Gate.countDown();
              try {
                assertTrue(p2Done.await(3, TimeUnit.SECONDS));
              } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
              }
              return "slow";
            });
    var fastTool = echoReadTool(rFast, new AtomicReference<>(), path -> "fast");

    var monoSlow =
        slowTool
            .callAsync(ToolCallParam.builder().toolUseBlock(b0).input(b0.getInput()).build())
            .toFuture();
    assertTrue(p1Gate.await(3, TimeUnit.SECONDS));
    var monoFast =
        fastTool
            .callAsync(ToolCallParam.builder().toolUseBlock(b1).input(b1.getInput()).build())
            .toFuture();
    ToolResultBlock resFast = monoFast.get(3, TimeUnit.SECONDS);
    p2Done.countDown();
    ToolResultBlock resSlow = monoSlow.get(3, TimeUnit.SECONDS);

    var origins =
        AgentScopeTraceMetadata.inspectInboundToolResults(
            List.of(
                Msg.builder().role(MsgRole.TOOL).content(resSlow).build(),
                Msg.builder().role(MsgRole.TOOL).content(resFast).build()),
            new Scope(runId2, null, null, null, null, null));
    assertEquals(ref0, origins.get(0).requestRef());
    assertEquals(ref1, origins.get(1).requestRef());
    assertEquals(rSlow.toolOrderStarted.getFirst().toString(), origins.get(0).sourceToolCallId());
    assertEquals(rFast.toolOrderStarted.getFirst().toString(), origins.get(1).sourceToolCallId());
  }

  @Test
  void twoDifferentAgentsReusingSameProviderIdStayCompletelyIsolated() throws Exception {
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var control = newRunControl(runId, store);
    var runtimeA = new TraceRecordingRuntime(runId, "agent-A", control);
    var runtimeB = new TraceRecordingRuntime(runId, "agent-B", control);
    var failA = new AtomicReference<RuntimeException>();
    var failB = new AtomicReference<RuntimeException>();

    var turns =
        (java.util.function.Supplier<List<List<ChatResponse>>>)
            () ->
                List.of(
                    List.of(
                        ChatResponse.builder()
                            .content(
                                List.of(
                                    ToolUseBlock.builder()
                                        .id("shared_p1")
                                        .name("workspace_read")
                                        .input(Map.of("path", "a.txt"))
                                        .content("{\"path\":\"a.txt\"}")
                                        .build()))
                            .usage(new ChatUsage(10, 5, 0))
                            .build()),
                    List.of(
                        ChatResponse.builder()
                            .content(List.of(TextBlock.builder().text("完成").build()))
                            .usage(new ChatUsage(20, 5, 0))
                            .build()));

    var tkA = new Toolkit();
    tkA.registerAgentTool(echoReadTool(runtimeA, failA, p -> "A"));
    var tkB = new Toolkit();
    tkB.registerAgentTool(echoReadTool(runtimeB, failB, p -> "B"));

    try (ReActAgent agentA =
            ReActAgent.builder()
                .name("agentA")
                .sysPrompt("A")
                .model(new ControlledModel(scriptModel(turns.get()), ModelMode.MOCK, runtimeA, failA))
                .toolkit(tkA)
                .build();
        ReActAgent agentB =
            ReActAgent.builder()
                .name("agentB")
                .sysPrompt("B")
                .model(new ControlledModel(scriptModel(turns.get()), ModelMode.MOCK, runtimeB, failB))
                .toolkit(tkB)
                .build()) {
      agentA.call(Msg.builder().role(MsgRole.USER).textContent("runA").build()).block();
      agentB.call(Msg.builder().role(MsgRole.USER).textContent("runB").build()).block();
    }

    var inA = runtimeA.inboundPerTurn.get(1).getFirst();
    var inB = runtimeB.inboundPerTurn.get(1).getFirst();
    assertEquals(OriginStatus.VERIFIED, inA.status());
    assertEquals(OriginStatus.VERIFIED, inB.status());
    assertEquals("shared_p1", inA.providerToolCallId());
    assertEquals("shared_p1", inB.providerToolCallId());
    assertEquals("agent-A", inA.requestRef().dispatch().scope().agentId());
    assertEquals("agent-B", inB.requestRef().dispatch().scope().agentId());
    assertNotEquals(inA.requestRef().requestRef(), inB.requestRef().requestRef());
    assertNotEquals(inA.sourceToolCallId(), inB.sourceToolCallId());
    assertNotEquals(
        inA.requestRef().dispatch().modelCallId(), inB.requestRef().dispatch().modelCallId());

    // 跨运行投递（runId 不匹配）必须判为 UNKNOWN/SCOPE_MISMATCH，绝不当作合法来源。
    Msg foreignToolResult =
        Msg.builder()
            .role(MsgRole.TOOL)
            .content(
                ToolResultBlock.builder()
                    .id("shared_p1")
                    .name("workspace_read")
                    .output(TextBlock.builder().text("foreign").build())
                    .metadata(
                        Map.of(
                            AgentScopeTraceMetadata.KEY_TOOL_ORIGIN,
                            AgentScopeTraceMetadata.encodeToolOrigin(
                                new ToolOrigin(inA.sourceToolCallId(), inA.requestRef()))))
                    .build())
            .build();
    var crossRun =
        AgentScopeTraceMetadata.inspectInboundToolResults(
            List.of(foreignToolResult),
            new Scope(UUID.randomUUID().toString(), null, null, null, "agent-B", null));
    assertEquals(OriginStatus.UNKNOWN, crossRun.getFirst().status());
    assertEquals(TraceGapCode.SCOPE_MISMATCH, crossRun.getFirst().gapCode());
    assertNull(crossRun.getFirst().requestRef());
  }

  @Test
  void sameDispatchDuplicateProviderIdRefusesDeterministicEdge() throws Exception {
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-dup", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    var delegate =
        scriptModel(
            List.of(
                List.of(
                    ChatResponse.builder()
                        .content(
                            List.of(
                                ToolUseBlock.builder()
                                    .id("dup_1")
                                    .name("workspace_read")
                                    .input(Map.of("path", "a.txt"))
                                    .content("{\"path\":\"a.txt\"}")
                                    .build(),
                                ToolUseBlock.builder()
                                    .id("dup_1")
                                    .name("workspace_read")
                                    .input(Map.of("path", "b.txt"))
                                    .content("{\"path\":\"b.txt\"}")
                                    .build()))
                        .usage(new ChatUsage(20, 10, 0))
                        .build()),
                List.of(
                    ChatResponse.builder()
                        .content(List.of(TextBlock.builder().text("结束").build()))
                        .usage(new ChatUsage(30, 5, 0))
                        .build())));

    var controlled = new ControlledModel(delegate, ModelMode.MOCK, runtime, failure);
    var toolkit = new Toolkit();
    toolkit.registerAgentTool(echoReadTool(runtime, failure, p -> "data"));

    try (ReActAgent agent =
        ReActAgent.builder()
            .name("analyst")
            .sysPrompt("sys")
            .model(controlled)
            .toolkit(toolkit)
            .build()) {
      agent.call(Msg.builder().role(MsgRole.USER).textContent("dup").build()).block();
    }

    assertEquals(OriginStatus.AMBIGUOUS, runtime.completedBlockStatuses.get(0));
    assertTrue(
        runtime.completedRefsPerDispatch.get(0).isEmpty(), "同派发重复供应方 ID 绝不能分配确定 RequestRef");
    assertTrue(runtime.toolBeforeRefs.isEmpty(), "歧义调用传给 beforeTool 的 RequestRef 必须为空");
    var inbound = runtime.inboundPerTurn.get(1).getFirst();
    assertEquals(OriginStatus.AMBIGUOUS, inbound.status());
    assertEquals(TraceGapCode.DUPLICATE_PROVIDER_TOOL_CALL_ID, inbound.gapCode());
    assertNull(inbound.requestRef());
    assertNull(inbound.sourceToolCallId());
  }

  @Test
  void resubscriptionAndOldStreamCancellationIgnoresLateCallbacks() {
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-cancel", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    var sink0 = Sinks.many().unicast().<ChatResponse>onBackpressureBuffer();
    var subCount = new AtomicInteger(0);
    Model delegate =
        new Model() {
          @Override
          public Flux<ChatResponse> stream(
              List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            if (subCount.getAndIncrement() == 0) {
              return sink0.asFlux();
            }
            return Flux.just(
                ChatResponse.builder()
                    .content(
                        List.of(
                            ToolUseBlock.builder()
                                .id("p_retry")
                                .name("workspace_read")
                                .input(Map.of("path", "a.txt"))
                                .content("{\"path\":\"a.txt\"}")
                                .build()))
                    .usage(new ChatUsage(15, 6, 0))
                    .build());
          }

          @Override
          public String getModelName() {
            return "cancel-retry-stub";
          }

          @Override
          public int getContextWindowSize() {
            return 0;
          }
        };

    var controlled = new ControlledModel(delegate, ModelMode.MOCK, runtime, failure);
    Flux<ChatResponse> flux =
        controlled.stream(
            List.of(Msg.builder().role(MsgRole.USER).textContent("hi").build()), List.of(), null);

    var received0 = new ArrayList<ChatResponse>();
    var sub0 = flux.subscribe(received0::add);
    sink0.tryEmitNext(
        ChatResponse.builder()
            .content(List.of(TextBlock.builder().text("半截响应").build()))
            .build());
    assertEquals(1, received0.size());
    sub0.dispose();

    // 取消后迟到事件不能污染或触发第二次结算。
    sink0.tryEmitNext(
        ChatResponse.builder()
            .content(
                List.of(
                    ToolUseBlock.builder()
                        .id("late_tool")
                        .name("workspace_read")
                        .input(Map.of("path", "a.txt"))
                        .build()))
            .usage(new ChatUsage(99, 99, 0))
            .build());
    sink0.tryEmitComplete();

    assertEquals(1, runtime.cancelledDispatches.size());
    assertEquals(1, runtime.modelFailedCount.get(), "取消旧流只能释放一次预留");
    assertTrue(runtime.completedDispatches.isEmpty(), "旧流取消后的迟到 complete 绝不能触发结算");

    // 重新订阅（新一次逻辑调用）必须得到独立 ModelHandle 与干净状态，不受旧流迟到事件影响。
    var received1 = flux.collectList().block();
    assertNotNull(received1);
    assertEquals(1, received1.size());
    assertEquals(1, runtime.completedDispatches.size());
    assertEquals(1, runtime.completedRefsPerDispatch.getFirst().size());
    assertNotEquals(
        runtime.cancelledDispatches.getFirst().modelCallId(),
        runtime.completedDispatches.getFirst().modelCallId());
    assertEquals(1, runtime.modelFailedCount.get());
  }

  @Test
  void singleToolResultReusedAcrossMultipleTurnsAndCompactionPreservesOrMarksDerived()
      throws Exception {
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-reuse", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    var capturedTurn3Messages = new AtomicReference<List<Msg>>();
    Model delegate =
        new Model() {
          private final AtomicInteger cursor = new AtomicInteger(0);

          @Override
          public Flux<ChatResponse> stream(
              List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            int idx = cursor.getAndIncrement();
            if (idx == 0) {
              return Flux.just(
                  ChatResponse.builder()
                      .content(
                          List.of(
                              ToolUseBlock.builder()
                                  .id("p1")
                                  .name("workspace_read")
                                  .input(Map.of("path", "a.txt"))
                                  .content("{\"path\":\"a.txt\"}")
                                  .build()))
                      .usage(new ChatUsage(10, 5, 0))
                      .build());
            }
            if (idx == 1) {
              return Flux.just(
                  ChatResponse.builder()
                      .content(
                          List.of(
                              ToolUseBlock.builder()
                                  .id("p2")
                                  .name("workspace_read")
                                  .input(Map.of("path", "b.txt"))
                                  .content("{\"path\":\"b.txt\"}")
                                  .build()))
                      .usage(new ChatUsage(30, 5, 0))
                      .build());
            }
            capturedTurn3Messages.set(List.copyOf(messages));
            return Flux.just(
                ChatResponse.builder()
                    .content(List.of(TextBlock.builder().text("三轮结束").build()))
                    .usage(new ChatUsage(60, 5, 0))
                    .build());
          }

          @Override
          public String getModelName() {
            return "reuse-stub";
          }

          @Override
          public int getContextWindowSize() {
            return 32_000;
          }
        };

    var controlled = new ControlledModel(delegate, ModelMode.MOCK, runtime, failure);
    var toolkit = new Toolkit();
    toolkit.registerAgentTool(
        echoReadTool(runtime, failure, path -> path + ":" + "X".repeat(2000)));

    List<Msg> historySnapshot;
    try (ReActAgent agent =
        ReActAgent.builder()
            .name("analyst")
            .sysPrompt("系统规则：必须保留全部证据。")
            .model(controlled)
            .toolkit(toolkit)
            .maxIters(6)
            .build()) {
      Msg reply = agent.call(Msg.builder().role(MsgRole.USER).textContent("多轮读取").build()).block();
      assertEquals("三轮结束", reply.getTextContent());
      historySnapshot = capturedTurn3Messages.get();
    }

    // M2 消费 T1；M3 同时消费 T1 与 T2。
    assertEquals(1, runtime.inboundPerTurn.get(1).size());
    assertEquals(2, runtime.inboundPerTurn.get(2).size());
    String t1Id = runtime.inboundPerTurn.get(1).getFirst().sourceToolCallId();
    String t2Id = runtime.inboundPerTurn.get(2).get(1).sourceToolCallId();
    assertEquals(t1Id, runtime.inboundPerTurn.get(2).get(0).sourceToolCallId());
    assertEquals(OriginStatus.VERIFIED, runtime.inboundPerTurn.get(2).get(0).status());
    assertEquals(OriginStatus.VERIFIED, runtime.inboundPerTurn.get(2).get(1).status());

    // 经过 L1 卸载压缩后：被改写的早期结果标 DERIVED_FROM（保留 sourceToolCallId），未改写的近期结果仍 VERIFIED；
    // 经过 L2 摘要替换后：原 ToolResultBlock 消失，摘要 Msg 仅建 DERIVED_FROM，不宣称原块仍被直接消费。
    var compactor = new MultiTierContextCompactor();
    Model smallWindowDelegate =
        new Model() {
          @Override
          public Flux<ChatResponse> stream(
              List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            runtime.summaryMessagesPerTurn.add(List.copyOf(messages));
            return Flux.just(
                ChatResponse.builder()
                    .content(List.of(TextBlock.builder().text("压缩后完成").build()))
                    .usage(new ChatUsage(15, 5, 0))
                    .build());
          }

          @Override
          public String getModelName() {
            return "compact-stub";
          }

          @Override
          public int getContextWindowSize() {
            return 900; // 触发 L1/L2 压缩
          }
        };
    var compactedControlled =
        new ControlledModel(
            smallWindowDelegate,
            ModelMode.MOCK,
            runtime,
            failure,
            err -> false,
            compactor::evaluateAndCompact,
            CompactionScope.NONE,
            new AtomicReference<>());

    compactedControlled.stream(historySnapshot, List.of(), null).collectList().block();

    List<InboundToolResultOrigin> postCompactInbound = runtime.inboundPerTurn.getLast();
    List<Msg> deliveredToSmallWindow = runtime.summaryMessagesPerTurn.getLast();
    List<ToolOrigin> summaryDerived =
        deliveredToSmallWindow.stream()
            .flatMap(m -> AgentScopeTraceMetadata.inspectSummaryDerivedOrigins(m).stream())
            .toList();

    boolean t1StillRawVerified =
        postCompactInbound.stream()
            .anyMatch(o -> t1Id.equals(o.sourceToolCallId()) && o.status() == OriginStatus.VERIFIED);
    assertFalse(t1StillRawVerified, "被压缩改写或摘要后的早期结果绝不能再宣称为原始块直接消费");
    boolean t1MarkedDerived =
        postCompactInbound.stream()
                .anyMatch(
                    o ->
                        t1Id.equals(o.sourceToolCallId())
                            && o.status() == OriginStatus.DERIVED_FROM)
            || summaryDerived.stream().anyMatch(o -> t1Id.equals(o.toolCallId()));
    assertTrue(t1MarkedDerived, "压缩替换后必须留下精确的 DERIVED_FROM 来源");
  }

  @Test
  void missingIdsDroppedBlocksAndStrippedMetadataAreReportedAsAmbiguousOrUnknownNeverGuessed()
      throws Exception {
    // 1) 同派发两个同名无 ID 工具请求：缺稳定边界，必须判 AMBIGUOUS 且不猜边
    String runId = UUID.randomUUID().toString();
    var store = new RecordingControlStore();
    var runtime = new TraceRecordingRuntime(runId, "agent-noid", newRunControl(runId, store));
    var failure = new AtomicReference<RuntimeException>();

    var noIdDelegate =
        scriptModel(
            List.of(
                List.of(
                    ChatResponse.builder()
                        .content(
                            List.of(
                                ToolUseBlock.builder()
                                    .id(null)
                                    .name("workspace_read")
                                    .input(Map.of("path", "a.txt"))
                                    .content("{\"path\":\"a.txt\"}")
                                    .build(),
                                ToolUseBlock.builder()
                                    .id(null)
                                    .name("workspace_read")
                                    .input(Map.of("path", "b.txt"))
                                    .content("{\"path\":\"b.txt\"}")
                                    .build()))
                        .usage(new ChatUsage(12, 6, 0))
                        .build()),
                List.of(
                    ChatResponse.builder()
                        .content(List.of(TextBlock.builder().text("结束").build()))
                        .usage(new ChatUsage(20, 4, 0))
                        .build())));
    var controlled = new ControlledModel(noIdDelegate, ModelMode.MOCK, runtime, failure);
    var toolkit = new Toolkit();
    toolkit.registerAgentTool(echoReadTool(runtime, failure, p -> "content"));

    try (ReActAgent agent =
        ReActAgent.builder()
            .name("analyst")
            .sysPrompt("sys")
            .model(controlled)
            .toolkit(toolkit)
            .build()) {
      agent.call(Msg.builder().role(MsgRole.USER).textContent("noid").build()).block();
    }

    assertEquals(OriginStatus.AMBIGUOUS, runtime.completedBlockStatuses.get(0));
    assertTrue(runtime.completedRefsPerDispatch.get(0).isEmpty());
    var inboundNoId = runtime.inboundPerTurn.get(1).getFirst();
    assertEquals(OriginStatus.AMBIGUOUS, inboundNoId.status());
    assertEquals(TraceGapCode.MISSING_STABLE_BLOCK_BOUNDARY, inboundNoId.gapCode());
    assertNull(inboundNoId.requestRef());

    // 2) 工具请求块丢失 RequestRef 元数据（例如未经适配器的外部块）：GatewayAgentTool 不靠 lastModelCallId 猜边
    var directTool = echoReadTool(runtime, new AtomicReference<>(), p -> "direct");
    ToolUseBlock unattributedUse =
        ToolUseBlock.builder()
            .id("orphan_p1")
            .name("workspace_read")
            .input(Map.of("path", "a.txt"))
            .build();
    ToolResultBlock unattributedResult =
        directTool
            .callAsync(
                ToolCallParam.builder()
                    .toolUseBlock(unattributedUse)
                    .input(unattributedUse.getInput())
                    .build())
            .block(Duration.ofSeconds(3));
    assertNotNull(unattributedResult);
    var unattributedInbound =
        AgentScopeTraceMetadata.inspectInboundToolResults(
            List.of(Msg.builder().role(MsgRole.TOOL).content(unattributedResult).build()),
            new Scope(runId, null, null, null, null, null));
    assertEquals(1, unattributedInbound.size());
    assertEquals(OriginStatus.UNKNOWN, unattributedInbound.getFirst().status());
    assertEquals(TraceGapCode.MISSING_REQUEST_REF, unattributedInbound.getFirst().gapCode());
    assertNull(unattributedInbound.getFirst().requestRef());

    // 3) 复制/重建消息丢失 ToolOrigin 元数据（丢块）：下一轮只标 UNKNOWN，绝不按 id=orphan_p1 猜边
    Msg strippedCopy =
        Msg.builder()
            .role(MsgRole.TOOL)
            .content(
                ToolResultBlock.of(
                    "p1", "workspace_read", TextBlock.builder().text("copied without origin").build()))
            .build();
    var strippedInbound =
        AgentScopeTraceMetadata.inspectInboundToolResults(
            List.of(strippedCopy), new Scope(runId, null, null, null, null, null));
    assertEquals(1, strippedInbound.size());
    assertEquals(OriginStatus.UNKNOWN, strippedInbound.getFirst().status());
    assertEquals(TraceGapCode.MISSING_TOOL_ORIGIN, strippedInbound.getFirst().gapCode());
    assertNull(strippedInbound.getFirst().sourceToolCallId());
    assertNull(strippedInbound.getFirst().requestRef());
  }

  @Test
  void sdkSessionSerializationRoundtripPreservesRequestRefAndToolOrigin() {
    String runId = UUID.randomUUID().toString();
    var scope = new Scope(runId, "pv-1", "node-1", "att-1", "agent-rt", "main");
    var dispatch = new Dispatch(new ModelHandle(scope, "m-rt-1"), 0);
    var ref = RequestRef.forBlock(dispatch, 0, "p_rt", "seed");
    var origin = new ToolOrigin("t-rt-1", ref);

    Msg assistant =
        Msg.builder()
            .role(MsgRole.ASSISTANT)
            .name("analyst")
            .content(
                AgentScopeTraceMetadata.attachRequestRef(
                    ToolUseBlock.builder()
                        .id("p_rt")
                        .name("workspace_read")
                        .input(Map.of("path", "a.txt"))
                        .content("{\"path\":\"a.txt\"}")
                        .build(),
                    ref))
            .build();
    Msg toolResult =
        Msg.builder()
            .role(MsgRole.TOOL)
            .name("workspace_read")
            .content(
                ToolResultBlock.builder()
                    .id("p_rt")
                    .name("workspace_read")
                    .output(TextBlock.builder().text("ok").build())
                    .metadata(
                        Map.of(
                            AgentScopeTraceMetadata.KEY_TOOL_ORIGIN,
                            AgentScopeTraceMetadata.encodeToolOrigin(origin)))
                    .build())
            .build();

    var codec = io.agentscope.core.util.JsonUtils.getJsonCodec();
    Msg assistantRestored = codec.fromJson(codec.toJson(assistant), Msg.class);
    Msg toolRestored = codec.fromJson(codec.toJson(toolResult), Msg.class);

    var resolved =
        AgentScopeTraceMetadata.readRequestRef(
            assistantRestored.getFirstContentBlock(ToolUseBlock.class));
    assertEquals(OriginStatus.VERIFIED, resolved.status());
    assertEquals(ref, resolved.requestRef());

    var inbound =
        AgentScopeTraceMetadata.inspectInboundToolResults(List.of(toolRestored), scope);
    assertEquals(1, inbound.size());
    assertEquals(OriginStatus.VERIFIED, inbound.getFirst().status());
    assertEquals("t-rt-1", inbound.getFirst().sourceToolCallId());
    assertEquals(ref, inbound.getFirst().requestRef());
  }
}
