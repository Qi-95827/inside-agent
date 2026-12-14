package dev.workbench.infrastructure.agentscope;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.assembly.AgentAssemblySnapshot;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.control.ModelCallObservation;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import reactor.core.publisher.Flux;

/** M4：账单 A 只认显式厂商字段；账单 B 是本地前缀诊断，两者绝不互相填充。 */
class ControlledModelCacheObservationTest {

  private static final class CapturingRuntime implements AgentRuntime {
    private final List<ModelCallObservation> observations = new ArrayList<>();
    private String inputText;
    private Integer input;
    private Integer output;

    @Override
    public dev.workbench.framework.trace.ModelHandle beforeModel(ModelKind modelName) { return dev.workbench.framework.trace.ModelHandle.UNBOUND; }

    @Override
    public void modelResult(Integer inputTokens, Integer outputTokens) {
      input = inputTokens;
      output = outputTokens;
    }

    @Override
    public void modelResult(
        Integer inputTokens, Integer outputTokens, ModelCallObservation observation) {
      input = inputTokens;
      output = outputTokens;
      observations.add(observation);
    }

    @Override
    public void beforeModelDelivery(String promptText) {
      inputText = promptText;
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
    public void event(EventType type, String message) {}

    @Override
    public void toolResult(String result) {}

    @Override
    public void toolRejected(String safeMessage) {}
  }

  private static Model responseModel(Map<String, Object> metadata, ChatUsage usage) {
    ChatResponse response =
        ChatResponse.builder()
            .content(List.of(TextBlock.builder().text("ok").build()))
            .metadata(metadata)
            .usage(usage)
            .build();
    return new Model() {
      @Override
      public Flux<ChatResponse> stream(
          List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
        return Flux.just(response);
      }

      @Override
      public String getModelName() {
        return "cache-stub";
      }

      @Override
      public int getContextWindowSize() {
        return 0;
      }
    };
  }

  private static Msg system(String text) {
    return Msg.builder().role(MsgRole.SYSTEM).textContent(text).build();
  }

  private static ControlledModel model(Model delegate, AgentRuntime runtime) {
    return model(delegate, runtime, null, new AtomicReference<>());
  }

  private static ControlledModel model(
      Model delegate,
      AgentRuntime runtime,
      String memorySection,
      AtomicReference<dev.workbench.framework.context.PromptPrefixAnalyzer.Previous> prefixState) {
    return new ControlledModel(
        delegate,
        ModelMode.MOCK,
        runtime,
        new AtomicReference<RuntimeException>(),
        error -> false,
        null,
        dev.workbench.framework.context.CompactionScope.NONE,
        null,
        prefixState,
        memorySection);
  }

  private static ModelCallObservation observe(
      Map<String, Object> metadata, ChatUsage usage, List<Msg> messages) {
    var runtime = new CapturingRuntime();
    model(responseModel(metadata, usage), runtime)
        .stream(messages, List.of(), null)
        .blockLast();
    assertEquals(1, runtime.observations.size());
    return runtime.observations.getFirst();
  }

  @Test
  void deepseekExplicitZeroIsAVendorObservationNotUnreported() {
    var metadata = new HashMap<String, Object>();
    metadata.put("prompt_cache_hit_tokens", 0);
    metadata.put("prompt_cache_miss_tokens", 12);
    var observed = observe(metadata, null, List.of(system("rules")));

    assertEquals("VENDOR_API_DEEPSEEK", observed.cacheBillingSource());
    assertEquals(0, observed.vendorCacheHitTokens());
    assertEquals(12, observed.vendorCacheMissTokens());
    assertNull(observed.vendorCacheWriteTokens());
  }

  @Test
  void openaiNestedCachedTokensAreExtracted() {
    var observed =
        observe(
            Map.of("prompt_tokens_details", Map.of("cached_tokens", 7)),
            null,
            List.of(system("rules")));

    assertEquals("VENDOR_API_OPENAI", observed.cacheBillingSource());
    assertEquals(7, observed.vendorCacheHitTokens());
    assertNull(observed.vendorCacheMissTokens());
  }

