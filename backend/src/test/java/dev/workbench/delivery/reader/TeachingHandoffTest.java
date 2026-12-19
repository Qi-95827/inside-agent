package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.RunStatus;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.HandoffFact;
import dev.workbench.store.ReaderProjectionStore.HandoffToolEvidenceFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.TeachingSnapshot;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** S03 的 HANDOFF 对象：绑定存在时呈现来源行，没有来源行时只并列独立材料，绝不凭布局补边。 */
class TeachingHandoffTest {
  private static final UUID RUN_UUID = UUID.fromString("10000000-0000-0000-0000-000000000001");
  private static final String RUN = RUN_UUID.toString();
  private static final String PV = "plan-1";
  private static final String SENDER_NODE = "node-sender";
  private static final String RECEIVER_NODE = "node-receiver";
  private static final String SENDER_AGENT = "agent-sender";
  private static final String RECEIVER_AGENT = "agent-receiver";
  private static final String SENDER_ATTEMPT = "attempt-sender";
  private static final String RECEIVER_ATTEMPT = "attempt-receiver";
  private static final String SENDER_MODEL = "model-sender";
  private static final String RECEIVER_MODEL = "model-receiver";
  private static final String HANDOFF_ACTION = "act_ho_1_" + RECEIVER_ATTEMPT;
  private static final String ORIGIN_KEY = "origin-bound-result";

  private static RecordView rec(
      String id,
      String attempt,
      String agent,
      String node,
      String kind,
      String source,
      String direction,
      String at) {
    return new RecordView(
        id,
        1,
        RUN,
        PV,
        node,
        attempt,
        agent,
        "main",
        kind,
        source,
        0,
        direction,
        "COMPLETE",
        "JSON",
        "RECONSTRUCTED",
        "v1",
        500L,
        500L,
        null,
        at);
  }

  private static BlockView block(
      String record, String id, int message, int index, String role, String kind) {
    return new BlockView(
        record,
        1,
        id,
        message,
        index,
        role,
        kind,
        null,
        null,
        null,
        "a".repeat(64),
        0L,
        100L,
        "COMPLETE");
  }

  private static ModelData model(String id, String agent, String at) {
    return new ModelData(id, RUN, "COMPLETED", at, at, agent, "model-name", 10, 5, 2L, null);
  }

  private static TeachingSnapshot.InputOriginFact resultOrigin() {
    return new TeachingSnapshot.InputOriginFact(
        ORIGIN_KEY,
        RUN,
        "receiver-input",
        1,
        "receiver-user-text",
        RECEIVER_ATTEMPT,
        SENDER_NODE,
        "WORKFLOW_ATTEMPT",
        SENDER_NODE,
        SENDER_ATTEMPT,
        0,
        "RESULT",
        null,
        "DERIVED_FROM",
        1);
  }

  private static TeachingSnapshot snapshot(
      boolean withResultOrigin, boolean withToolOrigin, List<HandoffToolEvidenceFact> evidence) {
    var sender =
        rec(
            "sender-output",
            SENDER_ATTEMPT,
            SENDER_AGENT,
            SENDER_NODE,
            "MODEL_CALL",
            SENDER_MODEL,
            "OUTPUT",
            "2026-12-19T01:00:01Z");
    var receiver =
        rec(
            "receiver-input",
            RECEIVER_ATTEMPT,
            RECEIVER_AGENT,
            RECEIVER_NODE,
            "MODEL_CALL",
            RECEIVER_MODEL,
            "INPUT",
            "2026-12-19T01:00:02Z");
    var blocks =
        List.of(
            block("sender-output", "sender-assistant-text", 0, 0, "ASSISTANT", "TEXT"),
            block("receiver-input", "receiver-user-text", 0, 0, "USER", "TEXT"));
    var handoff =
        new HandoffFact(
            "2026-12-19T01:00:02Z",
            SENDER_ATTEMPT,
            SENDER_NODE,
            SENDER_AGENT,
            SENDER_NODE,
            RECEIVER_ATTEMPT,
            RECEIVER_NODE,
            RECEIVER_AGENT,
            RUN,
            "上游已读取 silvery-orbit-ledger.txt，交付的是整理后的结论。",
            evidence);
    var tools =
        List.of(
            new ToolData(
                "tool-read-1",
                RUN,
                "COMPLETED",
                "2026-12-19T01:00:00Z",
                "2026-12-19T01:00:00Z",
                SENDER_AGENT,
                "读取授权文件",
                null,
                null,
                10L,
                1,
                null,
                SENDER_MODEL,
                "provider-1",
                "req-1"));
    List<TeachingSnapshot.InputOriginFact> origins = new ArrayList<>();
    if (withResultOrigin) origins.add(resultOrigin());
    if (withToolOrigin) {
      origins.add(
          new TeachingSnapshot.InputOriginFact(
              "origin-bound-tool",
              RUN,
              "receiver-input",
              1,
              "receiver-user-text",
              RECEIVER_ATTEMPT,
              SENDER_NODE,
              "TOOL_CALL",
              SENDER_NODE,
              "tool-read-1",
              0,
              "TOOL_EVIDENCE",
              null,
              "DERIVED_FROM",
              1));
    }
    var run =
        new RunSnapshot(
            RUN_UUID,
            UUID.fromString("10000000-0000-0000-0000-000000000099"),
            null,
            RunStatus.COMPLETED,
            1,
            1,
            null,
            null,
            null,
            null,
            null,
            null,
            1L,
            null,
            null);
    return new TeachingSnapshot(
        run,
        null,
        null,
        8L,
        4L,
        List.of(
            model(SENDER_MODEL, SENDER_AGENT, "2026-12-19T01:00:00Z"),
            model(RECEIVER_MODEL, RECEIVER_AGENT, "2026-12-19T01:00:02Z")),
        tools,
        Map.of(),
        List.of(sender, receiver),
        blocks,
        List.of(),
        List.of(),
        List.of(handoff),
        List.of(),
        List.of(),
        null,
        null,
        origins,
        List.of());
  }

