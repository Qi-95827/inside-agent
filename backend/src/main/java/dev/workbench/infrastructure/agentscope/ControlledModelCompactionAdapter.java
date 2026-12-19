package dev.workbench.infrastructure.agentscope;

import static dev.workbench.infrastructure.agentscope.ControlledModelTraceSupport.TRACE_JSON;
import dev.workbench.framework.context.ContextBreakdown;
import dev.workbench.framework.context.ContextMessage;
import dev.workbench.framework.trace.ToolOrigin;
import dev.workbench.framework.trace.Utf8CodepointChunker;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.Msg;
import io.agentscope.core.message.MsgRole;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ToolResultBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.GenerateOptions;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** ControlledModel 上下文压缩适配与消息重建协作者（保留 ToolOrigin 与 AgentInput.Origin 合并元数据）。 */
final class ControlledModelCompactionAdapter {
  private ControlledModelCompactionAdapter() {}

  /**
   * 把 SDK 消息完整展开为可压缩文本，并记录原始下标。
   *
   * <p>只取 {@code getTextContent()} 会丢掉 {@code ToolUseBlock} 的名称/参数与 {@code ToolResultBlock}
   * 的返回值：上下文估算严重偏低、压缩看不到工具语义、玻璃盒快照也无法还原。
   */
  static List<ContextMessage> toContextMessages(List<Msg> messages) {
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
  static String expandBlocks(Msg message) {
    if (message.getContent() == null)
      return message.getTextContent() == null ? "" : message.getTextContent();
    var text = new StringBuilder();
    for (ContentBlock block : message.getContent()) {
      text.append(expandSingleBlock(block));
    }
    if (text.isEmpty() && message.getTextContent() != null) return message.getTextContent();
    return text.toString();
  }

  static String expandSingleBlock(ContentBlock block) {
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
  static List<Msg> rebuild(List<Msg> original, List<ContextMessage> compacted) {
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

  record Compacted(List<Msg> messages, ContextBreakdown breakdown) {}

  /**
   * 按价格版本的输出上界收紧请求；已有更小上限时保留更小值。
   *
   * <p>同时设置 maxTokens 和 maxCompletionTokens，覆盖不同供应方的字段约定。该约束仍以供应方实际遵守情况为界，超支由结算账本记录。
   */
  static GenerateOptions constrainedOptions(GenerateOptions options, Integer maxOutput) {
    if (maxOutput == null || maxOutput < 1) return options;
    Integer existingMax = options == null ? null : options.getMaxTokens();
    Integer existingCompletion = options == null ? null : options.getMaxCompletionTokens();
    int cap = maxOutput;
    if (existingMax != null) cap = Math.min(cap, existingMax);
    if (existingCompletion != null) cap = Math.min(cap, existingCompletion);
    var limit = GenerateOptions.builder().maxTokens(cap).maxCompletionTokens(cap).build();
    return GenerateOptions.mergeOptions(limit, options);
  }
}
