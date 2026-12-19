package dev.workbench.infrastructure.agentscope;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.context.CompactionRequest;
import dev.workbench.framework.context.CompactionScope;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.context.ContextCompactionHook;
import dev.workbench.framework.context.ContextMessage;
import dev.workbench.framework.context.PromptPrefixAnalyzer;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.model.ModelRateLimitException;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.EvidenceCaptureModels;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedBlock;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedOrigin;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelOutputEvidence;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.framework.trace.ToolOrigin;
import dev.workbench.framework.trace.TraceCorrelation.DispatchOutcome;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.TraceCorrelation.OriginStatus;
import dev.workbench.framework.trace.TraceCorrelation.TraceGapCode;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import io.agentscope.core.agent.accumulator.ToolCallsAccumulator;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Predicate;
import reactor.core.publisher.Flux;

/**
 * AgentScope Model 包装器：每次真实请求前执行预算检查、四级上下文压缩并记录用量。
 *
 * <p>{@code compactionScope} 携带当前运行标识、BYOK 连接与用量回调：压缩发生在后台线程，没有 HTTP 会话，只有显式透传才能避免 L2 摘要回退到 {@code
 * LOCAL} 默认连接而盗用他人密钥与额度。
 */
public record ControlledModel(
    Model delegate,
    ModelMode mode,
    AgentRuntime runtime,
    AtomicReference<RuntimeException> failure,
    Predicate<Throwable> rateLimitRejection,
    ContextCompactionHook compactionHook,
    CompactionScope compactionScope,
    AtomicReference<String> incrementalCheckpoint,
    AtomicReference<PromptPrefixAnalyzer.Previous> prefixState,
    /** 调度器冻结的记忆召回正文；空串表示本次没有召回记忆。 */
    String memorySection)
    implements Model {

  /** 兼容旧装配：没有冻结记忆正文时按空块处理。 */
  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Predicate<Throwable> rateLimitRejection,
      ContextCompactionHook compactionHook,
      CompactionScope compactionScope,
      AtomicReference<String> incrementalCheckpoint,
      AtomicReference<PromptPrefixAnalyzer.Previous> prefixState) {
    this(
        delegate,
        mode,
        runtime,
        failure,
        rateLimitRejection,
        compactionHook,
        compactionScope,
        incrementalCheckpoint,
        prefixState,
        null);
  }

  public ControlledModel {
    memorySection = memorySection == null ? "" : memorySection;
  }

  /** 兼容旧装配：没有跨轮前缀状态时每次按首轮处理。 */
  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Predicate<Throwable> rateLimitRejection,
      ContextCompactionHook compactionHook,
      CompactionScope compactionScope,
      AtomicReference<String> incrementalCheckpoint) {
    this(
        delegate,
        mode,
        runtime,
        failure,
        rateLimitRejection,
        compactionHook,
        compactionScope,
        incrementalCheckpoint,
        null);
  }
  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure) {
    this(delegate, mode, runtime, failure, error -> false, null, CompactionScope.NONE, null);
  }

  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Predicate<Throwable> rateLimitRejection) {
    this(delegate, mode, runtime, failure, rateLimitRejection, null, CompactionScope.NONE, null);
  }

  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Predicate<Throwable> rateLimitRejection,
      ContextCompactionHook compactionHook) {
    this(
        delegate,
        mode,
        runtime,
        failure,
        rateLimitRejection,
        compactionHook,
        CompactionScope.NONE,
        null);
  }

  public ControlledModel(
      Model delegate,
      ModelMode mode,
      AgentRuntime runtime,
      AtomicReference<RuntimeException> failure,
      Predicate<Throwable> rateLimitRejection,
      ContextCompactionHook compactionHook,
      CompactionScope compactionScope) {
    this(
        delegate,
        mode,
        runtime,
        failure,
        rateLimitRejection,
        compactionHook,
        compactionScope,
        null);
  }

  public String getModelName() {
    return delegate.getModelName();
  }

  @Override
  public boolean supportsNativeStructuredOutput() {
    return delegate.supportsNativeStructuredOutput();
  }

  @Override
  public boolean supportsNativeStructuredOutputWithTools() {
    return delegate.supportsNativeStructuredOutputWithTools();
  }

  @Override
  public int getContextWindowSize() {
    return delegate.getContextWindowSize();
  }

  public Flux<ChatResponse> stream(
      List<Msg> messages, List<ToolSchema> tools, GenerateOptions options) {
    return Flux.defer(
        () -> {
          // SDK 可能收到工具错误后继续推理；已记录的停止信号必须先阻止新的调用。
          var stopped = failure.get();
          if (stopped != null) return Flux.error(stopped);
          try {
            ModelHandle rawHandle = runtime.beforeModel(ModelKind.forMode(mode));
            ModelHandle handle = rawHandle == null ? ModelHandle.UNBOUND : rawHandle;
            List<Msg> effective = messages;
            ContextBreakdown context = null;
            if (compactionHook != null && delegate.getContextWindowSize() > 0) {
              var compacted = compact(messages);
              if (compacted != null) {
                effective = compacted.messages();
                context = compacted.breakdown();
                if (context.compacted()) runtime.contextCompacted(context);
              }
            }
            // 输入体积校验必须计入工具返回值：只统计正文会让超限输入直接打到供应商侧。
            StringBuilder inputText = new StringBuilder();
            List<String> deliveredMessages = new ArrayList<>(effective.size());
            for (Msg message : effective) {
              String expanded = expandBlocks(message);
              deliveredMessages.add(expanded);
              inputText.append(expanded).append('\n');
            }
            inputText.append(tools);
            runtime.verifyModelInput(inputText.toString());
            GenerateOptions constrained = constrainedOptions(options, runtime.maxOutputTokens());
            runtime.event(EventType.MODEL_STARTED, "AgentScope 开始模型调用：" + delegate.getModelName());
            ContextBreakdown breakdown = context;
            List<Msg> request = effective;
            var inboundOrigins =
                AgentScopeTraceMetadata.inspectInboundToolResults(request, handle.scope());
            PromptPrefixAnalyzer.Analysis prefix = analyzePrefix(request, tools);
            AtomicInteger dispatchSeq = new AtomicInteger(0);
            AtomicBoolean reservationReleased = new AtomicBoolean(false);
            // 累积器、派发序数与终态锁必须与订阅同寿命：重订阅或取消旧流后迟到回调不得污染后续尝试。
            return Flux.defer(
                    () -> {
                      int ordinal = dispatchSeq.getAndIncrement();
                      Dispatch dispatch = new Dispatch(handle, ordinal);
                      AtomicReference<DispatchOutcome> outcome =
                          new AtomicReference<>(DispatchOutcome.PREPARED);
                      AtomicReference<ChatResponse> latest = new AtomicReference<>();
                      AtomicReference<ChatUsage> latestUsage = new AtomicReference<>();
                      var accumulator = new StreamAccumulator();
                      var blockTracker = new BlockTracker(dispatch, UUID.randomUUID().toString());
                      // 压缩已结束、网络调用即将发生：每次实际订阅前按消息边界绑定交付归因与完整输入证据。
                      var inputEvidence = buildInputEvidence(dispatch, request, inboundOrigins);
                      runtime.beforeModelDelivery(
                          dispatch, deliveredMessages, inboundOrigins, inputEvidence);
                      outcome.compareAndSet(DispatchOutcome.PREPARED, DispatchOutcome.ATTEMPTED);
                      return delegate
                          .stream(request, tools, constrained)
                          .<ChatResponse>handle(
                              (response, sink) -> {
                                if (outcome.get() != DispatchOutcome.ATTEMPTED) return;
                                ChatResponse enriched = blockTracker.trackAndEnrich(response);
                                latest.set(enriched);
                                if (enriched.getUsage() != null)
                                  latestUsage.set(enriched.getUsage());
                                var deltas = accumulator.accept(enriched);
                                emitDeltas(deltas);
                                sink.next(enriched);
                              })
                          .doOnComplete(
                              () -> {
                                if (!outcome.compareAndSet(
                                    DispatchOutcome.ATTEMPTED, DispatchOutcome.RESPONDED)) return;
                                try {
                                  if (latest.get() == null)
                                    throw new IllegalStateException("模型未返回响应。");
                                  runtime.modelFinishReason(accumulator.finishReason());
                                  var usage = latestUsage.get();
                                  var observation = observation(latest.get(), usage, prefix);
                                  Integer inputTokens =
                                      usage == null ? null : usage.getInputTokens();
                                  Integer outputTokens =
                                      usage == null ? null : usage.getOutputTokens();
                                  var payload =
                                      buildPayload(request, tools, accumulator, breakdown, inboundOrigins);
                                  var outputEvidence =
                                      buildOutputEvidence(handle, dispatch, accumulator, blockTracker);
                                  if (handle.hasCallId()) {
                                    runtime.modelResult(
                                        handle, inputTokens, outputTokens, observation);
                                    runtime.modelTrace(handle, dispatch, payload, outputEvidence);
                                  } else {
                                    runtime.modelResult(inputTokens, outputTokens, observation);
                                    runtime.modelTrace(handle, dispatch, payload, outputEvidence);
                                  }
                                  runtime.modelDispatchCompleted(
                                      dispatch,
                                      blockTracker.assignedRefs(),
                                      blockTracker.overallStatus());
                                  runtime.event(EventType.MODEL_FINISHED, "AgentScope 模型已返回。");
                                } catch (RuntimeException e) {
                                  failure.set(e);
                                  throw e;
                                }
                              })
                          .onErrorMap(
                              error -> {
                                if (outcome.compareAndSet(
                                        DispatchOutcome.ATTEMPTED, DispatchOutcome.FAILED)
                                    || outcome.compareAndSet(
                                        DispatchOutcome.PREPARED, DispatchOutcome.FAILED)) {
                                  // 失败或取消时仅通过 CAS 释放一次预留，避免重订阅/迟到回调重复释放。
                                  if (reservationReleased.compareAndSet(false, true))
                                    releaseReservation();
                                  runtime.modelDispatchFailed(dispatch, error);
                                }
                                if (latest.get() != null || !rateLimitRejection.test(error))
                                  return error;
                                var rejected = new ModelRateLimitException();
                                // 使用安全消息传播拒绝原因，不将供应商响应正文写入轨迹。
                                failure.compareAndSet(null, rejected);
                                return failure.get();
                              })
                          .doOnCancel(
                              () -> {
                                if (outcome.compareAndSet(
                                        DispatchOutcome.ATTEMPTED, DispatchOutcome.CANCELLED)
                                    || outcome.compareAndSet(
                                        DispatchOutcome.PREPARED, DispatchOutcome.CANCELLED)) {
                                  if (reservationReleased.compareAndSet(false, true))
                                    releaseReservation();
                                  runtime.modelDispatchCancelled(dispatch);
                                }
                              });
                    });
          } catch (RuntimeException e) {
            // beforeModel 已经预留费用；此处的停止信号/输入校验异常同样必须释放预留。
            releaseReservation();
            failure.set(e);
            return Flux.error(e);
          }
        });
  }

  /**
   * 账单 B：按 4 个稳定块计算本地前缀指纹。
   *
   * <p>第二块使用调度器冻结的记忆召回正文；没有召回时为空串。工具 Schema 按名称排序，
   * 保证同一装配的工具顺序不会制造假断层。首轮 ratio/breakIndex 为 null。
   */
  private PromptPrefixAnalyzer.Analysis analyzePrefix(List<Msg> messages, List<ToolSchema> tools) {
    String systemRules =
        (messages == null ? List.<Msg>of() : messages).stream()
            .filter(message -> message.getRole() == MsgRole.SYSTEM)
            .map(ControlledModel::expandBlocks)
            .collect(java.util.stream.Collectors.joining("\n"));
    String sortedTools =
        (tools == null ? List.<ToolSchema>of() : tools).stream()
            .filter(java.util.Objects::nonNull)
            .sorted(
                Comparator.comparing(
                    ToolSchema::getName, Comparator.nullsFirst(String::compareTo)))
            .map(
                tool ->
                    nullSafe(tool.getName())
                        + "\u0000"
                        + nullSafe(tool.getDescription())
                        + "\u0000"
                        + jsonText(tool.getParameters())
                        + "\u0000"
                        + jsonText(tool.getOutputSchema()))
            .collect(java.util.stream.Collectors.joining("\n"));
    String dynamicMessages =
        (messages == null ? List.<Msg>of() : messages).stream()
            .filter(message -> message.getRole() != MsgRole.SYSTEM)
            .map(ControlledModel::expandBlocks)
            .collect(java.util.stream.Collectors.joining("\n"));
    List<String> blocks = List.of(systemRules, memorySection, sortedTools, dynamicMessages);
    PromptPrefixAnalyzer.Previous previous = prefixState == null ? null : prefixState.get();
    PromptPrefixAnalyzer.Analysis analysis = PromptPrefixAnalyzer.analyze(blocks, previous);
    if (prefixState != null) prefixState.set(analysis.asPrevious());
    return analysis;
  }

  /**
   * 账单 A：只采信显式厂商原生 usage 字段；AgentScope 的 int 0 不能证明“厂商上报了 0”。
   *
   * <p>没有原生 metadata 且 cachedTokens 严格大于 0 时才记录 SDK 实报；其余一律
   * UNREPORTED + null。绝不用账单 B 的本地命中率填充 A。
   */
  private static ModelCallObservation observation(
      ChatResponse response,
      ChatUsage usage,
      PromptPrefixAnalyzer.Analysis prefix) {
    Integer hit = null;
    Integer miss = null;
    Integer write = null;
    String source = "UNREPORTED";
    Map<String, Object> metadata = response == null ? null : response.getMetadata();
    if (metadata != null) {
      Integer deepseekHit = integer(metadata.get("prompt_cache_hit_tokens"));
      Integer deepseekMiss = integer(metadata.get("prompt_cache_miss_tokens"));
      if (deepseekHit != null || deepseekMiss != null) {
        source = "VENDOR_API_DEEPSEEK";
        hit = deepseekHit;
        miss = deepseekMiss;
      } else {
        Integer openaiHit = openaiCachedTokens(metadata);
        if (openaiHit != null) {
          source = "VENDOR_API_OPENAI";
          hit = openaiHit;
        } else {
          Integer anthropicRead = integer(metadata.get("cache_read_input_tokens"));
          Integer anthropicWrite = integer(metadata.get("cache_creation_input_tokens"));
          if (anthropicRead != null || anthropicWrite != null) {
            source = "VENDOR_API_ANTHROPIC";
            hit = anthropicRead;
            write = anthropicWrite;
          }
        }
      }
    }
    if ("UNREPORTED".equals(source) && usage != null && usage.getCachedTokens() > 0) {
      source = "VENDOR_API_AGENTSCOPE";
      hit = usage.getCachedTokens();
    }
    return new ModelCallObservation(
        hit,
        miss,
        write,
        source,
        prefix.prefixSha256(),
        prefix.localPrefixHitRatio(),
        prefix.prefixBreakBlockIndex());
  }

  private static Integer openaiCachedTokens(Map<String, Object> metadata) {
    Object details = metadata.get("prompt_tokens_details");
    if (details instanceof Map<?, ?> map) {
      Integer cached = integer(map.get("cached_tokens"));
      if (cached != null) return cached;
    }
    return integer(metadata.get("prompt_tokens_details.cached_tokens"));
  }

  private static Integer integer(Object value) {
    if (value instanceof Number number) return number.intValue();
    if (value instanceof String text && !text.isBlank()) {
      try {
        return Integer.valueOf(text.trim());
      } catch (NumberFormatException ignored) {
        return null;
      }
    }
    return null;
  }

  private static String jsonText(Object value) {
    if (value == null) return "";
    try {
      return TRACE_JSON.writeValueAsString(value);
    } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
      return String.valueOf(value);
    }
  }

  private static String nullSafe(String value) {
    return value == null ? "" : value;
  }

  /** 失败/取消时释放本轮的模型费用预留；运行时自身保证重复释放是幂等的。 */
  private void releaseReservation() {
    runtime.modelFailed();
  }

  /**
   * 调用四级压缩并把结果映射回 AgentScope 消息。
   *
   * <p>保留下来的消息按 {@code originalIndex} 精确复用原对象，{@code tool_use}/{@code tool_result} 等结构化
   * 块不会丢失；只有被压缩器改写或新生成的文本才重建消息。上一轮 L2 检查点会被带入下一轮做增量合并。
   */
  private Compacted compact(List<Msg> messages) {
    try {
      var scope = compactionScope.withUsage(runtime::auxiliaryModelUsage);
      String previous = incrementalCheckpoint == null ? "" : incrementalCheckpoint.get();
      var request =
          CompactionRequest.of(toContextMessages(messages), delegate.getContextWindowSize(), scope);
      if (previous != null && !previous.isBlank())
        request = request.withPreviousCheckpoint(previous);
      var result = compactionHook.compact(request);
      if (incrementalCheckpoint != null) {
        String anchors = result.breakdown().structuredAnchors();
        if (anchors != null && !anchors.isBlank()) incrementalCheckpoint.set(anchors);
      }
      return new Compacted(rebuild(messages, result.messages()), result.breakdown());
    } catch (dev.workbench.framework.control.StopExecution stop) {
      // 预算/取消类停止信号不能被“压缩失败即降级”吞掉。
      throw stop;
    } catch (RuntimeException ignored) {
      // 压缩适配失败时保留原请求；预算检查仍会阻止超限输入。
      return null;
    }
  }

  /**
   * 把 SDK 消息完整展开为可压缩文本，并记录原始下标。
   *
   * <p>只取 {@code getTextContent()} 会丢掉 {@code ToolUseBlock} 的名称/参数与 {@code ToolResultBlock}
   * 的返回值：上下文估算严重偏低、压缩看不到工具语义、玻璃盒快照也无法还原。
   */
  private static List<ContextMessage> toContextMessages(List<Msg> messages) {
    var result = new ArrayList<ContextMessage>(messages.size());
    for (int index = 0; index < messages.size(); index++) {
      var message = messages.get(index);
      ToolOrigin origin = AgentScopeTraceMetadata.extractSingleToolOrigin(message);
      List<ToolOrigin> derived = AgentScopeTraceMetadata.inspectSummaryDerivedOrigins(message);
      List<dev.workbench.framework.context.AgentInput.Origin> verifiedInputs =
          verifiedInputOrigins(message);
      result.add(
          new ContextMessage(
              message.getRole() == null ? "USER" : message.getRole().name(),
              message.getName(),
              expandBlocks(message),
              toolCallIdOf(message),
              index,
              origin,
              derived,
              verifiedInputs));
    }
    return result;
  }

  /** 读取并校验正文 SHA-256 的 {@code inputOrigins}；校验失败立即丢弃，防止旧来源串位。 */
  private static List<dev.workbench.framework.context.AgentInput.Origin> verifiedInputOrigins(
      Msg message) {
    var origins = AgentScopeTraceMetadata.readInputOrigins(message);
    if (origins.isEmpty()) return List.of();
    String expectedSha = AgentScopeTraceMetadata.inputOriginTextSha256(message);
    if (expectedSha == null) return List.copyOf(origins);
    String candidateText = null;
    if (message.getContent() != null && !message.getContent().isEmpty()) {
      candidateText = expandSingleBlock(message.getContent().getFirst());
    } else if (message.getTextContent() != null) {
      candidateText = message.getTextContent();
    }
    if (candidateText == null) return List.of();
    String actualSha = Utf8CodepointChunker.sha256Utf8(candidateText);
    if (expectedSha.equals(actualSha)) return List.copyOf(origins);
    String expandedSha = Utf8CodepointChunker.sha256Utf8(expandBlocks(message));
    return expectedSha.equals(expandedSha) ? List.copyOf(origins) : List.of();
  }

  /**
   * 把一条消息的全部结构化块展开成可估算、可脱敏的文本。
   *
   * <p>压缩、输入体积校验与玻璃盒快照必须使用同一份展开结果：只取 {@code getTextContent()} 会漏掉 {@code tool_use} 的参数与 {@code
   * tool_result} 的返回值，既低估体积也让快照失真。
   */
  private static String expandBlocks(Msg message) {
    if (message.getContent() == null)
      return message.getTextContent() == null ? "" : message.getTextContent();
    var text = new StringBuilder();
    for (ContentBlock block : message.getContent()) {
      text.append(expandSingleBlock(block));
    }
    if (text.isEmpty() && message.getTextContent() != null) return message.getTextContent();
    return text.toString();
  }

  private static String expandSingleBlock(ContentBlock block) {
    if (block == null) return "";
    if (block instanceof TextBlock textBlock) {
      return textBlock.getText() != null ? textBlock.getText() : "";
    }
    if (block instanceof ToolUseBlock use) {
      Object input = use.getInput();
      String args = input == null ? "{}" : String.valueOf(TRACE_JSON.valueToTree(input));
      return "[tool_use name="
          + use.getName()
          + " id="
          + use.getId()
          + " args="
          + args
          + "]\n";
    }
    if (block instanceof ToolResultBlock toolResult) {
      var sb = new StringBuilder("[tool_result id=").append(toolResult.getId()).append("] ");
      if (toolResult.getOutput() != null) {
        for (ContentBlock output : toolResult.getOutput()) {
          if (output instanceof TextBlock outputText && outputText.getText() != null)
            sb.append(outputText.getText());
          else sb.append("[block ").append(output.getClass().getSimpleName()).append(']');
        }
      }
      return sb.append('\n').toString();
    }
    return "[block " + block.getClass().getSimpleName() + ']';
  }

  /** 工具结果优先：一条消息同时含调用与结果时，结果 id 才是配对依据。 */
  private static String toolCallIdOf(Msg message) {
    if (message.getContent() == null) return null;
    for (ContentBlock block : message.getContent())
      if (block instanceof ToolResultBlock result && result.getId() != null) return result.getId();
    for (ContentBlock block : message.getContent())
      if (block instanceof ToolUseBlock use && use.getId() != null) return use.getId();
    return null;
  }

  /**
   * 逐条还原压缩后的消息。
   *
   * <p>优先按下标复用原始 {@code Msg}（保留全部结构化块）；只有被改写或新生成的消息才重新构建， 并且工具结果会带原 {@code callId}
   * 重建，确保调用与结果仍然成对。旧实现用「角色 + 正文」队列复用， 相同正文的相邻消息会串位。
   */
  private static List<Msg> rebuild(List<Msg> original, List<ContextMessage> compacted) {
    var result = new ArrayList<Msg>(compacted.size());
    for (var message : compacted) {
      Integer index = message.originalIndex();
      if (index != null && index >= 0 && index < original.size()) {
        result.add(original.get(index));
        continue;
      }
      MsgRole role;
      try {
        role = MsgRole.valueOf(message.role());
      } catch (IllegalArgumentException e) {
        role = MsgRole.USER;
      }
      var builder = Msg.builder().role(role).name(message.name());
      if (role == MsgRole.TOOL && message.toolCallId() != null) {
        // 工具结果必须以 ToolResultBlock 重建：既保持调用配对，也避免 textContent 再叠加一个 TextBlock；
        // 若单条卸载/截断改写显式保留了 ToolOrigin，以 DERIVED_FROM 元数据传递，缺失时不猜边。
        Map<String, Object> resultMeta =
            message.toolOrigin() == null
                ? Map.of()
                : AgentScopeTraceMetadata.derivedToolResultMetadata(message.toolOrigin());
        builder.content(
            ToolResultBlock.builder()
                .id(message.toolCallId())
                .name(message.name())
                .output(TextBlock.builder().text(message.content()).build())
                .metadata(resultMeta)
                .build());
      } else {
        builder.textContent(message.content());
        var mergedMetadata = new LinkedHashMap<String, Object>();
        if (!message.derivedOrigins().isEmpty()) {
          mergedMetadata.putAll(
              AgentScopeTraceMetadata.summaryDerivedMsgMetadata(message.derivedOrigins()));
        }
        if (!message.inputOrigins().isEmpty()) {
          mergedMetadata.putAll(
              AgentScopeTraceMetadata.inputOriginMetadata(
                  message.inputOrigins(), message.content()));
        }
        if (!mergedMetadata.isEmpty()) {
          builder.metadata(mergedMetadata);
        }
      }
      result.add(builder.build());
    }
    return result;
  }

  private record Compacted(List<Msg> messages, ContextBreakdown breakdown) {}

  /**
   * 按价格版本的输出上界收紧请求；已有更小上限时保留更小值。
   *
   * <p>同时设置 maxTokens 和 maxCompletionTokens，覆盖不同供应方的字段约定。该约束仍以供应方实际遵守情况为界，超支由结算账本记录。
   */
  private static GenerateOptions constrainedOptions(GenerateOptions options, Integer maxOutput) {
    if (maxOutput == null || maxOutput < 1) return options;
    Integer existingMax = options == null ? null : options.getMaxTokens();
    Integer existingCompletion = options == null ? null : options.getMaxCompletionTokens();
    int cap = maxOutput;
    if (existingMax != null) cap = Math.min(cap, existingMax);
    if (existingCompletion != null) cap = Math.min(cap, existingCompletion);
    var limit = GenerateOptions.builder().maxTokens(cap).maxCompletionTokens(cap).build();
    return GenerateOptions.mergeOptions(limit, options);
  }

  private static final ObjectMapper TRACE_JSON = new ObjectMapper();

  /**
   * 把一份流式响应的**净增量**分别推给前端。
   *
   * <p>正文与思考链分成两条通道：思考链不是最终答案，混进正文的「打字机」会让人误以为
   * 那就是答案。两者都只走瞬态 SSE，不落库；落库事实由完成时的透视快照承担。
   *
   * <p>只推净增量而不是原始帧内容：部分兼容网关每帧都返回累积全文，直接转发会让前端
   * 把同一段话反复拼接。净增量由累积器统一计算，供应商语义差异被收敛在一处。
   */
  private void emitDeltas(StreamDeltas deltas) {
    if (deltas == null) return;
    if (deltas.text() != null && !deltas.text().isEmpty()) runtime.modelDelta(deltas.text());
    if (deltas.reasoning() != null && !deltas.reasoning().isEmpty())
      runtime.modelReasoningDelta(deltas.reasoning());
  }

  /** 单帧带来的净增量：正文与思考链各自独立，可能任一为空。 */
  private record StreamDeltas(String text, String reasoning) {
    private static final StreamDeltas EMPTY = new StreamDeltas("", "");

    boolean isEmpty() {
      return text.isEmpty() && reasoning.isEmpty();
    }
  }

  /**
   * 一次模型调用的增量累积器。
   *
   * <p>流式模式下每个 {@code ChatResponse} 只带一个增量片段，不能再像非流式那样「取最后一个
   * 响应」当结果；否则玻璃盒只会记录到最后几个字。这里把全部片段累积成完整响应。
   *
   * <p>同时兼容两类供应商：只发增量的（OpenAI 标准）和每帧发累积全文的。判据是
   * 「新片段以已累积内容开头且不更短」——那是累积语义，直接替换而不是追加。
   */
  private static final class StreamAccumulator {
    private final StringBuilder content = new StringBuilder();
    private final StringBuilder reasoning = new StringBuilder();
    // 直接复用 AgentScope 同款 ToolCallsAccumulator：流式 OpenAI/DeepSeek 供应商会把工具参数拆成
    // id=""、name="__fragment__"、原文在 content 中的碎片帧，手写按 id 覆盖的 Map 会把参数丢成 {}
    // 并多出幽灵 __fragment__ 条目。
    private final ToolCallsAccumulator toolUses = new ToolCallsAccumulator();
    private int chunks;
    private String finishReason;

    /**
     * 吸收一帧，并返回这一帧带来的**净增量**。
     *
     * <p>净增量与「累积后全文」解耦：增量型供应商直接得到片段本身，累积型供应商得到
     * 「新全文去掉旧全文」的尾巴。前端的打字机因此不需要知道供应商用的是哪种语义。
     */
    StreamDeltas accept(ChatResponse response) {
      if (response == null) return StreamDeltas.EMPTY;
      chunks++;
      if (response.getFinishReason() != null
          && !response.getFinishReason().isBlank()
          && !SensitiveDataMasker.isTruncatedFinishReason(finishReason)) {
        finishReason = response.getFinishReason();
      }
      if (response.getContent() == null) return StreamDeltas.EMPTY;
      var textDelta = new StringBuilder();
      var reasoningDelta = new StringBuilder();
      for (ContentBlock block : response.getContent()) {
        if (block instanceof TextBlock text) textDelta.append(append(content, text.getText()));
        else if (block instanceof ThinkingBlock thinking)
          reasoningDelta.append(append(reasoning, thinking.getThinking()));
        else if (block instanceof ToolUseBlock use) toolUses.add(use);
      }
      return new StreamDeltas(textDelta.toString(), reasoningDelta.toString());
    }

    /**
     * 追加片段并返回净增量。
     *
     * <p>判据是「新片段以已累积内容开头且不更短」——那是累积语义，此时净增量是尾部差集，
     * 否则按增量语义直接追加。
     */
    private static String append(StringBuilder target, String fragment) {
      if (fragment == null || fragment.isEmpty()) return "";
      String current = target.toString();
      if (!current.isEmpty()
          && fragment.length() >= current.length()
          && fragment.startsWith(current)) {
        String delta = fragment.substring(current.length());
        target.setLength(0);
        target.append(fragment);
        return delta;
      }
      target.append(fragment);
      return fragment;
    }

    String content() {
      return content.toString();
    }

    String reasoning() {
      return reasoning.toString();
    }

    List<ToolUseBlock> toolUses() {
      var resolved = new ArrayList<ToolUseBlock>();
      for (ToolUseBlock block : toolUses.getAllAccumulatedToolCalls()) {
        // 过滤无对应头帧的孤立占位碎片，避免在玻璃盒里出现幽灵 __fragment__ 条目。
        if (block == null || block.getName() == null || block.getName().isBlank()) continue;
        if (block.getName().startsWith("__")) continue;
        resolved.add(block);
      }
      return resolved;
    }

    boolean streamed() {
      return chunks > 1;
    }

    String finishReason() {
      return finishReason;
    }
  }

  /** 提取发给模型的消息切片、工具 Schema 以及原始响应/工具决策，脱敏后供玻璃盒透视使用。 */
  private static GlassboxModels.ModelCallPayload buildPayload(
      List<Msg> messages,
      List<ToolSchema> tools,
      StreamAccumulator accumulator,
      ContextBreakdown context,
      List<InboundToolResultOrigin> inboundOrigins) {
    boolean truncated = false;
    var originsByPos = indexOriginsByPosition(inboundOrigins);
    var reqMessages = new ArrayList<GlassboxModels.PromptMessage>();
    if (messages != null) {
      for (int msgIndex = 0; msgIndex < messages.size(); msgIndex++) {
        Msg msg = messages.get(msgIndex);
        // 玻璃盒必须看到真实请求内容：工具调用参数与工具返回值同样是模型输入的一部分。
        String text = expandBlocks(msg);
        var safe = SensitiveDataMasker.maskAndTruncate(text, 16_384);
        if (safe.truncated()) truncated = true;
        String role = msg.getRole() == null ? "USER" : msg.getRole().name();
        String safeName = msg.getName() == null ? null : SensitiveDataMasker.mask(msg.getName());
        var blockRefs = extractPromptBlockRefs(msgIndex, msg, originsByPos);
        reqMessages.add(
            new GlassboxModels.PromptMessage(role, safeName, safe.text(), text.length(), blockRefs));
      }
    }
    var reqTools = new ArrayList<GlassboxModels.ToolSchemaView>();
    if (tools != null) {
      for (ToolSchema tool : tools) {
        String safeName = tool.getName() == null ? null : SensitiveDataMasker.mask(tool.getName());
        var safeDesc = SensitiveDataMasker.maskAndTruncate(tool.getDescription(), 8_192);
        if (safeDesc.truncated()) truncated = true;
        String params = safeJson(tool.getParameters());
        var safeParams =
            dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(TRACE_JSON, params, 8_192);
        if (safeParams.truncated()) truncated = true;
        reqTools.add(
            new GlassboxModels.ToolSchemaView(safeName, safeDesc.text(), safeParams.text()));
      }
    }
    String responseText = accumulator == null ? "" : accumulator.content();
    String reasoningText = accumulator == null ? "" : accumulator.reasoning();
    var toolCalls = new ArrayList<GlassboxModels.ToolCallDecision>();
    if (accumulator != null) {
      for (ToolUseBlock tub : accumulator.toolUses()) {
        String safeName = tub.getName() == null ? null : SensitiveDataMasker.mask(tub.getName());
        String args = safeJson(tub.getInput());
        var safeArgs =
            dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(TRACE_JSON, args, 8_192);
        if (safeArgs.truncated()) truncated = true;
        toolCalls.add(
            new GlassboxModels.ToolCallDecision(tub.getId(), safeName, safeArgs.text()));
      }
    }
    boolean truncatedByModel =
        accumulator != null
            && SensitiveDataMasker.isTruncatedFinishReason(accumulator.finishReason());
    var safeResp = SensitiveDataMasker.maskResponseAndTruncate(responseText, 32_768, truncatedByModel);
    if (safeResp.truncated()) truncated = true;
    var safeReasoning =
        SensitiveDataMasker.maskResponseAndTruncate(reasoningText, 32_768, truncatedByModel);
    if (safeReasoning.truncated()) truncated = true;
    return new GlassboxModels.ModelCallPayload(
        reqMessages,
        reqTools,
        safeResp.text(),
        toolCalls,
        truncated,
        context,
        safeReasoning.text(),
        accumulator != null && accumulator.streamed());
  }

  private static Map<String, InboundToolResultOrigin> indexOriginsByPosition(
      List<InboundToolResultOrigin> inboundOrigins) {
    if (inboundOrigins == null || inboundOrigins.isEmpty()) return Map.of();
    var map = new HashMap<String, InboundToolResultOrigin>(inboundOrigins.size());
    for (InboundToolResultOrigin origin : inboundOrigins) {
      if (origin != null) map.put(origin.messageIndex() + ":" + origin.blockIndex(), origin);
    }
    return map;
  }

  private static List<GlassboxModels.PromptBlockRef> extractPromptBlockRefs(
      int msgIndex, Msg msg, Map<String, InboundToolResultOrigin> originsByPos) {
    if (msg == null) return List.of();
    var refs = new ArrayList<GlassboxModels.PromptBlockRef>();
    List<ContentBlock> content = msg.getContent();
    if (content != null) {
      for (int blockIndex = 0; blockIndex < content.size(); blockIndex++) {
        ContentBlock block = content.get(blockIndex);
        if (block instanceof ToolResultBlock result) {
          var inbound = originsByPos.get(msgIndex + ":" + blockIndex);
          RequestRef reqRef = inbound == null ? null : inbound.requestRef();
          refs.add(
              new GlassboxModels.PromptBlockRef(
                  blockIndex,
                  "TOOL_RESULT",
                  reqRef == null ? null : reqRef.requestRef(),
                  SensitiveDataMasker.mask(result.getId()),
                  inbound == null ? null : inbound.sourceToolCallId(),
                  inbound == null || inbound.status() == null ? "UNKNOWN" : inbound.status().name(),
                  inbound == null || inbound.gapCode() == null ? null : inbound.gapCode().name()));
        } else if (block instanceof ToolUseBlock tub) {
          var res = AgentScopeTraceMetadata.readRequestRef(tub);
          RequestRef reqRef = res.requestRef();
          refs.add(
              new GlassboxModels.PromptBlockRef(
                  blockIndex,
                  "TOOL_USE",
                  reqRef == null ? null : reqRef.requestRef(),
                  SensitiveDataMasker.mask(tub.getId()),
                  null,
                  res.status().name(),
                  res.gapCode() == null ? null : res.gapCode().name()));
        } else {
          refs.add(
              new GlassboxModels.PromptBlockRef(
                  blockIndex,
                  block instanceof ThinkingBlock ? "REASONING" : "TEXT",
                  null,
                  null,
                  null,
                  "DIRECT",
                  null));
        }
      }
    }
    int extraIdx = content == null ? 0 : content.size();
    for (ToolOrigin derived : AgentScopeTraceMetadata.inspectSummaryDerivedOrigins(msg)) {
      RequestRef reqRef = derived.request();
      refs.add(
          new GlassboxModels.PromptBlockRef(
              extraIdx++,
              "SUMMARY_DERIVED",
              reqRef == null ? null : reqRef.requestRef(),
              reqRef == null ? null : SensitiveDataMasker.mask(reqRef.providerToolCallId()),
              derived.toolCallId(),
              OriginStatus.DERIVED_FROM.name(),
              TraceGapCode.SUMMARIZED_DERIVATION.name()));
    }
    return List.copyOf(refs);
  }

  /** 构建全量脱敏模型输入 JSON 与逐块精确 UTF-8 字节范围，不套用旧 16KB 截断上限。 */
  private static ModelDeliveryEvidence buildInputEvidence(
      Dispatch dispatch, List<Msg> messages, List<InboundToolResultOrigin> inboundOrigins) {
    var originsByPos = indexOriginsByPosition(inboundOrigins);
    var blocks = new ArrayList<CapturedBlock>();
    var capturedOrigins = new ArrayList<CapturedOrigin>();
    var writer = new Utf8JsonAccumulator();
    writer.append("{\"messages\":[");
    String overallGap = null;
    if (messages != null) {
      for (int msgIndex = 0; msgIndex < messages.size(); msgIndex++) {
        if (msgIndex > 0) writer.append(",");
        Msg msg = messages.get(msgIndex);
        var inputOrigins = AgentScopeTraceMetadata.readInputOrigins(msg);
        String expectedInputTextSha = AgentScopeTraceMetadata.inputOriginTextSha256(msg);
        String role = msg.getRole() == null ? "USER" : msg.getRole().name();
        String safeName = msg.getName() == null ? null : SensitiveDataMasker.mask(msg.getName());
        writer.append("{\"role\":");
        writer.append(safeJson(role));
        writer.append(",\"name\":");
        writer.append(safeJson(safeName));
        writer.append(",\"blocks\":[");
        List<ContentBlock> content = msg.getContent();
        boolean firstBlock = true;
        if (content != null && !content.isEmpty()) {
          for (int blockIndex = 0; blockIndex < content.size(); blockIndex++) {
            ContentBlock cb = content.get(blockIndex);
            if (!firstBlock) writer.append(",");
            firstBlock = false;
            var blockMap = new LinkedHashMap<String, Object>();
            String kind;
            String reqRef = null;
            String providerId = null;
            String srcToolId = null;
            String coverage = "COMPLETE";
            if (cb instanceof ToolResultBlock result) {
              kind = "TOOL_RESULT";
              var inbound = originsByPos.get(msgIndex + ":" + blockIndex);
              RequestRef ref = inbound == null ? null : inbound.requestRef();
              reqRef = ref == null ? null : ref.requestRef();
              providerId = SensitiveDataMasker.mask(result.getId());
              srcToolId = inbound == null ? null : inbound.sourceToolCallId();
              OriginStatus st = inbound == null ? OriginStatus.UNKNOWN : inbound.status();
              if (st == OriginStatus.AMBIGUOUS || st == OriginStatus.UNKNOWN) {
                coverage = "UNKNOWN";
                if (overallGap == null && inbound != null && inbound.gapCode() != null) {
                  overallGap = inbound.gapCode().name();
                } else if (overallGap == null) {
                  overallGap = TraceGapCode.MISSING_TOOL_ORIGIN.name();
                }
              }
              blockMap.put("blockKind", kind);
              blockMap.put("toolName", SensitiveDataMasker.mask(result.getName()));
              blockMap.put("providerToolCallId", providerId);
              blockMap.put("sourceToolCallId", srcToolId);
              blockMap.put("requestRef", reqRef);
              blockMap.put("originStatus", st.name());
              if (inbound != null && inbound.gapCode() != null) {
                blockMap.put("gapCode", inbound.gapCode().name());
              }
              blockMap.put("text", SensitiveDataMasker.mask(expandSingleBlock(result)));
            } else if (cb instanceof ToolUseBlock tub) {
              kind = "TOOL_USE";
              var res = AgentScopeTraceMetadata.readRequestRef(tub);
              reqRef = res.requestRef() == null ? null : res.requestRef().requestRef();
              providerId = SensitiveDataMasker.mask(tub.getId());
              blockMap.put("blockKind", kind);
              blockMap.put("toolName", SensitiveDataMasker.mask(tub.getName()));
              blockMap.put("providerToolCallId", providerId);
              blockMap.put("requestRef", reqRef);
              blockMap.put("arguments", SensitiveDataMasker.mask(safeJson(tub.getInput())));
            } else if (cb instanceof ThinkingBlock thinking) {
              kind = "REASONING";
              blockMap.put("blockKind", kind);
              blockMap.put("text", SensitiveDataMasker.mask(thinking.getThinking()));
            } else {
              kind = "TEXT";
              blockMap.put("blockKind", kind);
              blockMap.put("text", SensitiveDataMasker.mask(expandSingleBlock(cb)));
            }
            String blockJson = safeJson(blockMap);
            long startByte = writer.byteOffset();
            writer.append(blockJson);
            long endByte = writer.byteOffset();
              blocks.add(
                  new CapturedBlock(
                    msgIndex,
                    blockIndex,
                    role,
                    kind,
                    reqRef,
                    providerId,
                    srcToolId,
                    Utf8CodepointChunker.sha256Utf8(blockJson),
                    startByte,
                      endByte,
                      coverage));
            if (blockIndex == 0
                && "USER".equals(role)
                && "TEXT".equals(kind)
                && !inputOrigins.isEmpty()
                && (expectedInputTextSha == null
                    || expectedInputTextSha.equals(
                        Utf8CodepointChunker.sha256Utf8(expandSingleBlock(cb))))) {
              for (var origin : inputOrigins) {
                capturedOrigins.add(
                    new CapturedOrigin(
                        msgIndex,
                        blockIndex,
                        origin.inputOrdinal(),
                        origin.receiverAttemptId(),
                        origin.dependencyNodeId(),
                        origin.sourceKind(),
                        origin.sourceNodeId(),
                        origin.sourceExecutionId(),
                        origin.fieldKind(),
                        origin.receiptKey(),
                        origin.relationKind(),
                        origin.schemaVersion()));
              }
            }
          }
        }
        int extraIdx = content == null ? 0 : content.size();
        for (ToolOrigin derived : AgentScopeTraceMetadata.inspectSummaryDerivedOrigins(msg)) {
          if (!firstBlock) writer.append(",");
          firstBlock = false;
          RequestRef ref = derived.request();
          var blockMap = new LinkedHashMap<String, Object>();
          blockMap.put("blockKind", "SUMMARY_DERIVED");
          blockMap.put("sourceToolCallId", derived.toolCallId());
          blockMap.put("requestRef", ref == null ? null : ref.requestRef());
          String providerId =
              ref == null ? null : SensitiveDataMasker.mask(ref.providerToolCallId());
          blockMap.put("providerToolCallId", providerId);
          String blockJson = safeJson(blockMap);
          long startByte = writer.byteOffset();
          writer.append(blockJson);
          long endByte = writer.byteOffset();
          blocks.add(
              new CapturedBlock(
                  msgIndex,
                  extraIdx++,
                  role,
                  "SUMMARY_DERIVED",
                  ref == null ? null : ref.requestRef(),
                  providerId,
                  derived.toolCallId(),
                  Utf8CodepointChunker.sha256Utf8(blockJson),
                  startByte,
                  endByte,
                  "COMPLETE"));
        }
        writer.append("]}");
      }
    }
    writer.append("]}");
    return new ModelDeliveryEvidence(
        dispatch, "JSON", "RECONSTRUCTED", writer.text(), overallGap, blocks, capturedOrigins);
  }

  /** 构建全量脱敏模型响应 JSON 与每个响应块的精确 UTF-8 字节范围。 */
  private static ModelOutputEvidence buildOutputEvidence(
      ModelHandle handle,
      Dispatch dispatch,
      StreamAccumulator accumulator,
      BlockTracker blockTracker) {
    var blocks = new ArrayList<CapturedBlock>();
    var writer = new Utf8JsonAccumulator();
    String maskedResp =
        SensitiveDataMasker.mask(accumulator == null ? "" : accumulator.content());
    String maskedReasoning =
        SensitiveDataMasker.mask(accumulator == null ? "" : accumulator.reasoning());
    writer.append("{\"content\":");
    long textStart = writer.byteOffset();
    String contentJson = safeJson(maskedResp);
    writer.append(contentJson);
    long textEnd = writer.byteOffset();
    int blockSeq = 0;
    if (!maskedResp.isEmpty()) {
      blocks.add(
          new CapturedBlock(
              0,
              blockSeq++,
              "ASSISTANT",
              "TEXT",
              null,
              null,
              null,
              Utf8CodepointChunker.sha256Utf8(contentJson),
              textStart,
              textEnd,
              "COMPLETE"));
    }
    writer.append(",\"reasoning\":");
    long reasonStart = writer.byteOffset();
    String reasonJson = safeJson(maskedReasoning);
    writer.append(reasonJson);
    long reasonEnd = writer.byteOffset();
    if (!maskedReasoning.isEmpty()) {
      blocks.add(
          new CapturedBlock(
              0,
              blockSeq++,
              "ASSISTANT",
              "REASONING",
              null,
              null,
              null,
              Utf8CodepointChunker.sha256Utf8(reasonJson),
              reasonStart,
              reasonEnd,
              "COMPLETE"));
    }
    writer.append(",\"toolCalls\":[");
    String overallGap = null;
    if (accumulator != null) {
      List<ToolUseBlock> uses = accumulator.toolUses();
      for (int i = 0; i < uses.size(); i++) {
        if (i > 0) writer.append(",");
        ToolUseBlock tub = uses.get(i);
        var resolution = AgentScopeTraceMetadata.readRequestRef(tub);
        RequestRef reqRef = resolution.requestRef();
        String providerId = SensitiveDataMasker.mask(tub.getId());
        var callMap = new LinkedHashMap<String, Object>();
        callMap.put("blockIndex", i);
        callMap.put("requestRef", reqRef == null ? null : reqRef.requestRef());
        callMap.put("providerToolCallId", providerId);
        callMap.put("name", SensitiveDataMasker.mask(tub.getName()));
        callMap.put(
            "argumentsJson",
            dev.workbench.framework.trace.JsonLeafMasker.maskAndTruncate(
                    TRACE_JSON, safeJson(tub.getInput()), 1_048_576)
                .text());
        String callJson = safeJson(callMap);
        long callStart = writer.byteOffset();
        writer.append(callJson);
        long callEnd = writer.byteOffset();
        String cov = resolution.status() == OriginStatus.VERIFIED ? "COMPLETE" : "UNKNOWN";
        if (!"COMPLETE".equals(cov) && overallGap == null && resolution.gapCode() != null) {
          overallGap = resolution.gapCode().name();
        }
        blocks.add(
            new CapturedBlock(
                0,
                blockSeq++,
                "ASSISTANT",
                "TOOL_USE",
                reqRef == null ? null : reqRef.requestRef(),
                providerId,
                null,
                Utf8CodepointChunker.sha256Utf8(callJson),
                callStart,
                callEnd,
                cov));
      }
    }
    if (blockTracker != null && blockTracker.overallStatus() == OriginStatus.AMBIGUOUS && overallGap == null) {
      overallGap = TraceGapCode.DUPLICATE_PROVIDER_TOOL_CALL_ID.name();
    }
    writer.append("]}");
    return new ModelOutputEvidence(
        handle, dispatch, "JSON", "RECONSTRUCTED", writer.text(), overallGap, blocks);
  }

  private static final class Utf8JsonAccumulator {
    private final StringBuilder sb = new StringBuilder();
    private long bytes;

    void append(String fragment) {
      if (fragment == null || fragment.isEmpty()) return;
      sb.append(fragment);
      bytes += Utf8CodepointChunker.utf8LengthLong(fragment);
    }

    long byteOffset() {
      return bytes;
    }

    String text() {
      return sb.toString();
    }
  }

  private static String safeJson(Object value) {
    if (value == null) return "{}";
    try {
      return TRACE_JSON.writeValueAsString(value);
    } catch (Exception e) {
      return String.valueOf(value);
    }
  }

  /**
   * 单次派发内的逻辑工具请求块追踪器。
   *
   * <p>为每个稳定块分配幂等的 {@link RequestRef} 并通过 {@code metadata} 旁路携带；若同派发出现
   * 重复供应方 ID 或无稳定块边界（例如多个同名无 ID 调用），显式标为歧义而不猜边。
   */
  private static final class BlockTracker {
    private final Dispatch dispatch;
    private final String fallbackSeed;
    private final Map<String, RequestRef> assignedByKey = new LinkedHashMap<>();
    private final Map<String, TrackedBlockState> blockStates = new HashMap<>();
    private final Set<String> ambiguousKeys = new HashSet<>();
    private final Map<String, TraceGapCode> ambiguousGaps = new HashMap<>();
    private int nextBlockIndex = 0;
    private String lastBlockKey;

    private BlockTracker(Dispatch dispatch, String fallbackSeed) {
      this.dispatch = dispatch;
      this.fallbackSeed = fallbackSeed;
    }

    ChatResponse trackAndEnrich(ChatResponse response) {
      if (response == null || response.getContent() == null || response.getContent().isEmpty()) {
        return response;
      }
      boolean hasToolUse = false;
      for (ContentBlock block : response.getContent()) {
        if (block instanceof ToolUseBlock) {
          hasToolUse = true;
          break;
        }
      }
      if (!hasToolUse) return response;

      var seenInChunk = new HashSet<String>();
      var updated = new ArrayList<ContentBlock>(response.getContent().size());
      for (ContentBlock block : response.getContent()) {
        if (!(block instanceof ToolUseBlock tub)) {
          updated.add(block);
          continue;
        }
        updated.add(processToolUse(tub, seenInChunk));
      }
      return ChatResponse.builder()
          .id(response.getId())
          .content(updated)
          .usage(response.getUsage())
          .metadata(response.getMetadata())
          .finishReason(response.getFinishReason())
          .build();
    }

    private ToolUseBlock processToolUse(ToolUseBlock tub, Set<String> seenInChunk) {
      String name = tub.getName();
      String id = tub.getId();
      boolean isPlaceholder = name != null && name.startsWith("__");
      if (isPlaceholder) {
        if (lastBlockKey == null) {
          return AgentScopeTraceMetadata.attachRequestGap(
              tub, TraceGapCode.MISSING_STABLE_BLOCK_BOUNDARY);
        }
        if (ambiguousKeys.contains(lastBlockKey)) {
          return AgentScopeTraceMetadata.attachRequestGap(tub, ambiguousGaps.get(lastBlockKey));
        }
        TrackedBlockState state = blockStates.get(lastBlockKey);
        if (state != null) state.appendFragment(tub);
        return tub;
      }

      boolean hasProviderId = id != null && !id.isBlank();
      if (hasProviderId) {
        String key = "id:" + id.strip();
        if (ambiguousKeys.contains(key)) {
          lastBlockKey = key;
          return AgentScopeTraceMetadata.attachRequestGap(tub, ambiguousGaps.get(key));
        }
        if (seenInChunk.contains(key)) {
          return markAmbiguous(key, tub, TraceGapCode.DUPLICATE_PROVIDER_TOOL_CALL_ID);
        }
        TrackedBlockState existing = blockStates.get(key);
        if (existing != null) {
          if (!Objects.equals(existing.name, name) || existing.isCompleteCallBoundary(tub)) {
            return markAmbiguous(key, tub, TraceGapCode.DUPLICATE_PROVIDER_TOOL_CALL_ID);
          }
          existing.appendFragment(tub);
          seenInChunk.add(key);
          lastBlockKey = key;
          return AgentScopeTraceMetadata.attachRequestRef(tub, assignedByKey.get(key));
        }
        RequestRef ref = RequestRef.forBlock(dispatch, nextBlockIndex++, id.strip(), fallbackSeed);
        assignedByKey.put(key, ref);
        blockStates.put(key, TrackedBlockState.from(name, tub));
        seenInChunk.add(key);
        lastBlockKey = key;
        return AgentScopeTraceMetadata.attachRequestRef(tub, ref);
      }

      // 无供应方 ID：若缺工具名或同派发出现多个同名无 ID 块，ToolCallsAccumulator 会合并或失配，不得猜边。
      if (name == null || name.isBlank()) {
        return AgentScopeTraceMetadata.attachRequestGap(
            tub, TraceGapCode.MISSING_STABLE_BLOCK_BOUNDARY);
      }
      String key = "name:" + name.strip();
      if (ambiguousKeys.contains(key)) {
        lastBlockKey = key;
        return AgentScopeTraceMetadata.attachRequestGap(tub, ambiguousGaps.get(key));
      }
      if (seenInChunk.contains(key) || blockStates.containsKey(key)) {
        return markAmbiguous(key, tub, TraceGapCode.MISSING_STABLE_BLOCK_BOUNDARY);
      }
      RequestRef ref = RequestRef.forBlock(dispatch, nextBlockIndex++, null, fallbackSeed);
      assignedByKey.put(key, ref);
      blockStates.put(key, TrackedBlockState.from(name, tub));
      seenInChunk.add(key);
      lastBlockKey = key;
      return AgentScopeTraceMetadata.attachRequestRef(tub, ref);
    }

    private ToolUseBlock markAmbiguous(String key, ToolUseBlock tub, TraceGapCode gapCode) {
      ambiguousKeys.add(key);
      ambiguousGaps.put(key, gapCode);
      assignedByKey.remove(key);
      lastBlockKey = key;
      return AgentScopeTraceMetadata.attachRequestGap(tub, gapCode);
    }

    List<RequestRef> assignedRefs() {
      return List.copyOf(assignedByKey.values());
    }

    OriginStatus overallStatus() {
      return ambiguousKeys.isEmpty() ? OriginStatus.VERIFIED : OriginStatus.AMBIGUOUS;
    }

    private static final class TrackedBlockState {
      private final String name;
      private final StringBuilder raw = new StringBuilder();
      private boolean hasInput;

      private TrackedBlockState(String name, boolean hasInput, String content) {
        this.name = name;
        this.hasInput = hasInput;
        if (content != null) this.raw.append(content);
      }

      static TrackedBlockState from(String name, ToolUseBlock tub) {
        boolean inputPresent = tub.getInput() != null && !tub.getInput().isEmpty();
        return new TrackedBlockState(name, inputPresent, tub.getContent());
      }

      void appendFragment(ToolUseBlock tub) {
        if (tub.getInput() != null && !tub.getInput().isEmpty()) hasInput = true;
        if (tub.getContent() != null) raw.append(tub.getContent());
      }

      boolean isCompleteCallBoundary(ToolUseBlock incoming) {
        if (hasInput && incoming.getInput() != null && !incoming.getInput().isEmpty()) return true;
        String existing = raw.toString().strip();
        boolean existingCompleteJson =
            existing.startsWith("{") && existing.endsWith("}") && existing.length() >= 2;
        if (!existingCompleteJson) return false;
        boolean incomingHasArgs =
            (incoming.getInput() != null && !incoming.getInput().isEmpty())
                || (incoming.getContent() != null && !incoming.getContent().isBlank());
        return incomingHasArgs;
      }
    }
  }
}
