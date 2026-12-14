package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.trace.GlassboxModels;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;

/**
 * 真流式下的增量通道与终态快照。
 *
 * <p>流式模式里每个 {@code ChatResponse} 只带一个片段。这里锁住三条不可退化的行为：
 * 正文与思考链走不同通道；终态快照由全部片段累积而成；单帧（非流式或模拟模型）不标记为流式。
 */
class ControlledModelStreamingTest {

  /** 只记录运行时关心的输出，避免依赖真实的费用与事件存储。 */
  private static final class RecordingRuntime implements AgentRuntime {
    private final List<String> deltas = new ArrayList<>();
    private final List<String> reasoningDeltas = new ArrayList<>();
    private GlassboxModels.ModelCallPayload payload;
    private Integer inputTokens;
    private Integer outputTokens;

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(ModelKind modelName) { return dev.workbench.framework.trace.ModelHandle.UNBOUND; }

    @Override
    public void modelResult(Integer input, Integer output) {
      inputTokens = input;
      outputTokens = output;
    }

    @Override
    public void modelDelta(String text) {
      deltas.add(text);
    }

    @Override
    public void modelReasoningDelta(String text) {
      reasoningDeltas.add(text);
    }

    @Override
    public void modelTrace(GlassboxModels.ModelCallPayload value) {
      payload = value;
    }

    private final List<String> deliveries = new ArrayList<>();
    private final List<List<String>> deliveredMessageBatches = new ArrayList<>();
    private final List<String> order = new ArrayList<>();

    @Override
    public void beforeModelDelivery(List<String> deliveredMessages) {
      deliveredMessageBatches.add(List.copyOf(deliveredMessages));
      AgentRuntime.super.beforeModelDelivery(deliveredMessages);
    }

    @Override
    public void beforeModelDelivery(String promptText) {
      deliveries.add(promptText);
      order.add("delivery");
    }

    @Override
    public void assemblyResolved(AgentAssemblySnapshot.Components components) {}

    @Override
    public UUID beforeTool(ToolKind tool, int version, String fingerprint) {
      return UUID.randomUUID();
    }

    @Override
    public void check() {}

    @Override
    public void event(dev.workbench.domain.EventType type, String message) {}

    @Override
    public void toolResult(String result) {}

    @Override
    public void toolRejected(String safeMessage) {}
  }

  private static ChatResponse chunk(ChatUsage usage, ContentBlock... blocks) {
    return ChatResponse.builder().content(List.of(blocks)).usage(usage).build();
  }

  private static Model streamingModel(List<ChatResponse> chunks) {
    return new Model() {
      @Override
      public Flux<ChatResponse> stream(
          List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
        return Flux.fromIterable(chunks);
      }

      @Override
      public String getModelName() {
        return "streaming-stub";
      }

      @Override
      public int getContextWindowSize() {
        return 0;
      }
    };
  }

  private static ControlledModel model(Model delegate, AgentRuntime runtime) {
    return new ControlledModel(
        delegate, ModelMode.MOCK, runtime, new AtomicReference<RuntimeException>());
  }

  @Test
  void separatesReasoningFromContentAndAccumulatesTerminalSnapshot() {
    var runtime = new RecordingRuntime();
    var usage = ChatUsage.builder().inputTokens(11).outputTokens(7).build();
    var delegate =
        streamingModel(
            List.of(
                chunk(null, ThinkingBlock.builder().thinking("先看授权文件").build()),
                chunk(null, ThinkingBlock.builder().thinking("，确认范围").build()),
                chunk(null, TextBlock.builder().text("结论：").build()),
                chunk(
                    usage,
                    TextBlock.builder().text("可以修改。").build(),
                    ToolUseBlock.builder()
                        .id("call-1")
                        .name("write_file")
                        .input(Map.of("path", "src/App.jsx"))
                        .build())));

    var result = model(delegate, runtime).stream(List.of(), List.of(), null).collectList().block();

    // 四个片段必须原样透传给上层 Agent，否则 ReAct 累积内容会被切断。
    assertEquals(4, result == null ? 0 : result.size());
    assertEquals(List.of("结论：", "可以修改。"), runtime.deltas);
    assertEquals(List.of("先看授权文件", "，确认范围"), runtime.reasoningDeltas);
    assertEquals(11, runtime.inputTokens);
    assertEquals(7, runtime.outputTokens);

    var payload = runtime.payload;
    assertTrue(payload.streamed(), "多帧响应必须标记为流式");
    assertEquals("结论：可以修改。", payload.responseContent());
    assertEquals("先看授权文件，确认范围", payload.reasoningContent());
    assertEquals(1, payload.responseToolCalls().size());
    assertEquals("write_file", payload.responseToolCalls().getFirst().name());
  }

