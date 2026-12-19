package dev.workbench.control;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.framework.context.AgentInput;
import dev.workbench.framework.context.CompactionRequest;
import dev.workbench.framework.context.ContextMessage;
import dev.workbench.framework.trace.ToolOrigin;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** 验证 L2 压缩合并时 {@link AgentInput.Origin} 统一降级为 DERIVED_FROM、清空 receiptKey、去重并封顶 64 条。 */
class ContextCheckpointOriginPropagationTest {

  @Test
  void checkpointMergesInputOriginsAsDerivedFromWithDeduplicationAndSixtyFourCap() {
    var messages = new ArrayList<ContextMessage>();
    messages.add(new ContextMessage("SYSTEM", "system rules"));
    messages.add(new ContextMessage("USER", "initial goal pinned at head for shipping.js"));

    var duplicateOrigin =
        new AgentInput.Origin(
            "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-dep", "att-src-0",
            0, "RESULT", "receipt-must-be-cleared", "EXACT", 1);
    var firstInputs = new ArrayList<AgentInput.Origin>();
    firstInputs.add(duplicateOrigin);
    firstInputs.add(duplicateOrigin);
    for (int i = 1; i <= 70; i++) {
      firstInputs.add(
          new AgentInput.Origin(
              "att-recv", "node-dep", "WORKFLOW_ATTEMPT", "node-dep", "att-src-" + i,
              i, "RESULT", "r-" + i, "DERIVED_FROM", 1));
    }

    var toolOrigin = new ToolOrigin("tool-call-1", null);
    messages.add(
        new ContextMessage(
            "USER",
            null,
            "middle round with long historical facts about shipping.js and constraints that must stay",
            null,
            2,
            null,
            List.of(),
            firstInputs));
    messages.add(
        new ContextMessage(
            "ASSISTANT",
            null,
            "tool call",
            "tc-1",
            3,
            null,
            List.of(toolOrigin),
            List.of()));
    messages.add(
        new ContextMessage(
            "TOOL",
            "read_authorized_file",
            "tool result for shipping.js with lines of text",
            "tc-1",
            4,
            toolOrigin,
            List.of(),
            List.of()));
    messages.add(
        new ContextMessage(
            "USER",
            null,
            "second round follow-up confirming the tool result before latest turn",
            null,
            5,
            null,
            List.of(),
            List.of()));
    messages.add(
        new ContextMessage(
            "USER",
            null,
            "latest round question asking to verify final result",
            null,
            6,
            null,
            List.of(),
            List.of()));
    messages.add(
        new ContextMessage(
            "ASSISTANT",
            null,
            "latest assistant answer kept in recency window",
            null,
            7,
            null,
            List.of(),
            List.of()));

    var request = new CompactionRequest(messages, 2000, 1, 1, 0.5, 0.65, 0.85);
    var builder = new ContextCheckpointBuilder(List.of());
    var result = builder.build(messages, request, "shipping.js");
    assertTrue(result.changed(), "L2 检查点应当替换中间历史");

    var checkpoint =
        result.messages().stream()
            .filter(
                m ->
                    "SYSTEM".equals(m.role())
                        && m.content().contains(ContextCheckpointBuilder.CHECKPOINT_MARK))
            .findFirst()
            .orElseThrow();

    // 工具派生来源与输入派生来源必须同时保留、互不覆盖。
    assertFalse(checkpoint.derivedOrigins().isEmpty(), "ToolOrigin 派生来源必须保留");
    assertEquals(64, checkpoint.inputOrigins().size(), "每块派生 inputOrigins 上限为 64 条且需去重");
    for (var origin : checkpoint.inputOrigins()) {
      assertEquals("DERIVED_FROM", origin.relationKind(), "压缩后关系必须统一降级为 DERIVED_FROM");
      assertNull(origin.receiptKey(), "压缩后 receiptKey 必须清空");
    }
    long distinctCount = checkpoint.inputOrigins().stream().distinct().count();
    assertEquals(64, distinctCount);
  }
}
