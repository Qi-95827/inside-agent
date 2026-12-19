package dev.workbench.infrastructure.agentscope;

import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.Scope;
import dev.workbench.framework.trace.ToolOrigin;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.TraceCorrelation.OriginStatus;
import dev.workbench.framework.trace.TraceCorrelation.RequestRefResolution;
import dev.workbench.framework.trace.TraceCorrelation.TraceGapCode;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * AgentScope {@code metadata} 旁路载体读写工具。
 *
 * <p>OpenAI/DeepSeek 等标准协议转换器仅读取 {@code thoughtSignature}、{@code reasoning_details} 与 {@code
 * cache_control}，不会把自定义 {@code insideagent_*} 键序列化进模型请求体；持久化会话序列化（Jackson）可原样往返。
 */
final class AgentScopeTraceMetadata {
  static final String KEY_REQUEST_REF = "insideagent_request_ref";
  static final String KEY_REQUEST_AMBIGUOUS = "insideagent_request_ambiguous";
  static final String KEY_REQUEST_GAP = "insideagent_request_gap";
  static final String KEY_TOOL_ORIGIN = "insideagent_tool_origin";
  static final String KEY_DERIVED_ORIGIN = "insideagent_derived_origin";
  static final String KEY_DERIVED_ORIGINS = "insideagent_derived_origins";
  static final String KEY_INPUT_ORIGINS = "insideagent_input_origins";
  static final String KEY_INPUT_ORIGIN_TEXT_SHA256 = "insideagent_input_origin_text_sha256";

  private AgentScopeTraceMetadata() {}

  /** 把已验证的 {@link RequestRef} 附加到 {@link ToolUseBlock} 元数据，保留既有字段与签名。 */
  static ToolUseBlock attachRequestRef(ToolUseBlock block, RequestRef ref) {
    var metadata = new LinkedHashMap<String, Object>();
    if (block.getMetadata() != null) metadata.putAll(block.getMetadata());
    metadata.remove(KEY_REQUEST_AMBIGUOUS);
    metadata.remove(KEY_REQUEST_GAP);
    metadata.put(KEY_REQUEST_REF, encodeRequestRef(ref));
    return ToolUseBlock.builder()
        .id(block.getId())
        .name(block.getName())
        .input(block.getInput())
        .content(block.getContent())
        .metadata(metadata)
        .state(block.getState())
        .build();
  }

  /** 标记该工具请求块存在歧义或缺少稳定边界：清除确定引用并写入不可被覆盖的歧义标记。 */
  static ToolUseBlock attachRequestGap(ToolUseBlock block, TraceGapCode gapCode) {
    var metadata = new LinkedHashMap<String, Object>();
    if (block.getMetadata() != null) metadata.putAll(block.getMetadata());
    metadata.remove(KEY_REQUEST_REF);
    metadata.put(KEY_REQUEST_AMBIGUOUS, Boolean.TRUE);
    metadata.put(KEY_REQUEST_GAP, gapCode.name());
    return ToolUseBlock.builder()
        .id(block.getId())
        .name(block.getName())
        .input(block.getInput())
        .content(block.getContent())
        .metadata(metadata)
        .state(block.getState())
        .build();
  }

  /**
   * 在进入异步调度线程前从 {@link ToolUseBlock} 解析请求引用；存在歧义或缺失时不猜边。
   */
  static RequestRefResolution readRequestRef(ToolUseBlock block) {
    if (block == null) return RequestRefResolution.missing(null);
    String providerId = block.getId();
    Map<String, Object> metadata = block.getMetadata();
    if (metadata == null || metadata.isEmpty()) {
      return RequestRefResolution.missing(providerId);
    }
    if (Boolean.TRUE.equals(metadata.get(KEY_REQUEST_AMBIGUOUS))) {
      TraceGapCode gap = parseGapCode(metadata.get(KEY_REQUEST_GAP));
      return RequestRefResolution.ambiguous(gap, providerId);
    }
    RequestRef ref = decodeRequestRef(metadata.get(KEY_REQUEST_REF));
    if (ref == null) return RequestRefResolution.missing(providerId);
    return RequestRefResolution.verified(ref);
  }

