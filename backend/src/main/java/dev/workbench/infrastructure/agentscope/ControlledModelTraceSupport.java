package dev.workbench.infrastructure.agentscope;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.trace.Dispatch;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedBlock;
import dev.workbench.framework.trace.EvidenceCaptureModels.CapturedOrigin;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelDeliveryEvidence;
import dev.workbench.framework.trace.EvidenceCaptureModels.ModelOutputEvidence;
import dev.workbench.framework.trace.GlassboxModels;
import dev.workbench.framework.trace.ModelHandle;
import dev.workbench.framework.trace.RequestRef;
import dev.workbench.framework.trace.SensitiveDataMasker;
import dev.workbench.framework.trace.ToolOrigin;
import dev.workbench.framework.trace.TraceCorrelation.InboundToolResultOrigin;
import dev.workbench.framework.trace.TraceCorrelation.OriginStatus;
import dev.workbench.framework.trace.TraceCorrelation.TraceGapCode;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import io.agentscope.core.agent.accumulator.ToolCallsAccumulator;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import io.agentscope.core.model.ToolSchema;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

/** ControlledModel 透视载荷、输入输出证据块与请求引用追踪协作者。 */
final class ControlledModelTraceSupport {
  private ControlledModelTraceSupport() {}

  static final ObjectMapper TRACE_JSON = new ObjectMapper();

  /** 提取发给模型的消息切片、工具 Schema 以及原始响应/工具决策，脱敏后供玻璃盒透视使用。 */
  static GlassboxModels.ModelCallPayload buildPayload(
      List<Msg> messages,
      List<ToolSchema> tools,
      ControlledModelStreamAccumulator.StreamAccumulator accumulator,
      ContextBreakdown context,
      List<InboundToolResultOrigin> inboundOrigins) {
    boolean truncated = false;
    var originsByPos = indexOriginsByPosition(inboundOrigins);
    var reqMessages = new ArrayList<GlassboxModels.PromptMessage>();
    if (messages != null) {
      for (int msgIndex = 0; msgIndex < messages.size(); msgIndex++) {
        Msg msg = messages.get(msgIndex);
        // 玻璃盒必须看到真实请求内容：工具调用参数与工具返回值同样是模型输入的一部分。
        String text = ControlledModelCompactionAdapter.expandBlocks(msg);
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
  static ModelDeliveryEvidence buildInputEvidence(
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
              blockMap.put("text", SensitiveDataMasker.mask(ControlledModelCompactionAdapter.expandSingleBlock(result)));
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
              blockMap.put("text", SensitiveDataMasker.mask(ControlledModelCompactionAdapter.expandSingleBlock(cb)));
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
                        Utf8CodepointChunker.sha256Utf8(ControlledModelCompactionAdapter.expandSingleBlock(cb))))) {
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
  static ModelOutputEvidence buildOutputEvidence(
      ModelHandle handle,
      Dispatch dispatch,
      ControlledModelStreamAccumulator.StreamAccumulator accumulator,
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

  static String safeJson(Object value) {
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
  static final class BlockTracker {
    private final Dispatch dispatch;
    private final String fallbackSeed;
    private final Map<String, RequestRef> assignedByKey = new LinkedHashMap<>();
    private final Map<String, TrackedBlockState> blockStates = new HashMap<>();
    private final Set<String> ambiguousKeys = new HashSet<>();
    private final Map<String, TraceGapCode> ambiguousGaps = new HashMap<>();
    private int nextBlockIndex = 0;
    private String lastBlockKey;

    BlockTracker(Dispatch dispatch, String fallbackSeed) {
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