  private static TeachingGenerator.Projection focused(TeachingSnapshot snapshot) {
    return TeachingGenerator.project(
        snapshot, TeachingGenerator.Focus.action(HANDOFF_ACTION), "GUIDED", false);
  }

  private static boolean hasFact(TeachingDtos.TeachingCardDto card, String key) {
    return card.facts().stream().anyMatch(f -> key.equals(f.key()));
  }

  @Test
  void boundHandoffShowsOriginRowSenderContentAndReceiverBlockWithoutPrompt() {
    var projection =
        focused(
            snapshot(
                true,
                true,
                List.of(new HandoffToolEvidenceFact("tool-read-1", "WORKSPACE_READ", 1, "sha-1"))));
    var page = projection.page();
    assertEquals("READY", page.state());
    assertNotNull(page.primary());
    var card = page.primary();
    assertEquals("S03", card.ruleKey());
    assertEquals(HANDOFF_ACTION, card.anchorActionId());
    assertEquals("teaching.s03.handoff.boundTitle", card.title().key());
    assertEquals("DERIVED_FROM", card.relation());
    assertNull(card.prompt(), "交接卡先讲事实，没有足够判据时不强出题");
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.resultDerived"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.bindingScope"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.toolReference"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.toolReferenceLocated"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.referenceNotExecution"));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> "teaching.s03.handoff.limit.boundNotAdoption".equals(l.key())));
    assertEquals("teaching.s03.handoff.principle", card.principleKey());

    var receiver =
        card.materials().stream()
            .filter(m -> "teaching.s03.handoff.material.receiverInput".equals(m.caption().key()))
            .findFirst()
            .orElseThrow();
    assertEquals("TEXT", receiver.openAs());
    var receiverAnchor =
        receiver.basisIds().stream()
            .map(
                id ->
                    card.bases().stream().filter(b -> b.id().equals(id)).findFirst().orElseThrow())
            .findFirst()
            .orElseThrow()
            .anchor();
    assertEquals("receiver-input", receiverAnchor.recordId());
    assertEquals("receiver-user-text", receiverAnchor.blockId());
    assertEquals(
        1,
        card.bases().stream()
            .filter(b -> "ORIGIN".equals(b.kind()) && ORIGIN_KEY.equals(b.occurrenceId()))
            .count());
    assertTrue(
        card.materials().stream()
            .anyMatch(
                m -> "teaching.s03.handoff.material.senderRecorded".equals(m.caption().key())));
    assertTrue(
        card.materials().stream()
            .anyMatch(m -> "teaching.s03.handoff.material.senderRaw".equals(m.caption().key())));
    // 绑定来源行的值槽必须回指真实 basis；不能用一段无出处的解释文替代操作数。
    var derived =
        card.facts().stream()
            .filter(f -> "teaching.s03.handoff.fact.resultDerived".equals(f.key()))
            .findFirst()
            .orElseThrow();
    assertEquals(
        "0",
        derived.slots().stream()
            .filter(s -> "ordinal".equals(s.name()))
            .findFirst()
            .orElseThrow()
            .value());
    assertEquals(
        "RESULT",
        derived.slots().stream()
            .filter(s -> "field".equals(s.name()))
            .findFirst()
            .orElseThrow()
            .value());
    assertTrue(
        card.bases().stream()
            .anyMatch(b -> b.id().equals(derived.slots().getFirst().basisIds().getFirst())));
  }

  @Test
  void historicalHandoffWithoutOriginRowsShowsIndependentMaterialsExplicitlyUnbound() {
    var projection = focused(snapshot(false, false, List.of()));
    var card = projection.page().primary();
    assertNotNull(card);
    assertEquals("READY", projection.page().state());
    assertEquals("S03", card.ruleKey());
    assertEquals("UNBOUND", card.relation());
    assertEquals("teaching.s03.handoff.unboundTitle", card.title().key());
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.unbound"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.receiverUnbound"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.senderRecorded"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.noToolReference"));
    assertTrue(
        card.materials().stream()
            .anyMatch(
                m -> "teaching.s03.handoff.material.receiverUnbound".equals(m.caption().key())));
    assertFalse(
        card.materials().stream()
            .anyMatch(
                m -> "teaching.s03.handoff.material.receiverInput".equals(m.caption().key())));
    assertFalse(
        card.facts().stream()
            .anyMatch(f -> "teaching.s03.handoff.fact.resultDerived".equals(f.key())));
    assertTrue(
        card.limits().stream().anyMatch(l -> "teaching.s03.handoff.limit.unbound".equals(l.key())));
  }

  @Test
  void toolReferenceWithoutResultRowIsNotPromotedToTextResultBinding() {
    var card = focused(snapshot(false, true, List.of())).page().primary();
    assertNotNull(card);
    assertEquals("UNBOUND", card.relation());
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.toolReferenceLocated"));
    assertTrue(hasFact(card, "teaching.s03.handoff.fact.referenceNotExecution"));
    assertFalse(hasFact(card, "teaching.s03.handoff.fact.resultDerived"));
  }
}