  /** 构造工具结果块携带的 {@link ToolOrigin}（或显式歧义/缺口标记）元数据。 */
  static Map<String, Object> toolOriginMetadata(
      UUID toolCallId, RequestRefResolution resolution) {
    var metadata = new LinkedHashMap<String, Object>();
    String callIdText = toolCallId == null ? null : toolCallId.toString();
    if (resolution != null && resolution.status() == OriginStatus.AMBIGUOUS) {
      metadata.put(KEY_REQUEST_AMBIGUOUS, Boolean.TRUE);
      if (resolution.gapCode() != null)
        metadata.put(KEY_REQUEST_GAP, resolution.gapCode().name());
      if (callIdText != null) {
        metadata.put(KEY_TOOL_ORIGIN, encodeToolOrigin(new ToolOrigin(callIdText, null)));
      }
      return Map.copyOf(metadata);
    }
    RequestRef ref = resolution == null ? null : resolution.requestRef();
    if (callIdText != null || ref != null) {
      metadata.put(KEY_TOOL_ORIGIN, encodeToolOrigin(new ToolOrigin(callIdText, ref)));
    }
    if (resolution != null && resolution.gapCode() != null) {
      metadata.put(KEY_REQUEST_GAP, resolution.gapCode().name());
    }
    return Map.copyOf(metadata);
  }

  /** 为 L1/L3 改写重建的 {@link ToolResultBlock} 构造保留来源与派生标记的元数据。 */
  static Map<String, Object> derivedToolResultMetadata(ToolOrigin origin) {
    if (origin == null) return Map.of();
    var metadata = new LinkedHashMap<String, Object>();
    metadata.put(KEY_TOOL_ORIGIN, encodeToolOrigin(origin));
    metadata.put(KEY_DERIVED_ORIGIN, Boolean.TRUE);
    metadata.put(KEY_REQUEST_GAP, TraceGapCode.SUMMARIZED_DERIVATION.name());
    return Map.copyOf(metadata);
  }

  /**
   * 把 2.2 B 批可选来源提示放在初始用户消息 metadata 上；仅内存旁路，不拼入 textContent。
   * 与工具来源共用 SDK 的 Msg.metadata 往返；最终块落点由 ControlledModel 读取真实消息时解析。
   */
  static Map<String, Object> inputOriginMetadata(List<AgentInput.Origin> origins) {
    return inputOriginMetadata(origins, null);
  }

  /**
   * 带初始输入正文摘要的 metadata：若后续上下文压缩、改写或重排把同一 metadata 带到了内容已变的
   * 消息上，ControlledModel 比对摘要失败并诚实丢弃来源，不把旧来源绑到新文字。
   */
  static Map<String, Object> inputOriginMetadata(List<AgentInput.Origin> origins, String initialText) {
    if (origins == null || origins.isEmpty()) return Map.of();
    var encoded = new ArrayList<Map<String, Object>>(origins.size());
    for (var origin : origins) {
      if (origin == null) continue;
      var map = new LinkedHashMap<String, Object>();
      map.put("receiverAttemptId", origin.receiverAttemptId());
      map.put("dependencyNodeId", origin.dependencyNodeId());
      map.put("sourceKind", origin.sourceKind());
      map.put("sourceNodeId", origin.sourceNodeId());
      map.put("sourceExecutionId", origin.sourceExecutionId());
      map.put("inputOrdinal", origin.inputOrdinal());
      map.put("fieldKind", origin.fieldKind());
      if (origin.receiptKey() != null) map.put("receiptKey", origin.receiptKey());
      map.put("relationKind", origin.relationKind());
      map.put("schemaVersion", origin.schemaVersion());
      encoded.add(map);
    }
    if (encoded.isEmpty()) return Map.of();
    var metadata = new LinkedHashMap<String, Object>();
    metadata.put(KEY_INPUT_ORIGINS, List.copyOf(encoded));
    if (initialText != null)
      metadata.put(KEY_INPUT_ORIGIN_TEXT_SHA256, Utf8CodepointChunker.sha256Utf8(initialText));
    return metadata;
  }