  @Test
  void singleChunkIsNotMarkedAsStreamed() {
    var runtime = new RecordingRuntime();
    var delegate =
        streamingModel(List.of(chunk(null, TextBlock.builder().text("一次性返回").build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    assertFalse(runtime.payload.streamed());
    assertEquals("一次性返回", runtime.payload.responseContent());
    assertEquals("", runtime.payload.reasoningContent());
  }

  @Test
  void cumulativeProviderFramesDoNotDuplicateContent() {
    var runtime = new RecordingRuntime();
    // 某些 OpenAI 兼容网关每帧都发累积全文，而不是增量片段。
    var delegate =
        streamingModel(
            List.of(
                chunk(null, TextBlock.builder().text("第一句").build()),
                chunk(null, TextBlock.builder().text("第一句第二句").build()),
                chunk(null, TextBlock.builder().text("第一句第二句第三句").build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    assertEquals("第一句第二句第三句", runtime.payload.responseContent());
    // 推给前端的必须是净增量，否则打字机会把前两句重复拼三遍。
    assertEquals(List.of("第一句", "第二句", "第三句"), runtime.deltas);
  }

  @Test
  void cumulativeReasoningFramesAlsoEmitNetIncrements() {
    var runtime = new RecordingRuntime();
    var delegate =
        streamingModel(
            List.of(
                chunk(null, ThinkingBlock.builder().thinking("先看").build()),
                chunk(null, ThinkingBlock.builder().thinking("先看目录").build()),
                chunk(null, ThinkingBlock.builder().thinking("先看目录再读文件").build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    assertEquals(List.of("先看", "目录", "再读文件"), runtime.reasoningDeltas);
    assertEquals("先看目录再读文件", runtime.payload.reasoningContent());
  }

  @Test
  void repeatedIdenticalFrameContributesNoDelta() {
    var runtime = new RecordingRuntime();
    // 心跳式重复帧（内容与上一帧完全相同）不产生净增量，避免前端空转。
    var delegate =
        streamingModel(
            List.of(
                chunk(null, TextBlock.builder().text("稳定").build()),
                chunk(null, TextBlock.builder().text("稳定").build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    assertEquals(List.of("稳定"), runtime.deltas);
    assertEquals("稳定", runtime.payload.responseContent());
  }

  @Test
  void streamingFailurePropagatesAndKeepsFailureSignal() {
    var failure = new AtomicReference<RuntimeException>();
    var runtime = new RecordingRuntime();
    Model broken =
        new Model() {
          @Override
          public Flux<ChatResponse> stream(
              List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            return Flux.concat(
                Flux.just(chunk(null, TextBlock.builder().text("部分").build())),
                Flux.error(new IllegalStateException("供应商中断")));
          }

          @Override
          public String getModelName() {
            return "broken";
          }

          @Override
          public int getContextWindowSize() {
            return 0;
          }
        };
    var controlled = new ControlledModel(broken, ModelMode.MOCK, runtime, failure);

    String thrown = null;
    try {
      controlled.stream(List.of(), List.of(), null).blockLast();
    } catch (RuntimeException expected) {
      // 预期抛出：错误不能被吞成「成功但内容为空」。
      thrown = expected.getMessage();
    }
    assertEquals("供应商中断", thrown);
    // 中途失败不产生终态快照，避免把半截正文当成完整回答写入证据。
    assertEquals(null, runtime.payload);
  }

  @Test
  void firstDeliveryIsAnnouncedBeforeTheAdapterIsCalled() {
    var runtime = new RecordingRuntime();
    var delegate =
        new Model() {
          @Override
          public Flux<ChatResponse> stream(
              List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
            runtime.order.add("stream");
            return Flux.just(chunk(ChatUsage.builder().inputTokens(1).outputTokens(1).build(),
                TextBlock.builder().text("完成").build()));
          }

          @Override
          public String getModelName() {
            return "delivery-stub";
          }

          @Override
          public int getContextWindowSize() {
            return 0;
          }
        };
    model(delegate, runtime)
        .stream(
            List.of(Msg.builder().textContent("前置交接正文 marker-1").build()),
            List.of(),
            null)
        .blockLast();
    assertEquals(List.of("delivery", "stream"), runtime.order, "归因必须在适配器调用前绑定");
    assertTrue(runtime.deliveries.getFirst().contains("marker-1"), "交付文本必须包含最终请求正文");
  }

  @Test
  void twoMessagesSplitAcrossResultColonAreDeliveredSeparatelyWithoutStitching() {
    var runtime = new RecordingRuntime();
    String full47 = "B".repeat(47);
    String msg1 = "{\"dependencies\":[{\"dependencyNodeId\":\"node-b\",\"result\":";
    String msg2 = "\"" + full47 + "\"}]}";
    var delegate =
        streamingModel(
            List.of(
                chunk(
                    ChatUsage.builder().inputTokens(5).outputTokens(2).build(),
                    TextBlock.builder().text("ok").build())));

    model(delegate, runtime)
        .stream(
            List.of(
                Msg.builder().textContent(msg1).build(),
                Msg.builder().textContent(msg2).build()),
            List.of(),
            null)
        .blockLast();

    assertEquals(1, runtime.deliveredMessageBatches.size());
    assertEquals(
        List.of(msg1, msg2),
        runtime.deliveredMessageBatches.getFirst(),
        "ControlledModel 必须逐条保留 Msg 边界，绝不能先拼成单串再做归因");
  }

  @Test
  void mergesStreamingToolCallFragmentsAndEliminatesPlaceholderEntry() {
    var runtime = new RecordingRuntime();
    var usage = ChatUsage.builder().inputTokens(120).outputTokens(35).build();
    // 真实复现 AgentScope 2.0.4 OpenAI/DeepSeek 流式工具调用分帧格式：
    // 首帧携带 id/name 与空 input，后续参数碎片以 id=""、name="__fragment__"、content 携带 JSON 增量。
    var delegate =
        streamingModel(
            List.of(
                chunk(null, TextBlock.builder().text("我先读取授权文件。").build()),
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("call_read_1")
                        .name("read_authorized_file")
                        .input(Map.of())
                        .content("")
                        .build()),
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("")
                        .name("__fragment__")
                        .input(Map.of())
                        .content("{\"path\":")
                        .build()),
                chunk(
                    usage,
                    ToolUseBlock.builder()
                        .id("")
                        .name("__fragment__")
                        .input(Map.of())
                        .content("\"index.html\"}")
                        .build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    var toolCalls = runtime.payload.responseToolCalls();
    assertEquals(1, toolCalls.size(), "流式碎片必须合并回原工具调用，绝不出现第二个 __fragment__ 条目");
    assertEquals("call_read_1", toolCalls.getFirst().id());
    assertEquals("read_authorized_file", toolCalls.getFirst().name());
    assertEquals("{\"path\":\"index.html\"}", toolCalls.getFirst().argumentsJson());
  }

  @Test
  void mergesMultipleStreamingToolCallsInOrderAndMasksSensitiveArguments() {
    var runtime = new RecordingRuntime();
    var delegate =
        streamingModel(
            List.of(
                // 异常孤立碎片（无前置工具头帧）必须被忽略，绝不污染玻璃盒轨迹。
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("")
                        .name("__fragment__")
                        .input(Map.of())
                        .content("{\"orphan\":true}")
                        .build()),
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("call_1")
                        .name("read_authorized_file")
                        .input(Map.of())
                        .content("{\"path\":\"index.")
                        .build()),
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("")
                        .name("__fragment__")
                        .input(Map.of())
                        .content("html\"}")
                        .build()),
                chunk(
                    null,
                    ToolUseBlock.builder()
                        .id("call_2")
                        .name("http_probe")
                        .input(Map.of())
                        .content("{\"token\":\"sk-1234567890abcdef1234567890\"}")
                        .build())));

    model(delegate, runtime).stream(List.of(), List.of(), null).blockLast();

    var toolCalls = runtime.payload.responseToolCalls();
    assertEquals(2, toolCalls.size());
    assertEquals("call_1", toolCalls.get(0).id());
    assertEquals("read_authorized_file", toolCalls.get(0).name());
    assertEquals("{\"path\":\"index.html\"}", toolCalls.get(0).argumentsJson());
    assertEquals("call_2", toolCalls.get(1).id());
    assertEquals("http_probe", toolCalls.get(1).name());
    assertFalse(
        toolCalls.get(1).argumentsJson().contains("sk-1234567890abcdef1234567890"),
        "拼装后的流式工具参数落盘前仍必须经过敏感字段脱敏");
  }
}
