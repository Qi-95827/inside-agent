package dev.workbench.infrastructure.agentscope;

import dev.workbench.domain.EventType;
import dev.workbench.domain.ModelKind;
import dev.workbench.domain.ModelMode;
import dev.workbench.framework.agent.execution.AgentRuntime;
import dev.workbench.framework.context.CompactionRequest;
import dev.workbench.framework.context.CompactionScope;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.context.ContextCompactionHook;
import dev.workbench.framework.context.PromptPrefixAnalyzer;
import dev.workbench.framework.control.ModelCallObservation;
import dev.workbench.framework.model.ModelRateLimitException;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.TraceCorrelation.DispatchOutcome;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ChatUsage;
import io.agentscope.core.model.GenerateOptions;
import io.agentscope.core.model.Model;
import io.agentscope.core.model.ToolSchema;
import java.util.ArrayList;
import java.util.Comparator;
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
              String expanded = ControlledModelCompactionAdapter.expandBlocks(message);
              deliveredMessages.add(expanded);
              inputText.append(expanded).append('\n');
            }
            inputText.append(tools);
            runtime.verifyModelInput(inputText.toString());
            GenerateOptions constrained = ControlledModelCompactionAdapter.constrainedOptions(options, runtime.maxOutputTokens());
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
                      var accumulator = new ControlledModelStreamAccumulator.StreamAccumulator();
                      var blockTracker = new ControlledModelTraceSupport.BlockTracker(dispatch, UUID.randomUUID().toString());
                      // 压缩已结束、网络调用即将发生：每次实际订阅前按消息边界绑定交付归因与完整输入证据。
                      var inputEvidence = ControlledModelTraceSupport.buildInputEvidence(dispatch, request, inboundOrigins);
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
                                      ControlledModelTraceSupport.buildPayload(request, tools, accumulator, breakdown, inboundOrigins);
                                  var outputEvidence =
                                      ControlledModelTraceSupport.buildOutputEvidence(handle, dispatch, accumulator, blockTracker);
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
            .map(ControlledModelCompactionAdapter::expandBlocks)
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
            .map(ControlledModelCompactionAdapter::expandBlocks)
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
      return ControlledModelTraceSupport.TRACE_JSON.writeValueAsString(value);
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
  private ControlledModelCompactionAdapter.Compacted compact(List<Msg> messages) {
    try {
      var scope = compactionScope.withUsage(runtime::auxiliaryModelUsage);
      String previous = incrementalCheckpoint == null ? "" : incrementalCheckpoint.get();
      var request =
          CompactionRequest.of(ControlledModelCompactionAdapter.toContextMessages(messages), delegate.getContextWindowSize(), scope);
      if (previous != null && !previous.isBlank())
        request = request.withPreviousCheckpoint(previous);
      var result = compactionHook.compact(request);
      if (incrementalCheckpoint != null) {
        String anchors = result.breakdown().structuredAnchors();
        if (anchors != null && !anchors.isBlank()) incrementalCheckpoint.set(anchors);
      }
      return new ControlledModelCompactionAdapter.Compacted(ControlledModelCompactionAdapter.rebuild(messages, result.messages()), result.breakdown());
    } catch (dev.workbench.framework.control.StopExecution stop) {
      // 预算/取消类停止信号不能被“压缩失败即降级”吞掉。
      throw stop;
    } catch (RuntimeException ignored) {
      // 压缩适配失败时保留原请求；预算检查仍会阻止超限输入。
      return null;
    }
  }

  /**
   * 把一份流式响应的**净增量**分别推给前端。
   *
   * <p>正文与思考链分成两条通道：思考链不是最终答案，混进正文的「打字机」会让人误以为
   * 那就是答案。两者都只走瞬态 SSE，不落库；落库事实由完成时的透视快照承担。
   *
   * <p>只推净增量而不是原始帧内容：部分兼容网关每帧都返回累积全文，直接转发会让前端
   * 把同一段话反复拼接。净增量由累积器统一计算，供应商语义差异被收敛在一处。
   */
  private void emitDeltas(ControlledModelStreamAccumulator.StreamDeltas deltas) {
    if (deltas == null) return;
    if (deltas.text() != null && !deltas.text().isEmpty()) runtime.modelDelta(deltas.text());
    if (deltas.reasoning() != null && !deltas.reasoning().isEmpty())
      runtime.modelReasoningDelta(deltas.reasoning());
  }
}