  /** 只接受 64 位小写十六进制摘要；旧 metadata 没有该键时返回 null（兼容旧测试/记录）。 */
  static String inputOriginTextSha256(Msg message) {
    if (message == null || message.getMetadata() == null) return null;
    Object raw = message.getMetadata().get(KEY_INPUT_ORIGIN_TEXT_SHA256);
    if (raw instanceof String text && text.matches("[0-9a-f]{64}")) return text;
    return null;
  }

  /** 只读解析初始用户消息 metadata；任何格式异常都整条丢弃，不按文本猜测来源。 */
  static List<AgentInput.Origin> readInputOrigins(Msg message) {
    if (message == null || message.getMetadata() == null) return List.of();
    Object raw = message.getMetadata().get(KEY_INPUT_ORIGINS);
    if (!(raw instanceof List<?> rows) || rows.isEmpty()) return List.of();
    var result = new ArrayList<AgentInput.Origin>();
    for (var row : rows) {
      if (!(row instanceof Map<?, ?> map)) continue;
      try {
        result.add(
            new AgentInput.Origin(
                text(map.get("receiverAttemptId")),
                text(map.get("dependencyNodeId")),
                text(map.get("sourceKind")),
                text(map.get("sourceNodeId")),
                text(map.get("sourceExecutionId")),
                number(map.get("inputOrdinal")),
                text(map.get("fieldKind")),
                text(map.get("receiptKey")),
                text(map.get("relationKind")),
                number(map.get("schemaVersion"))));
      } catch (RuntimeException ignored) {
        // 缺少必填身份或类型不对的候选整条不采，不把残片补成强证据。
      }
    }
    return result;
  }

  private static String text(Object raw) {
    return raw instanceof String s && !s.isBlank() ? s : null;
  }

  private static int number(Object raw) {
    return raw instanceof Number n ? n.intValue() : -1;
  }

  /** 为 L2 摘要消息附加 {@code DERIVED_FROM} 来源集合，不宣称原块仍被直接消费。 */
  static Map<String, Object> summaryDerivedMsgMetadata(List<ToolOrigin> derivedOrigins) {
    if (derivedOrigins == null || derivedOrigins.isEmpty()) return Map.of();
    var list = new ArrayList<Map<String, Object>>(derivedOrigins.size());
    for (ToolOrigin origin : derivedOrigins) {
      if (origin != null) list.add(encodeToolOrigin(origin));
    }
    return list.isEmpty() ? Map.of() : Map.of(KEY_DERIVED_ORIGINS, List.copyOf(list));
  }

  /** 从单条消息中提取单个精确 {@link ToolOrigin}（仅当消息含单个工具结果块且未歧义时返回）。 */
  static ToolOrigin extractSingleToolOrigin(Msg message) {
    if (message == null || message.getContent() == null) return null;
    ToolOrigin found = null;
    for (ContentBlock block : message.getContent()) {
      if (block instanceof ToolResultBlock result) {
        if (found != null) return null;
        if (result.getMetadata() == null) return null;
        if (Boolean.TRUE.equals(result.getMetadata().get(KEY_REQUEST_AMBIGUOUS))) return null;
        found = decodeToolOrigin(result.getMetadata().get(KEY_TOOL_ORIGIN));
      }
    }
    return found;
  }

