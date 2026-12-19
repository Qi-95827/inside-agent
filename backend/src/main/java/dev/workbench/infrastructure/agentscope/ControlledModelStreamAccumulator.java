package dev.workbench.infrastructure.agentscope;

import dev.workbench.framework.trace.SensitiveDataMasker;
import io.agentscope.core.agent.accumulator.ToolCallsAccumulator;
import io.agentscope.core.message.ContentBlock;
import io.agentscope.core.message.TextBlock;
import io.agentscope.core.message.ThinkingBlock;
import io.agentscope.core.message.ToolUseBlock;
import io.agentscope.core.model.ChatResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** 模型流式响应的正文、思考链与工具调用碎片增量累积器。 */
final class ControlledModelStreamAccumulator {
  private ControlledModelStreamAccumulator() {}

  /** 单帧带来的净增量：正文与思考链各自独立，可能任一为空。 */
  record StreamDeltas(String text, String reasoning) {
    static final StreamDeltas EMPTY = new StreamDeltas("", "");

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
  static final class StreamAccumulator {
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
}