  @Test
  void anthropicReadAndCreationTokensAreSeparated() {
    var metadata = new HashMap<String, Object>();
    metadata.put("cache_read_input_tokens", 3);
    metadata.put("cache_creation_input_tokens", 9);
    var observed = observe(metadata, null, List.of(system("rules")));

    assertEquals("VENDOR_API_ANTHROPIC", observed.cacheBillingSource());
    assertEquals(3, observed.vendorCacheHitTokens());
    assertEquals(9, observed.vendorCacheWriteTokens());
  }

  @Test
  void rawZeroWithoutMetadataStaysUnreportedWithNullBillingFields() {
    var usage = ChatUsage.builder().inputTokens(10).outputTokens(2).cachedTokens(0).build();
    var observed = observe(Map.of(), usage, List.of(system("rules")));

    assertEquals("UNREPORTED", observed.cacheBillingSource());
    assertNull(observed.vendorCacheHitTokens());
    assertNull(observed.vendorCacheMissTokens());
    assertNull(observed.vendorCacheWriteTokens());
  }

  @Test
  void positiveAgentScopeCachedTokensIsTheOnlySdkEvidenceAccepted() {
    var usage = ChatUsage.builder().inputTokens(10).outputTokens(2).cachedTokens(4).build();
    var observed = observe(Map.of(), usage, List.of(system("rules")));

    assertEquals("VENDOR_API_AGENTSCOPE", observed.cacheBillingSource());
    assertEquals(4, observed.vendorCacheHitTokens());
  }

  @Test
  void prefixStartsWithoutFakeZeroThenMatchesAndReportsMiddleBreak() {
    var runtime = new CapturingRuntime();
    var controlled =
        model(responseModel(Map.of(), ChatUsage.builder().inputTokens(1).outputTokens(1).build()), runtime);
    var messages = List.of(system("stable rules"), Msg.builder().role(MsgRole.USER).textContent("hello").build());

    controlled.stream(messages, List.of(), null).blockLast();
    controlled.stream(messages, List.of(), null).blockLast();
    controlled
        .stream(
            messages,
            List.of(ToolSchema.builder().name("read_file").description("read").parameters(Map.of()).build()),
            null)
        .blockLast();

    var first = runtime.observations.get(0);
    var second = runtime.observations.get(1);
    var third = runtime.observations.get(2);
    assertNull(first.localPrefixHitRatio(), "首轮不得伪造 0% 命中");
    assertNull(first.prefixBreakBlockIndex());
    assertEquals(1.0, second.localPrefixHitRatio());
    assertNull(second.prefixBreakBlockIndex());
    assertEquals(0.5, third.localPrefixHitRatio());
    assertEquals(2, third.prefixBreakBlockIndex());
    assertEquals(64, first.prefixSha256().length());
  }

  @Test
  void frozenMemoryChangeBreaksPrefixAtBlockOne() {
    var runtime = new CapturingRuntime();
    var prefixState =
        new AtomicReference<dev.workbench.framework.context.PromptPrefixAnalyzer.Previous>();
    var response =
        responseModel(Map.of(), ChatUsage.builder().inputTokens(1).outputTokens(1).build());
    var messages =
        List.of(system("stable rules"), Msg.builder().role(MsgRole.USER).textContent("hello").build());

    model(response, runtime, "frozen memory v1", prefixState)
        .stream(messages, List.of(), null)
        .blockLast();
    model(response, runtime, "frozen memory v2", prefixState)
        .stream(messages, List.of(), null)
        .blockLast();

    var second = runtime.observations.get(1);
    assertEquals(
        1,
        second.prefixBreakBlockIndex(),
        "只有第二块（冻结记忆）变化时，断层必须精确落在 index 1");
    assertEquals(0.25, second.localPrefixHitRatio());
  }
}