  /**
   * 下一轮模型交付前逐消息、逐 {@link ToolResultBlock} 读取原始关联。
   *
   * <p>如果供应方/平台作用域不匹配、元数据被剥离或存在歧义，绝不按 {@code ToolResultBlock.getId()} 兜底猜边。
   */
  static List<InboundToolResultOrigin> inspectInboundToolResults(
      List<Msg> messages, Scope currentScope) {
    if (messages == null || messages.isEmpty()) return List.of();
    var origins = new ArrayList<InboundToolResultOrigin>();
    for (int msgIndex = 0; msgIndex < messages.size(); msgIndex++) {
      Msg message = messages.get(msgIndex);
      if (message == null || message.getContent() == null) continue;
      List<ContentBlock> blocks = message.getContent();
      for (int blockIndex = 0; blockIndex < blocks.size(); blockIndex++) {
        ContentBlock block = blocks.get(blockIndex);
        if (!(block instanceof ToolResultBlock result)) continue;
        origins.add(classifyToolResult(msgIndex, blockIndex, result, currentScope));
      }
    }
    return List.copyOf(origins);
  }

  /** 提取消息级（如 L2 摘要检查点）记录的 {@code DERIVED_FROM} 来源集合。 */
  static List<ToolOrigin> inspectSummaryDerivedOrigins(Msg message) {
    if (message == null || message.getMetadata() == null) return List.of();
    Object raw = message.getMetadata().get(KEY_DERIVED_ORIGINS);
    if (!(raw instanceof List<?> items)) return List.of();
    var origins = new ArrayList<ToolOrigin>(items.size());
    for (Object item : items) {
      ToolOrigin decoded = decodeToolOrigin(item);
      if (decoded != null) origins.add(decoded);
    }
    return List.copyOf(origins);
  }

  private static InboundToolResultOrigin classifyToolResult(
      int msgIndex, int blockIndex, ToolResultBlock result, Scope currentScope) {
    String providerId = result.getId();
    Map<String, Object> metadata = result.getMetadata();
    if (metadata == null || metadata.isEmpty()) {
      return new InboundToolResultOrigin(
          msgIndex, blockIndex, providerId, null, null, OriginStatus.UNKNOWN, TraceGapCode.MISSING_TOOL_ORIGIN);
    }
    if (Boolean.TRUE.equals(metadata.get(KEY_REQUEST_AMBIGUOUS))) {
      return new InboundToolResultOrigin(
          msgIndex,
          blockIndex,
          providerId,
          null,
          null,
          OriginStatus.AMBIGUOUS,
          parseGapCode(metadata.get(KEY_REQUEST_GAP)));
    }
    ToolOrigin origin = decodeToolOrigin(metadata.get(KEY_TOOL_ORIGIN));
    if (origin == null || origin.toolCallId() == null) {
      return new InboundToolResultOrigin(
          msgIndex, blockIndex, providerId, null, null, OriginStatus.UNKNOWN, TraceGapCode.MISSING_TOOL_ORIGIN);
    }
    RequestRef ref = origin.request();
    if (currentScope != null
        && currentScope.runId() != null
        && ref != null
        && !currentScope.matchesRun(ref.dispatch().scope().runId())) {
      return new InboundToolResultOrigin(
          msgIndex, blockIndex, providerId, null, null, OriginStatus.UNKNOWN, TraceGapCode.SCOPE_MISMATCH);
    }
    if (Boolean.TRUE.equals(metadata.get(KEY_DERIVED_ORIGIN))) {
      return new InboundToolResultOrigin(
          msgIndex,
          blockIndex,
          providerId,
          origin.toolCallId(),
          null,
          OriginStatus.DERIVED_FROM,
          TraceGapCode.SUMMARIZED_DERIVATION);
    }
    if (ref == null) {
      return new InboundToolResultOrigin(
          msgIndex,
          blockIndex,
          providerId,
          null,
          null,
          OriginStatus.UNKNOWN,
          parseGapCode(metadata.get(KEY_REQUEST_GAP)));
    }
    return new InboundToolResultOrigin(
        msgIndex, blockIndex, providerId, origin.toolCallId(), ref, OriginStatus.VERIFIED, null);
  }

  static Map<String, Object> encodeRequestRef(RequestRef ref) {
    var scope = ref.dispatch().scope();
    var scopeMap = new LinkedHashMap<String, Object>();
    putIfNotNull(scopeMap, "runId", scope.runId());
    putIfNotNull(scopeMap, "planVersionId", scope.planVersionId());
    putIfNotNull(scopeMap, "nodeId", scope.nodeId());
    putIfNotNull(scopeMap, "attemptId", scope.attemptId());
    putIfNotNull(scopeMap, "agentId", scope.agentId());
    putIfNotNull(scopeMap, "branchId", scope.branchId());

    var map = new LinkedHashMap<String, Object>();
    map.put("scope", Map.copyOf(scopeMap));
    putIfNotNull(map, "modelCallId", ref.dispatch().modelCallId());
    map.put("dispatchOrdinal", ref.dispatch().dispatchOrdinal());
    map.put("responseBlockIndex", ref.responseBlockIndex());
    map.put("requestRef", ref.requestRef());
    putIfNotNull(map, "providerToolCallId", ref.providerToolCallId());
    return Map.copyOf(map);
  }

  static RequestRef decodeRequestRef(Object raw) {
    if (!(raw instanceof Map<?, ?> map)) return null;
    String reqRef = stringOrNull(map.get("requestRef"));
    if (reqRef == null) return null;
    Integer dispatchOrdinal = intOrNull(map.get("dispatchOrdinal"));
    Integer blockIndex = intOrNull(map.get("responseBlockIndex"));
    if (dispatchOrdinal == null || blockIndex == null || dispatchOrdinal < 0 || blockIndex < 0)
      return null;
    Scope scope = Scope.EMPTY;
    if (map.get("scope") instanceof Map<?, ?> s) {
      scope =
          new Scope(
              stringOrNull(s.get("runId")),
              stringOrNull(s.get("planVersionId")),
              stringOrNull(s.get("nodeId")),
              stringOrNull(s.get("attemptId")),
              stringOrNull(s.get("agentId")),
              stringOrNull(s.get("branchId")));
    }
    ModelHandle handle = new ModelHandle(scope, stringOrNull(map.get("modelCallId")));
    Dispatch dispatch = new Dispatch(handle, dispatchOrdinal);
    return new RequestRef(
        dispatch, blockIndex, reqRef, stringOrNull(map.get("providerToolCallId")));
  }

  static Map<String, Object> encodeToolOrigin(ToolOrigin origin) {
    var map = new LinkedHashMap<String, Object>();
    putIfNotNull(map, "toolCallId", origin.toolCallId());
    if (origin.request() != null) map.put("request", encodeRequestRef(origin.request()));
    return Map.copyOf(map);
  }

  static ToolOrigin decodeToolOrigin(Object raw) {
    if (!(raw instanceof Map<?, ?> map)) return null;
    String toolCallId = stringOrNull(map.get("toolCallId"));
    RequestRef ref = decodeRequestRef(map.get("request"));
    if (toolCallId == null && ref == null) return null;
    return new ToolOrigin(toolCallId, ref);
  }

  private static TraceGapCode parseGapCode(Object raw) {
    if (raw == null) return TraceGapCode.MISSING_REQUEST_REF;
    try {
      return TraceGapCode.valueOf(String.valueOf(raw));
    } catch (IllegalArgumentException ignored) {
      return TraceGapCode.MISSING_REQUEST_REF;
    }
  }

  private static void putIfNotNull(Map<String, Object> map, String key, String value) {
    if (value != null && !value.isBlank()) map.put(key, value);
  }

  private static String stringOrNull(Object value) {
    if (value == null) return null;
    String text = String.valueOf(value).strip();
    return text.isEmpty() ? null : text;
  }

  private static Integer intOrNull(Object value) {
    if (value instanceof Number n) return n.intValue();
    if (value instanceof String s && !s.isBlank()) {
      try {
        return Integer.valueOf(s.strip());
      } catch (NumberFormatException ignored) {
        return null;
      }
    }
    return null;
  }
}
