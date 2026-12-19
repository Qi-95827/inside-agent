package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.delivery.reader.TeachingDtos.ChoiceDto;
import dev.workbench.delivery.reader.TeachingDtos.KeyedDto;
import dev.workbench.delivery.reader.TeachingDtos.MaterialDto;
import dev.workbench.delivery.reader.TeachingDtos.TeachingCardDto;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.RoleBudget;
import dev.workbench.domain.RunSnapshot;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.trace.GlassboxModels.GatewayCheck;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.AssemblyFact;
import dev.workbench.store.ReaderProjectionStore.BlockView;
import dev.workbench.store.ReaderProjectionStore.LinkView;
import dev.workbench.store.ReaderProjectionStore.PlanNodeFact;
import dev.workbench.store.ReaderProjectionStore.RecordView;
import dev.workbench.store.TeachingSnapshot;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class TeachingGeneratorTest {
  private static final UUID RUN_UUID = UUID.fromString("00000000-0000-0000-0000-000000000001");
  private static final String RUN = RUN_UUID.toString();
  private static final String DIGEST_A = "a".repeat(64);
  private static final String DIGEST_B = "b".repeat(64);

  // ---------------------------------------------------------------------------------------------
  // Fixtures
  // ---------------------------------------------------------------------------------------------

  private static RunSnapshot run(RunStatus status) {
    return new RunSnapshot(
        RUN_UUID,
        UUID.fromString("00000000-0000-0000-0000-000000000099"),
        null,
        status,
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
  }

  private static RecordView record(
      String id,
      int revision,
      String kind,
      String sourceId,
      int dispatch,
      String direction,
      String state,
      String at) {
    return new RecordView(
        id,
        revision,
        RUN,
        null,
        null,
        null,
        "agent-1",
        "main",
        kind,
        sourceId,
        dispatch,
        direction,
        state,
        "JSON",
        "RECONSTRUCTED",
        "v1",
        400L,
        400L,
        null,
        at);
  }

  private static BlockView block(
      String rec,
      int rev,
      String blockId,
      int message,
      int index,
      String role,
      String kind,
      String sourceTool,
      long start,
      long end) {
    return new BlockView(
        rec,
        rev,
        blockId,
        message,
        index,
        role,
        kind,
        null,
        null,
        sourceTool,
        DIGEST_A,
        start,
        end,
        "COMPLETE");
  }

  private static LinkView link(
      String id,
      String fromRec,
      int fromRev,
      String fromBlock,
      String toRec,
      int toRev,
      String toBlock,
      String kind) {
    return new LinkView(
        id, RUN, fromRec, fromRev, fromBlock, toRec, toRev, toBlock, kind, "basis:" + id, "2.1");
  }

  private static ModelData model(String id, String modelName, String at) {
    return new ModelData(id, RUN, "COMPLETED", at, at, "agent-1", modelName, 10, 5, 2L, null);
  }

  private static ToolData tool(
      String id, String name, String status, String at, String modelCallId) {
    return new ToolData(
        id,
        RUN,
        status,
        at,
        at,
        "agent-1",
        name,
        null,
        null,
        1L,
        1,
        null,
        modelCallId,
        "call-" + id,
        "req-" + id);
  }

  private static TeachingSnapshot snapshot(
      RunStatus status,
      String stopCause,
      List<ModelData> models,
      List<ToolData> tools,
      Map<String, List<GatewayCheck>> checks,
      List<RecordView> records,
      List<BlockView> blocks,
      List<LinkView> links,
      String templateId,
      String launchId) {
    return new TeachingSnapshot(
        run(status),
        null,
        stopCause,
        9L,
        3L,
        models,
        tools,
        checks,
        records,
        blocks,
        links,
        List.of(),
        List.of(),
        List.of(),
        List.of(),
        templateId,
        launchId,
        List.of());
  }

  /** 一个已发布输入 + 输出 + 真实工具结果和 RESULT_INCLUDED 边的最小可信快照。 */
  private static TeachingSnapshot linkedSnapshot(
      String sourceRecordId, String sourceBlockId, RunStatus status, String stopCause) {
    var input =
        record("r-in", 1, "MODEL_CALL", "m1", 0, "INPUT", "COMPLETE", "2026-01-01T00:00:02Z");
    var output =
        record("r-out", 1, "MODEL_CALL", "m1", 0, "OUTPUT", "COMPLETE", "2026-01-01T00:00:03Z");
    var source =
        record(
            sourceRecordId, 1, "TOOL_CALL", "t1", 0, "RESULT", "COMPLETE", "2026-01-01T00:00:01Z");
    var blocks =
        List.of(
            block("r-in", 1, "b-user", 0, 0, "USER", "TEXT", null, 0, 20),
            block("r-in", 1, "b-target", 1, 0, "TOOL", "TOOL_RESULT", "t1", 30, 60),
            block("r-out", 1, "b-assistant", 0, 0, "ASSISTANT", "TEXT", null, 0, 30),
            block(sourceRecordId, 1, sourceBlockId, 0, 0, "TOOL", "TOOL_RESULT", "t1", 0, 40));
    var link =
        link("L1", sourceRecordId, 1, sourceBlockId, "r-in", 1, "b-target", "RESULT_INCLUDED");
    return snapshot(
        status,
        stopCause,
        List.of(model("m1", "model-A", "2026-01-01T00:00:00Z")),
        List.of(tool("t1", "WORKSPACE_READ", "COMPLETED", "2026-01-01T00:00:01Z", "m1")),
        Map.of(),
        List.of(input, output, source),
        blocks,
        List.of(link),
        null,
        null);
  }

  private static GatewayCheck commit(String before, String after) {
    var evidence = new LinkedHashMap<String, Object>();
    evidence.put("beforeSha256", before);
    if (after != null) evidence.put("afterSha256", after);
    evidence.put("atomicReplace", true);
    evidence.put("targetPath", "src/demo.txt");
    return new GatewayCheck("ATOMIC_WRITE_COMMIT", "原子写入", "PASS", "", 1L, evidence);
  }

  private static GatewayCheck casConflict() {
    return new GatewayCheck(
        "CAS_VERSION_GUARD",
        "CAS",
        "PASS",
        "",
        1L,
        Map.of("expectedVersion", DIGEST_B, "actualVersion", DIGEST_A));
  }

  private static TeachingSnapshot writeSnapshot(
      RunStatus status, String cause, List<GatewayCheck> checks) {
    return snapshot(
        status,
        cause,
        List.of(),
        List.of(tool("tw1", "WORKSPACE_WRITE", "COMPLETED", "2026-01-01T00:01:00Z", null)),
        Map.of("tw1", checks),
        List.of(),
        List.of(),
        List.of(),
        null,
        null);
  }

  private static TeachingGenerator.Projection project(TeachingSnapshot snapshot) {
    return TeachingGenerator.project(snapshot, TeachingGenerator.Focus.outcome(), "GUIDED", false);
  }

  private static String slotValue(KeyedDto keyed, String name) {
    return keyed.slots().stream()
        .filter(s -> s.name().equals(name))
        .findFirst()
        .orElseThrow()
        .value();
  }

  private static ChoiceDto guidedChoiceByLabel(TeachingCardDto card, String labelKey) {
    return card.prompt().choices().stream()
        .filter(c -> c.label().key().equals(labelKey))
        .findFirst()
        .orElseThrow(
            () ->
                new AssertionError(
                    "未找到标签键 "
                        + labelKey
                        + "，实际: "
                        + card.prompt().choices().stream().map(c -> c.label().key()).toList()));
  }

  private static void assertBasisClosed(TeachingSnapshot snapshot, TeachingCardDto card) {
    assertNotNull(card.cardId());
    assertTrue(card.cardId().startsWith("card_"));
    assertFalse(card.cardId().contains("course") || card.cardId().contains("lesson"));
    var index = new TeachingEvidenceIndex(snapshot);
    var baseIds = new java.util.LinkedHashSet<String>();
    for (var basis : card.bases()) {
      assertTrue(baseIds.add(basis.id()), "重复 basis: " + basis.id());
      assertTrue(
          basis.actionId() != null && index.allActionIds.contains(basis.actionId()),
          "虚构动作: " + basis.actionId());
      assertTrue(basis.actionRevision() > 0);
      assertEquals(basis.coverage(), normalizeCoverage(basis.coverage()));
      if ("BLOCK".equals(basis.kind())) {
        assertNotNull(basis.anchor());
        assertTrue(basis.anchor().referenceIntact());
        assertTrue(basis.anchor().startByte() != null && basis.anchor().endByte() != null);
        assertTrue(
            index.block(
                    basis.anchor().recordId(), basis.anchor().revision(), basis.anchor().blockId())
                != null);
      } else {
        assertNotNull(basis.occurrenceId());
      }
    }
    for (var material : card.materials()) {
      assertFalse(material.basisIds().isEmpty());
      assertTrue(baseIds.containsAll(material.basisIds()));
      checkKeyed(material.caption(), baseIds);
      if (material.preview() != null) checkKeyed(material.preview(), baseIds);
      assertTrue(
          material.preview() == null
              || material.preview().slots().stream()
                  .allMatch(s -> s.value().codePointCount(0, s.value().length()) <= 241));
    }
    for (var fact : card.facts()) checkKeyed(fact, baseIds);
    for (var limit : card.limits()) checkKeyed(limit, baseIds);
    checkKeyed(card.title(), baseIds);
    if (card.prompt() != null) {
      checkKeyed(card.prompt().question(), baseIds);
      var choiceIds = new java.util.HashSet<String>();
      for (var choice : card.prompt().choices()) {
        assertTrue(choiceIds.add(choice.id()));
        checkKeyed(choice.label(), baseIds);
        assertTrue(
            card.materials().stream()
                    .anyMatch(
                        m ->
                            m.id()
                                .equals(
                                    choice.materialIds().isEmpty()
                                        ? null
                                        : choice.materialIds().getFirst()))
                || choice.materialIds().isEmpty());
        assertFalse(choice.id().contains("correct") || choice.id().contains("wrong"));
      }
    }
  }

  private static String normalizeCoverage(String raw) {
    return Set.of("COMPLETE", "PARTIAL", "MASKED").contains(raw) ? raw : "UNKNOWN";
  }

  private static void checkKeyed(KeyedDto keyed, java.util.Set<String> baseIds) {
    assertNotNull(keyed.key());
    assertTrue(keyed.key().startsWith("teaching."));
    for (var slot : keyed.slots()) {
      assertTrue(
          Set.of("TEXT", "COUNT", "VERSION", "ENUM", "UNIT").contains(slot.kind()), slot.kind());
      assertFalse(
          slot.basisIds().isEmpty(), "动态槽位必须至少有一个 basis: " + keyed.key() + "." + slot.name());
      assertTrue(
          baseIds.containsAll(slot.basisIds()),
          "槽位引用了不存在的 basis: " + keyed.key() + "." + slot.name());
    }
  }

  private static TeachingGenerator.Candidate candidate(
      TeachingGenerator.Projection projection, String ruleKey) {
    return projection.byCardId().values().stream()
        .filter(c -> c.ruleKey().equals(ruleKey))
        .findFirst()
        .orElseThrow(
            () ->
                new AssertionError(
                    "未生成规则候选 "
                        + ruleKey
                        + "，实际: "
                        + projection.byCardId().values().stream()
                            .map(TeachingGenerator.Candidate::ruleKey)
                            .toList()));
  }

  // ---------------------------------------------------------------------------------------------
  // S03 · independent material arrangement, feedback, blind presentation
  // ---------------------------------------------------------------------------------------------

  @Test
  void s03IndependentMaterialsAndFeedbackUseRealRules() {
    var snapshot = linkedSnapshot("r-tool", "b-tool-res", RunStatus.COMPLETED, null);
    var projection = project(snapshot);
    var page = projection.page();
    assertEquals("2.2", page.schema());
    assertEquals("READY", page.state());
    assertEquals("READY", page.state());
    assertEquals(TeachingRules.RULE_SET_VERSION, page.ruleSetVersion());
    assertEquals("OUTCOME", page.focus().kind());
    assertEquals("GUIDED", page.mode());
    var primary = page.primary();
    assertEquals("S03", primary.ruleKey());
    assertEquals("UNBOUND", primary.relation());
    assertEquals(2, primary.materials().size());
    assertEquals(
        List.of("TOOL", "USER"), primary.materials().stream().map(MaterialDto::role).toList());
    assertEquals(2, primary.prompt().choices().size());
    assertEquals("LOCATE", primary.prompt().intent());
    assertBasisClosed(snapshot, primary);
    assertTrue(page.others().size() <= 2);
    assertTrue(
        page.others().stream().map(x -> x.ruleKey()).distinct().count() == page.others().size());
    assertFalse(page.others().stream().anyMatch(x -> x.ruleKey().equals(primary.ruleKey())));

    ChoiceDto correct = guidedChoiceByLabel(primary, "teaching.choice.s03.toolSource");
    ChoiceDto wrong = guidedChoiceByLabel(primary, "teaching.choice.s03.userText");
    var candidate = projection.byCardId().get(primary.cardId());
    var right = TeachingGenerator.evaluate(candidate, "ANSWER", correct.id(), null);
    assertEquals("CORRECT", right.verdict());
    assertEquals("TRANSFER", right.next());
    assertEquals("teaching.s03.feedback.correct", right.explanation().getFirst().key());
    assertFalse(right.highlightBasisIds().isEmpty());
    assertNull(right.revealedCard());

    var wrongFeedback = TeachingGenerator.evaluate(candidate, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", wrongFeedback.verdict());
    assertEquals("RETRY", wrongFeedback.next());
    assertEquals("teaching.s03.feedback.wrongUser", wrongFeedback.explanation().getFirst().key());
    assertTrue(
        wrongFeedback
            .highlightBasisIds()
            .contains(
                wrong.materialIds().isEmpty()
                    ? null
                    : primary.materials().stream()
                        .filter(m -> m.id().equals(wrong.materialIds().getFirst()))
                        .findFirst()
                        .orElseThrow()
                        .basisIds()
                        .getFirst()));

    var reveal = TeachingGenerator.evaluate(candidate, "REVEAL", null, null);
    assertEquals("REVEALED", reveal.verdict());
    assertEquals("RETURN", reveal.next());
    assertEquals(primary.cardId(), reveal.revealedCard().cardId());
    assertEquals("teaching.s03.feedback.correct", reveal.explanation().getFirst().key());

    // 同一张卡的独立作答态：中性标题、去掉限制与原理、不预制提示，但题目与判分语义键/卡片身份不变。
    var independentProjection =
        TeachingGenerator.project(
            snapshot, TeachingGenerator.Focus.outcome(), "INDEPENDENT", false);
    var independent = independentProjection.page().primary();
    assertEquals(primary.cardId(), independent.cardId());
    assertEquals(primary.prompt().id(), independent.prompt().id());
    assertEquals("teaching.independent.title", independent.title().key());
    assertTrue(independent.facts().isEmpty());
    assertTrue(independent.limits().isEmpty());
    assertTrue(independent.mechanismKeys().isEmpty());
    assertNull(independent.principleKey());
    assertTrue(
        independent.materials().stream()
            .allMatch(m -> m.caption().key().startsWith("teaching.material.raw.")));
    assertTrue(
        independent.prompt().choices().stream()
            .allMatch(c -> c.label().key().startsWith("teaching.choice.option.")));
    assertEquals(
        primary.prompt().choices().stream().map(ChoiceDto::id).toList(),
        independent.prompt().choices().stream().map(ChoiceDto::id).toList());
    var independentCandidate = independentProjection.byCardId().get(independent.cardId());
    assertEquals(
        "CORRECT",
        TeachingGenerator.evaluate(independentCandidate, "ANSWER", correct.id(), null).verdict());

    // blind 强制只收紧不放松；请求 GUIDED 也输出 INDEPENDENT。
    var forced =
        TeachingGenerator.project(snapshot, TeachingGenerator.Focus.outcome(), "GUIDED", true);
    assertEquals("INDEPENDENT", forced.page().mode());
    assertEquals("teaching.independent.title", forced.page().primary().title().key());
    assertTrue(forced.page().primary().limits().isEmpty());
  }

  @Test
  void correctChoiceIsNotAlwaysFirstAcrossDeterministicCards() {
    var positions = new java.util.HashSet<Integer>();
    var ids = new java.util.HashSet<String>();
    for (int i = 0; i < 24; i++) {
      var snapshot = linkedSnapshot("r-tool-" + i, "b-tool-res-" + i, RunStatus.RUNNING, null);
      var card = project(snapshot).page().primary();
      assertTrue(ids.add(card.cardId()));
      var choice = guidedChoiceByLabel(card, "teaching.choice.s03.toolSource");
      int index = card.prompt().choices().indexOf(choice);
      positions.add(index);
      assertTrue(index >= 0 && index < 2);
    }
    assertEquals(java.util.Set.of(0, 1), positions, "正确项位置应随卡片语义稳定变化，不能永远第一项");
  }

  // ---------------------------------------------------------------------------------------------
  // W01 / V01
  // ---------------------------------------------------------------------------------------------

  @Test
  void successfulAtomicWriteShowsVerificationGapAndExactChangedCount() {
    var snapshot = writeSnapshot(RunStatus.COMPLETED, null, List.of(commit(DIGEST_A, DIGEST_B)));
    var projection = project(snapshot);
    var page = projection.page();
    assertEquals("READY", page.state());
    var primary = page.primary();
    assertEquals("V01", primary.ruleKey());
    assertEquals("GUIDED", page.mode());
    assertBasisClosed(snapshot, primary);
    assertEquals("BOUNDARY", primary.prompt().intent());
    assertEquals("teaching.v01.title.gap", primary.title().key());
    var targetVersion =
        slotValue(
            primary.facts().stream()
                .filter(k -> k.key().equals("teaching.v01.fact.targetVersion"))
                .findFirst()
                .orElseThrow(),
            "version");
    assertEquals(DIGEST_B, targetVersion);
    var targetSlot =
        primary.prompt().question().slots().stream()
            .filter(s -> s.name().equals("target"))
            .findFirst()
            .orElseThrow();
    assertEquals(DIGEST_B, targetSlot.value());
    var v01 = projection.byCardId().get(primary.cardId());
    var notEnough = guidedChoiceByLabel(primary, "teaching.choice.insufficient");
    var enough = guidedChoiceByLabel(primary, "teaching.choice.enough");
    var correct = TeachingGenerator.evaluate(v01, "ANSWER", notEnough.id(), null);
    assertEquals("CORRECT", correct.verdict());
    assertEquals("teaching.v01.feedback.noCheck", correct.explanation().getFirst().key());
    var wrong = TeachingGenerator.evaluate(v01, "ANSWER", enough.id(), null);
    assertEquals("INCORRECT", wrong.verdict());
    assertEquals("teaching.v01.feedback.noCheckWrong", wrong.explanation().getFirst().key());
    assertNotEquals(correct.explanation().getFirst().key(), wrong.explanation().getFirst().key());

    var w01 = candidate(projection, "W01");
    var wcard = w01.guided();
    assertBasisClosed(snapshot, wcard);
    assertEquals("NOT_APPLICABLE", wcard.relation());
    assertEquals("teaching.w01.title.complete", wcard.title().key());
    assertEquals("1", slotValue(wcard.title(), "successful"));
    assertEquals("1", slotValue(wcard.title(), "changed"));
    assertEquals("0", slotValue(wcard.title(), "same"));
    assertEquals("COMPARE", wcard.prompt().intent());
    assertTrue(wcard.prompt().choices().isEmpty());
    assertTrue(wcard.facts().stream().anyMatch(k -> k.key().equals("teaching.w01.fact.changed")));
    assertTrue(
        wcard.limits().stream()
            .anyMatch(k -> k.key().equals("teaching.w01.limit.readbackNotBehavior")));
    assertTrue(wcard.materials().getFirst().preview() != null);
    assertEquals("CORRECT", TeachingGenerator.evaluate(w01, "ANSWER", null, "1").verdict());
    assertEquals("INCORRECT", TeachingGenerator.evaluate(w01, "ANSWER", null, "0").verdict());
    assertEquals("RETRY", TeachingGenerator.evaluate(w01, "ANSWER", null, "2").next());
    assertThrows(
        IllegalArgumentException.class,
        () -> TeachingGenerator.evaluate(w01, "ANSWER", null, "1+1"));
    assertThrows(
        IllegalArgumentException.class,
        () -> TeachingGenerator.evaluate(w01, "ANSWER", null, "1234567890"));
    assertThrows(
        IllegalArgumentException.class,
        () -> TeachingGenerator.evaluate(w01, "ANSWER", null, "-1"));
    assertThrows(
        IllegalArgumentException.class,
        () -> TeachingGenerator.evaluate(w01, "ANSWER", "opt_x", null));
    assertThrows(
        IllegalArgumentException.class, () -> TeachingGenerator.evaluate(w01, "REVEAL", null, "1"));

    // 显式读取不能并入写入改变次数，也不能作为行为验证。
    var readOnly =
        snapshot(
            RunStatus.COMPLETED,
            null,
            List.of(model("m1", "model-A", "2026-01-01T00:00:00Z")),
            List.of(tool("tr1", "WORKSPACE_READ", "COMPLETED", "2026-01-01T00:01:00Z", "m1")),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null);
    var readProjection = project(readOnly);
    assertNull(
        readProjection.byCardId().values().stream()
            .filter(c -> c.ruleKey().equals("V01") || c.ruleKey().equals("W01"))
            .findFirst()
            .orElse(null));
    assertFalse(
        readProjection.page().primary() != null
            && readProjection.page().primary().ruleKey().equals("W01"));
  }

  @Test
  void incompleteWriteAsksBoundaryNotFabricatedTotalAndConflictHasNoPrompt() {
    var missingAfter = writeSnapshot(RunStatus.COMPLETED, null, List.of(commit(DIGEST_A, null)));
    var projection = project(missingAfter);
    var w01 = candidate(projection, "W01");
    assertEquals("READY", projection.page().state());
    assertEquals("W01", projection.page().primary().ruleKey());
    assertTrue(projection.byCardId().values().stream().noneMatch(c -> c.ruleKey().equals("V01")));
    assertEquals("teaching.w01.title.incomplete", w01.guided().title().key());
    assertEquals("1", slotValue(w01.guided().title(), "unknown"));
    assertEquals("BOUNDARY", w01.guided().prompt().intent());
    assertTrue(
        w01.guided().facts().stream()
            .anyMatch(
                k ->
                    k.key().equals("teaching.w01.fact.incomparable")
                        && slotValue(k, "count").equals("1")));
    assertTrue(
        w01.guided().facts().stream()
            .anyMatch(
                k ->
                    k.key().equals("teaching.w01.fact.changed")
                        && slotValue(k, "count").equals("0")));
    assertBasisClosed(missingAfter, w01.guided());
    var insufficient = guidedChoiceByLabel(w01.guided(), "teaching.choice.insufficientTotal");
    assertEquals(
        "CORRECT", TeachingGenerator.evaluate(w01, "ANSWER", insufficient.id(), null).verdict());
    var enough = guidedChoiceByLabel(w01.guided(), "teaching.choice.enoughTotal");
    assertEquals(
        "INCORRECT", TeachingGenerator.evaluate(w01, "ANSWER", enough.id(), null).verdict());

    var conflictSnapshot =
        writeSnapshot(
            RunStatus.COMPLETED, null, List.of(commit(DIGEST_A, DIGEST_B), casConflict()));
    var conflictProjection = project(conflictSnapshot);
    var conflict = conflictProjection.page().primary();
    assertEquals("W01", conflict.ruleKey());
    assertEquals("CONFLICT", conflict.relation());
    assertNull(conflict.prompt(), "CONFLICT 不得给 prompt 或判分");
    assertTrue(
        conflict.limits().stream().anyMatch(k -> k.key().equals("teaching.w01.limit.conflict")));
    assertTrue(
        conflict.facts().stream().anyMatch(k -> k.key().equals("teaching.w01.fact.conflict")));
    assertBasisClosed(conflictSnapshot, conflict);
    assertNull(conflictProjection.byCardId().get(conflict.cardId()).promptPlan());
    assertThrows(
        IllegalArgumentException.class,
        () ->
            TeachingGenerator.evaluate(
                conflictProjection.byCardId().get(conflict.cardId()), "REVEAL", null, null));
  }

  // ---------------------------------------------------------------------------------------------
  // B01 / T01 / empty / single-side
  // ---------------------------------------------------------------------------------------------

  @Test
  void pureTextFallbackSingleSideAndEmptyAreHonest() {
    var input =
        record("r-in", 1, "MODEL_CALL", "m1", 0, "INPUT", "COMPLETE", "2026-01-01T00:00:02Z");
    var output =
        record("r-out", 1, "MODEL_CALL", "m1", 0, "OUTPUT", "COMPLETE", "2026-01-01T00:00:03Z");
    var blocks =
        List.of(
            block("r-in", 1, "b-user", 0, 0, "USER", "TEXT", null, 0, 10),
            block("r-out", 1, "b-asst", 0, 0, "ASSISTANT", "TEXT", null, 0, 10));
    var dual =
        snapshot(
            RunStatus.RUNNING,
            null,
            List.of(model("m1", "model-A", "2026-01-01T00:00:00Z")),
            List.of(),
            Map.of(),
            List.of(input, output),
            blocks,
            List.of(),
            null,
            null);
    var projection = project(dual);
    var page = projection.page();
    assertEquals("READY", page.state());
    assertEquals("B01", page.primary().ruleKey());
    assertEquals(2, page.primary().materials().size());
    assertEquals("BOUNDARY", page.primary().prompt().intent());
    assertBasisClosed(dual, page.primary());
    var b01 = projection.byCardId().get(page.primary().cardId());
    var insufficient = guidedChoiceByLabel(page.primary(), "teaching.choice.insufficient");
    assertEquals(
        "CORRECT", TeachingGenerator.evaluate(b01, "ANSWER", insufficient.id(), null).verdict());
    var enough = guidedChoiceByLabel(page.primary(), "teaching.choice.enough");
    assertEquals(
        "INCORRECT", TeachingGenerator.evaluate(b01, "ANSWER", enough.id(), null).verdict());

    // 单侧文字：有材料但没有可判定的题；页面诚实降级为 GAP。
    var single =
        snapshot(
            RunStatus.RUNNING,
            null,
            List.of(model("m1", "model-A", "2026-01-01T00:00:00Z")),
            List.of(),
            Map.of(),
            List.of(input),
            List.of(blocks.getFirst()),
            List.of(),
            null,
            null);
    var singlePage = project(single).page();
    assertEquals("GAP", singlePage.state());
    assertEquals("B01", singlePage.primary().ruleKey());
    assertEquals(1, singlePage.primary().materials().size());
    assertNull(singlePage.primary().prompt());
    assertTrue(
        singlePage.primary().limits().stream()
            .anyMatch(k -> k.key().equals("teaching.b01.limit.singleSide")));
    assertNull(singlePage.snapshotToken());

    var empty =
        snapshot(
            RunStatus.RUNNING,
            null,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null);
    var emptyPage = project(empty).page();
    assertEquals("EMPTY", emptyPage.state());
    assertNull(emptyPage.primary());
    assertNotNull(emptyPage.notice());
    assertEquals("teaching.notice.empty", emptyPage.notice().key());
    assertTrue(emptyPage.others().isEmpty());
  }

  @Test
  void terminalFailureIsPromotedButReviewWaitDoesNotHideGap() {
    var failed =
        snapshot(
            RunStatus.FAILED,
            "TOOL_EFFECT_UNKNOWN",
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null);
    var page = project(failed).page();
    assertEquals("READY", page.state());
    assertEquals("T01", page.primary().ruleKey());
    assertEquals("teaching.t01.title.failed", page.primary().title().key());
    assertBasisClosed(failed, page.primary());
    assertTrue(
        page.primary().facts().stream()
            .anyMatch(
                k ->
                    k.key().equals("teaching.t01.fact.cause")
                        && slotValue(k, "cause").equals("TOOL_EFFECT_UNKNOWN")));

    var blocked =
        writeSnapshot(RunStatus.BLOCKED, "USER_REVIEW", List.of(commit(DIGEST_A, DIGEST_B)));
    var blockedProjection = project(blocked);
    assertEquals("V01", blockedProjection.page().primary().ruleKey(), "等待用户复核不应压过待验证缺口");
    var t01 = candidate(blockedProjection, "T01");
    assertEquals(6, t01.priority(), "普通终态/等待复核不是优先失败原因");
    assertBasisClosed(blocked, t01.guided());
  }

  // ---------------------------------------------------------------------------------------------
  // D01 invariants
  // ---------------------------------------------------------------------------------------------

  @Test
  void semanticIdentityStaysStableAcrossReorderingRenamingAndUnrelatedFacts() {
    var base = linkedSnapshot("r-tool", "b-tool-res", RunStatus.COMPLETED, null);
    var baseProjection = project(base);
    var baseCard = baseProjection.page().primary();
    assertNull(baseProjection.page().snapshotToken());
    var baseFingerprint = baseProjection.factFingerprint();

    var reversedRecords = new ArrayList<>(base.records());
    java.util.Collections.reverse(reversedRecords);
    var reversedBlocks = new ArrayList<>(base.blocks());
    java.util.Collections.reverse(reversedBlocks);
    var reordered =
        new TeachingSnapshot(
            base.run(),
            base.task(),
            base.stopCause(),
            base.lastRunSeq(),
            base.evidenceVersion(),
            base.models(),
            base.tools(),
            base.gatewayChecksByToolCall(),
            reversedRecords,
            reversedBlocks,
            base.links(),
            base.planNodes(),
            base.handoffs(),
            base.assemblies(),
            base.pendingApprovals(),
            "lesson-A",
            "launch-1",
            base.inputOrigins());
    var reorderedProjection = project(reordered);
    assertEquals(baseCard.cardId(), reorderedProjection.page().primary().cardId());
    assertEquals(baseCard.prompt().id(), reorderedProjection.page().primary().prompt().id());
    assertEquals(
        baseProjection.factFingerprint(), reorderedProjection.factFingerprint(), "同事实重排不应改变规范指纹");
    assertEquals(baseCard, reorderedProjection.page().primary());

    // 换模型显示名、课名、教材模板、语言等只影响呈现策略的字段；再加一个无关 SEARCH 调用与一条最新修订搜索记录。
    var renamedModels = new ArrayList<>(base.models());
    renamedModels.set(0, model("m1", "completely-renamed-model", "2026-01-01T00:00:00Z"));
    var extraTools = new ArrayList<>(base.tools());
    extraTools.add(tool("ts1", "WORKSPACE_SEARCH", "COMPLETED", "2026-01-01T00:00:01.500Z", "m1"));
    var extraRecords = new ArrayList<>(base.records());
    extraRecords.add(
        record(
            "r-search",
            1,
            "TOOL_CALL",
            "ts1",
            0,
            "RESULT",
            "COMPLETE",
            "2026-01-01T00:00:01.500Z"));
    var extraBlocks = new ArrayList<>(base.blocks());
    extraBlocks.add(block("r-search", 1, "b-search", 0, 0, "TOOL", "TOOL_RESULT", "ts1", 100, 140));
    var changed =
        new TeachingSnapshot(
            base.run(),
            base.task(),
            base.stopCause(),
            base.lastRunSeq(),
            base.evidenceVersion(),
            renamedModels,
            extraTools,
            base.gatewayChecksByToolCall(),
            extraRecords,
            extraBlocks,
            base.links(),
            base.planNodes(),
            base.handoffs(),
            base.assemblies(),
            base.pendingApprovals(),
            "completely-different-lesson",
            "other-launch",
            base.inputOrigins());
    var changedProjection = project(changed);
    assertEquals(baseCard.cardId(), changedProjection.page().primary().cardId());
    assertEquals(baseCard.prompt().id(), changedProjection.page().primary().prompt().id());
    assertEquals("S03", changedProjection.page().primary().ruleKey());
    assertNotEquals(
        baseFingerprint, changedProjection.factFingerprint(), "新搜索记录应改变事实指纹并让旧 token 过期");
  }

  @Test
  void everyCandidateSlotReferencesRealBasesAndStayBounded() {
    var snapshots =
        List.of(
            linkedSnapshot("r-tool", "b-tool-res", RunStatus.COMPLETED, null),
            writeSnapshot(RunStatus.COMPLETED, null, List.of(commit(DIGEST_A, DIGEST_B))),
            writeSnapshot(RunStatus.COMPLETED, null, List.of(commit(DIGEST_A, null))),
            snapshot(
                RunStatus.RUNNING,
                null,
                List.of(model("m1", "model-A", "2026-01-01T00:00:00Z")),
                List.of(),
                Map.of(),
                List.of(),
                List.of(),
                List.of(),
                null,
                null));
    for (var snapshot : snapshots) {
      var projection = project(snapshot);
      for (var c : projection.byCardId().values()) {
        assertBasisClosed(snapshot, c.guided());
        assertBasisClosed(snapshot, c.independent());
        if (c.promptPlan() != null) {
          assertEquals(c.guided().prompt().id(), c.independent().prompt().id());
          assertEquals(c.promptPlan().promptId(), c.guided().prompt().id());
          assertTrue(
              c.promptPlan()
                  .allowedChoiceIds()
                  .containsAll(c.guided().prompt().choices().stream().map(ChoiceDto::id).toList()));
          assertEquals(
              c.guided().prompt().choices().stream().map(ChoiceDto::id).toList(),
              c.independent().prompt().choices().stream().map(ChoiceDto::id).toList());
        }
      }
      var page = projection.page();
      assertEquals("2.2", page.schema());
      assertTrue(
          page.state().equals("READY")
              || page.state().equals("GAP")
              || page.state().equals("EMPTY"));
      assertTrue(page.others().size() <= 2);
    }
  }

  @Test
  void workflowDependencyOriginRendersOneInformativeDerivedCardWithoutAQuestionOrStrongClaim() {
    String at = "2026-01-01T00:00:02Z";
    var input =
        new RecordView(
            "r-origin-in",
            1,
            RUN,
            null,
            "node-recv",
            "att-recv",
            "agent-1",
            "main",
            "MODEL_CALL",
            "m-origin",
            0,
            "INPUT",
            "COMPLETE",
            "JSON",
            "RECONSTRUCTED",
            "v1",
            400L,
            400L,
            null,
            at);
    var userBlock = block("r-origin-in", 1, "b-origin-user", 0, 0, "USER", "TEXT", null, 0, 40);
    var origin =
        new TeachingSnapshot.InputOriginFact(
            DIGEST_A,
            RUN,
            "r-origin-in",
            1,
            "b-origin-user",
            "att-recv",
            "node-src",
            "WORKFLOW_ATTEMPT",
            "node-src",
            "att-src",
            0,
            "RESULT",
            null,
            "DERIVED_FROM",
            1);
    var snap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            9L,
            3L,
            List.of(model("m-origin", "model-A", "2026-01-01T00:00:00Z")),
            List.of(),
            Map.of(),
            List.of(input),
            List.of(userBlock),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(origin));
    var projection = project(snap);
    var candidate =
        projection.byCardId().values().stream()
            .filter(c -> "teaching.s04.workflowDerivedTitle".equals(c.guided().title().key()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("有来源行但未生成 S04 派生说明卡"));
    var card = candidate.guided();
    assertEquals("S04", card.ruleKey());
    assertEquals("DERIVED_FROM", card.relation());
    assertEquals("PREPARED", card.dispatch());
    assertNull(card.prompt(), "单侧派生说明不得伪造 LOCATE 题");
    assertTrue(card.bases().stream().anyMatch(b -> "ORIGIN".equals(b.kind())));
    assertTrue(
        card.facts().stream().anyMatch(f -> "teaching.s04.fact.workflowDerived".equals(f.key())));
    assertTrue(
        card.limits().stream().anyMatch(f -> "teaching.s04.limit.workflowDerived".equals(f.key())));
    assertEquals("teaching.material.workflowInput", card.materials().getFirst().caption().key());
    assertBasisClosed(snap, card);

    var wrongAttempt =
        new TeachingSnapshot.InputOriginFact(
            DIGEST_B,
            RUN,
            "r-origin-in",
            1,
            "b-origin-user",
            "att-other",
            "node-src",
            "WORKFLOW_ATTEMPT",
            "node-src",
            "att-src",
            0,
            "RESULT",
            null,
            "DERIVED_FROM",
            1);
    var rejected =
        new TeachingSnapshot(
            snap.run(),
            snap.task(),
            snap.stopCause(),
            snap.lastRunSeq(),
            snap.evidenceVersion(),
            snap.models(),
            snap.tools(),
            snap.gatewayChecksByToolCall(),
            snap.records(),
            snap.blocks(),
            snap.links(),
            snap.planNodes(),
            snap.handoffs(),
            snap.assemblies(),
            snap.pendingApprovals(),
            snap.lessonTemplateId(),
            snap.lessonLaunchId(),
            List.of(wrongAttempt));
    assertTrue(
        project(rejected).byCardId().values().stream()
            .noneMatch(c -> "teaching.s04.workflowDerivedTitle".equals(c.guided().title().key())),
        "错误接收尝试的来源不得生成派生卡");

    var second =
        new TeachingSnapshot.InputOriginFact(
            DIGEST_B,
            RUN,
            "r-origin-in",
            1,
            "b-origin-user",
            "att-recv",
            "node-src-2",
            "WORKFLOW_ATTEMPT",
            "node-src-2",
            "att-src-2",
            0,
            "RESULT",
            null,
            "DERIVED_FROM",
            1);
    var conflicted =
        new TeachingSnapshot(
            snap.run(),
            snap.task(),
            snap.stopCause(),
            snap.lastRunSeq(),
            snap.evidenceVersion(),
            snap.models(),
            snap.tools(),
            snap.gatewayChecksByToolCall(),
            snap.records(),
            snap.blocks(),
            snap.links(),
            snap.planNodes(),
            snap.handoffs(),
            snap.assemblies(),
            snap.pendingApprovals(),
            snap.lessonTemplateId(),
            snap.lessonLaunchId(),
            List.of(origin, second));
    var conflictCard =
        project(conflicted).byCardId().values().stream()
            .map(c -> c.guided())
            .filter(c -> "CONFLICT".equals(c.relation()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("同块两条同接收来源应生成 CONFLICT 说明候选"));
    assertEquals("teaching.s04.conflictTitle", conflictCard.title().key());
    assertEquals("UNKNOWN", conflictCard.dispatch());
    assertNull(conflictCard.prompt(), "冲突说明不得生成单选题目");
    assertEquals(2, conflictCard.bases().stream().filter(b -> "ORIGIN".equals(b.kind())).count());
    assertTrue(
        conflictCard.limits().stream()
            .anyMatch(f -> "teaching.s04.limit.conflict".equals(f.key())));
    assertBasisClosed(conflicted, conflictCard);

    var secondParent =
        new TeachingSnapshot.InputOriginFact(
            "c".repeat(64),
            RUN,
            "r-origin-in",
            1,
            "b-origin-user",
            "att-recv",
            "node-src-3",
            "WORKFLOW_ATTEMPT",
            "node-src-3",
            "att-src-3",
            1,
            "RESULT",
            null,
            "DERIVED_FROM",
            1);
    var multiParent =
        new TeachingSnapshot(
            snap.run(),
            snap.task(),
            snap.stopCause(),
            snap.lastRunSeq(),
            snap.evidenceVersion(),
            snap.models(),
            snap.tools(),
            snap.gatewayChecksByToolCall(),
            snap.records(),
            snap.blocks(),
            snap.links(),
            snap.planNodes(),
            snap.handoffs(),
            snap.assemblies(),
            snap.pendingApprovals(),
            snap.lessonTemplateId(),
            snap.lessonLaunchId(),
            List.of(origin, secondParent));
    var multiCard =
        project(multiParent).byCardId().values().stream()
            .map(c -> c.guided())
            .filter(c -> "DERIVED_FROM".equals(c.relation()))
            .filter(
                c ->
                    c.facts().stream()
                        .anyMatch(f -> "teaching.s04.fact.workflowMultiParent".equals(f.key())))
            .findFirst()
            .orElseThrow(() -> new AssertionError("不同 ordinal 的多来源应生成多父派生说明候选"));
    assertEquals("teaching.s04.workflowDerivedTitle", multiCard.title().key());
    assertEquals("PREPARED", multiCard.dispatch());
    assertNull(multiCard.prompt(), "多父派生说明不得生成单选题目");
    assertEquals(2, multiCard.bases().stream().filter(b -> "ORIGIN".equals(b.kind())).count());
    assertBasisClosed(multiParent, multiCard);
  }

  @Test
  void workflowCarriedEvidenceAndToolReferencesStayTypedWithoutCreatingConflict() {
    String at = "2026-01-01T00:00:02Z";
    var input =
        new RecordView(
            "r-carried-in",
            1,
            RUN,
            null,
            "node-recv",
            "att-recv",
            "agent-1",
            "main",
            "MODEL_CALL",
            "m-carried",
            0,
            "INPUT",
            "COMPLETE",
            "JSON",
            "RECONSTRUCTED",
            "v1",
            400L,
            400L,
            null,
            at);
    var userBlock = block("r-carried-in", 1, "b-carried-user", 0, 0, "USER", "TEXT", null, 0, 40);
    UUID toolCallId = UUID.fromString("00000000-0000-0000-0000-0000000000a1");
    String toolId = toolCallId.toString();
    var tool = tool(toolId, "读取授权文件", "COMPLETED", "2026-01-01T00:00:01Z", "m-carried");
    var resultOrigin =
        new TeachingSnapshot.InputOriginFact(
            DIGEST_A,
            RUN,
            "r-carried-in",
            1,
            "b-carried-user",
            "att-recv",
            "node-src",
            "WORKFLOW_ATTEMPT",
            "node-src",
            "att-src",
            0,
            "RESULT",
            null,
            "DERIVED_FROM",
            1);
    var evidenceOrigin =
        new TeachingSnapshot.InputOriginFact(
            "c".repeat(64),
            RUN,
            "r-carried-in",
            1,
            "b-carried-user",
            "att-recv",
            "node-src",
            "WORKFLOW_ATTEMPT",
            "node-src",
            "att-src",
            0,
            "EVIDENCE",
            null,
            "DERIVED_FROM",
            1);
    var toolOrigin =
        new TeachingSnapshot.InputOriginFact(
            "d".repeat(64),
            RUN,
            "r-carried-in",
            1,
            "b-carried-user",
            "att-recv",
            "node-src",
            "TOOL_CALL",
            "node-src",
            toolId,
            0,
            "TOOL_EVIDENCE",
            null,
            "DERIVED_FROM",
            1);
    var snap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            9L,
            3L,
            List.of(model("m-carried", "model-A", "2026-01-01T00:00:00Z")),
            List.of(tool),
            Map.of(),
            List.of(input),
            List.of(userBlock),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(resultOrigin, evidenceOrigin, toolOrigin));
    var projection = project(snap);
    assertTrue(
        projection.byCardId().values().stream()
            .anyMatch(c -> "teaching.s04.workflowDerivedTitle".equals(c.guided().title().key())),
        "RESULT 来源卡仍独立生成");
    var evidenceCard =
        projection.byCardId().values().stream()
            .map(c -> c.guided())
            .filter(c -> "teaching.s04.workflowEvidenceFieldTitle".equals(c.title().key()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("EVIDENCE 字段来源应生成独立说明卡"));
    assertEquals("DERIVED_FROM", evidenceCard.relation());
    assertNull(evidenceCard.prompt());
    assertTrue(hasFact(evidenceCard, "teaching.s04.fact.workflowEvidenceField"));
    assertTrue(
        evidenceCard.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s04.limit.evidenceFieldNotResult")));
    assertBasisClosed(snap, evidenceCard);
    var refCard =
        projection.byCardId().values().stream()
            .map(c -> c.guided())
            .filter(c -> "teaching.s04.workflowToolReferenceTitle".equals(c.title().key()))
            .findFirst()
            .orElseThrow(() -> new AssertionError("TOOL_EVIDENCE 引用应生成独立说明卡"));
    assertNull(refCard.prompt(), "工具回执引用不是本次模型执行工具，不生成判分题");
    assertTrue(hasFact(refCard, "teaching.s04.fact.workflowToolReferenceWithStatus"));
    assertEquals(
        "COMPLETED",
        slotValue(
            refCard.facts().stream()
                .filter(f -> f.key().equals("teaching.s04.fact.workflowToolReferenceWithStatus"))
                .findFirst()
                .orElseThrow(),
            "status"));
    assertTrue(
        refCard.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s04.limit.toolReferenceNotExecution")));
    assertTrue(
        refCard.materials().stream()
            .anyMatch(m -> "teaching.material.upstreamToolCall".equals(m.caption().key())));
    assertTrue(
        refCard.bases().stream()
            .anyMatch(b -> "ORIGIN".equals(b.kind()) && ("act_tc_" + toolId).equals(b.actionId())));
    assertBasisClosed(snap, refCard);
    assertTrue(
        projection.byCardId().values().stream()
            .noneMatch(c -> "CONFLICT".equals(c.guided().relation())),
        "RESULT / EVIDENCE / TOOL_EVIDENCE 同为 ordinal 0 时不得被误判为同键冲突");

    var unresolved =
        new TeachingSnapshot.InputOriginFact(
            "e".repeat(64),
            RUN,
            "r-carried-in",
            1,
            "b-carried-user",
            "att-recv",
            "node-src",
            "TOOL_CALL",
            "node-src",
            "00000000-0000-0000-0000-0000000000ff",
            0,
            "TOOL_EVIDENCE",
            null,
            "DERIVED_FROM",
            1);
    var unresolvedSnap =
        new TeachingSnapshot(
            snap.run(),
            snap.task(),
            snap.stopCause(),
            snap.lastRunSeq(),
            snap.evidenceVersion(),
            snap.models(),
            snap.tools(),
            snap.gatewayChecksByToolCall(),
            snap.records(),
            snap.blocks(),
            snap.links(),
            snap.planNodes(),
            snap.handoffs(),
            snap.assemblies(),
            snap.pendingApprovals(),
            snap.lessonTemplateId(),
            snap.lessonLaunchId(),
            List.of(unresolved));
    assertTrue(
        project(unresolvedSnap).byCardId().values().stream()
            .noneMatch(
                c -> "teaching.s04.workflowToolReferenceTitle".equals(c.guided().title().key())),
        "无法按 toolCallId 解析到真实工具调用的引用不能画成已确认的上游执行");
  }

  @Test
  void s02ExplainsDeclaredToolCutsBeforeInvocationAndKeepsAssemblySeparateFromExecution() {
    String at = "2026-01-01T00:00:03Z";
    var readTool = tool("tc-read", "读取授权文件", "COMPLETED", at, "m-asm");
    java.util.function.BiFunction<AssemblyFact, List<ToolData>, TeachingSnapshot> snapFor =
        (assembly, tools) ->
            new TeachingSnapshot(
                run(RunStatus.RUNNING),
                null,
                null,
                1L,
                1L,
                List.of(model("m-asm", "model-A", at)),
                tools,
                Map.of(),
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                List.of(assembly),
                List.of(),
                null,
                null,
                List.of());

    var cutWrite =
        new AssemblyFact(
            "agent-1",
            at,
            "def-1",
            2,
            List.of("读取授权文件", "修改授权文件"),
            List.of(),
            "IMPLEMENTER",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            List.of("WORKSPACE_READ", "WORKSPACE_WRITE"),
            List.of("WORKSPACE_READ"),
            Map.of("WORKSPACE_READ", "authorized", "WORKSPACE_WRITE", "writeGrantRemoved"),
            "assembled");
    var snapshot = snapFor.apply(cutWrite, List.of(readTool));
    var projection = project(snapshot);
    var c = candidate(projection, "S02");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals(4, c.priority());
    assertEquals("teaching.s02.title.cut.writeGrantRemoved", card.title().key());
    assertEquals("WORKSPACE_WRITE", slotValue(card.title(), "tool"));
    assertEquals("IMPLEMENTER", slotValue(fact(card, "teaching.s02.fact.roleProfile"), "role"));
    assertEquals(
        "WORKSPACE_READ, WORKSPACE_WRITE",
        slotValue(fact(card, "teaching.s02.fact.declaredTools"), "tools"));
    assertEquals(
        "WORKSPACE_READ", slotValue(fact(card, "teaching.s02.fact.effectiveTools"), "tools"));
    assertEquals(
        "WORKSPACE_READ", slotValue(fact(card, "teaching.s02.fact.executedTools"), "tools"));
    assertTrue(hasFact(card, "teaching.s02.fact.cut.writeGrantRemoved"));
    assertTrue(hasFact(card, "teaching.s02.fact.cutNotInvocation"));
    assertTrue(hasFact(card, "teaching.s02.fact.assembledNotExecuted"));
    assertEquals("teaching.material.assembly", card.materials().getFirst().caption().key());
    assertEquals("LOCATE", card.prompt().intent());
    assertEquals("teaching.s02.question.whyCut", card.prompt().question().key());
    var right = guidedChoiceByLabel(card, "teaching.s02.choice.cut.writeGrantRemoved");
    var wrong = guidedChoiceByLabel(card, "teaching.s02.choice.notInvoked");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals("teaching.s02.feedback.cutWrongNotInvoked", miss.explanation().getFirst().key());

    var cutRole =
        new AssemblyFact(
            "agent-1",
            at,
            "def-1",
            2,
            List.of("读取授权文件", "搜索授权文件"),
            List.of(),
            "ANALYST",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            List.of("WORKSPACE_READ", "WORKSPACE_SEARCH"),
            List.of("WORKSPACE_READ"),
            Map.of("WORKSPACE_READ", "authorized", "WORKSPACE_SEARCH", "roleNotAuthorized"),
            "assembled");
    var roleSnap = snapFor.apply(cutRole, List.of(readTool));
    var roleCandidate = candidate(project(roleSnap), "S02");
    assertBasisClosed(roleSnap, roleCandidate.guided());
    assertEquals("teaching.s02.title.cut.roleNotAuthorized", roleCandidate.guided().title().key());
    assertEquals("WORKSPACE_SEARCH", slotValue(roleCandidate.guided().title(), "tool"));
    var roleRight =
        guidedChoiceByLabel(roleCandidate.guided(), "teaching.s02.choice.cut.roleNotAuthorized");
    assertEquals(
        "CORRECT",
        TeachingGenerator.evaluate(roleCandidate, "ANSWER", roleRight.id(), null).verdict());

    var historical =
        new AssemblyFact(
            "agent-1",
            at,
            "def-1",
            1,
            List.of("读取授权文件"),
            List.of(),
            "ANALYST",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            null,
            null,
            null,
            null);
    var historicalSnap = snapFor.apply(historical, List.of());
    var historicalCandidate = candidate(project(historicalSnap), "S02");
    assertBasisClosed(historicalSnap, historicalCandidate.guided());
    assertEquals(
        "teaching.s02.title.effectiveOnlyHistorical", historicalCandidate.guided().title().key());
    assertNull(historicalCandidate.guided().prompt(), "历史记录没有裁剪决策时不能出判分题");
    assertTrue(
        historicalCandidate.guided().limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s02.limit.decisionMissing")));
    assertTrue(hasFact(historicalCandidate.guided(), "teaching.s02.fact.noToolExecuted"));
    assertTrue(hasFact(historicalCandidate.guided(), "teaching.s02.fact.assembledNotExecuted"));

    var noCut =
        new AssemblyFact(
            "agent-1",
            at,
            "def-1",
            2,
            List.of("读取授权文件"),
            List.of(),
            "ANALYST",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            List.of("WORKSPACE_READ"),
            List.of("WORKSPACE_READ"),
            Map.of("WORKSPACE_READ", "authorized"),
            "assembled");
    var noCutSnap = snapFor.apply(noCut, List.of(readTool));
    var noCutCandidate = candidate(project(noCutSnap), "S02");
    assertBasisClosed(noCutSnap, noCutCandidate.guided());
    assertEquals("teaching.s02.title.assembledNoCut", noCutCandidate.guided().title().key());
    assertTrue(hasFact(noCutCandidate.guided(), "teaching.s02.fact.noCutDeclared"));
    assertNull(noCutCandidate.guided().prompt());
    assertNull(noCutCandidate.guided().experiment(), "没有写授权时不能提供移除写授权的 E02 入口");

    var writer =
        new AssemblyFact(
            "agent-1",
            at,
            "def-1",
            2,
            List.of("读取授权文件", "修改授权文件"),
            List.of(),
            "IMPLEMENTER",
            true,
            1,
            true,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ", "WORKSPACE_WRITE"),
            List.of("WORKSPACE_READ", "WORKSPACE_WRITE"),
            List.of("WORKSPACE_READ", "WORKSPACE_WRITE"),
            Map.of("WORKSPACE_READ", "authorized", "WORKSPACE_WRITE", "authorized"),
            "assembled");
    var writerSnap = snapFor.apply(writer, List.of(readTool));
    var writerCandidate = candidate(project(writerSnap), "S02");
    assertBasisClosed(writerSnap, writerCandidate.guided());
    assertEquals("E02", writerCandidate.guided().experiment(), "只有基线已有写授权且最终仍装配写工具的 S02 卡才链接 E02");
    assertNull(card.experiment(), "原基线写授权已被撤回的历史裁剪卡不应链接 E02");
  }

  @Test
  void s01ReadsDependencyEdgesAndPendingStatusWithoutInventingSchedulingReasons() {
    String at = "2026-01-01T00:00:00Z";
    var a =
        new PlanNodeFact(
            "node-a",
            1,
            "collect",
            "收集证据",
            "RESEARCH",
            "ANALYST",
            "COMPLETED",
            null,
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var b =
        new PlanNodeFact(
            "node-b",
            2,
            "draft",
            "整理结论",
            "SYNTHESIS",
            "WRITER",
            "PENDING",
            null,
            "pv-1",
            false,
            false,
            List.of("node-a"),
            null,
            null);
    var c =
        new PlanNodeFact(
            "node-c",
            3,
            "check",
            "交叉验证",
            "VERIFY",
            "REVIEWER",
            "PENDING",
            null,
            "pv-1",
            true,
            false,
            List.of(),
            null,
            null);
    var d =
        new PlanNodeFact(
            "node-d",
            4,
            "publish",
            "发布结论",
            "DELIVERY",
            "WRITER",
            "PENDING",
            null,
            "pv-1",
            false,
            false,
            List.of(),
            null,
            null);
    var snapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(a, b, c, d),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var projection = project(snapshot);
    var c1 = candidate(projection, "S01");
    var card = c1.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("teaching.s01.title.dependencyNode", card.title().key());
    assertEquals("整理结论", slotValue(card.title(), "node"));
    assertEquals("PENDING", slotValue(fact(card, "teaching.s01.fact.nodeStatus"), "status"));
    assertEquals("收集证据", slotValue(fact(card, "teaching.s01.fact.directDependencies"), "deps"));
    assertTrue(hasFact(card, "teaching.s01.fact.pendingMeaning"));
    assertTrue(hasFact(card, "teaching.s01.fact.noOrderConstraint"));
    assertEquals("PLAN", card.materials().getFirst().role());
    assertEquals("teaching.material.planNode", card.materials().getFirst().caption().key());
    assertEquals("LOCATE", card.prompt().intent());
    var correct =
        card.prompt().choices().stream()
            .filter(ch -> ch.label().key().equals("teaching.s01.choice.directDependency"))
            .findFirst()
            .orElseThrow();
    var wrongs =
        card.prompt().choices().stream()
            .filter(ch -> ch.label().key().equals("teaching.s01.choice.unrelatedNode"))
            .toList();
    assertEquals(2, wrongs.size());
    assertEquals("收集证据", slotValue(correct.label(), "node"));
    assertEquals("CORRECT", TeachingGenerator.evaluate(c1, "ANSWER", correct.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c1, "ANSWER", wrongs.getFirst().id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals("teaching.s01.feedback.wrongDependency", miss.explanation().getFirst().key());
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s01.limit.noSchedulerReason")));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s01.limit.parallelNotExecuted")));
    assertEquals("DEPENDS_ON", card.relation());

    var onlyA =
        new PlanNodeFact(
            "node-a",
            1,
            "collect",
            "收集证据",
            "RESEARCH",
            "ANALYST",
            "COMPLETED",
            null,
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var noDepsSnap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(onlyA),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var noDeps = candidate(project(noDepsSnap), "S01").guided();
    assertBasisClosed(noDepsSnap, noDeps);
    assertTrue(hasFact(noDeps, "teaching.s01.fact.noDependencies"));
    assertNull(noDeps.prompt(), "没有前置依赖时不得生成依赖定位题");
  }

  @Test
  void s06ReadsLocalPrefixAndVendorCacheAsSeparateObservationsWithoutInventingCompaction() {
    String at = "2026-01-01T00:00:00Z";
    var cached =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-1",
            "model-A",
            1000,
            100,
            500L,
            null,
            768,
            null,
            null,
            "VENDOR_API_AGENTSCOPE",
            "a".repeat(64),
            0.75,
            3);
    var snapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(cached),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var projection = project(snapshot);
    var c = candidate(projection, "S06");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("teaching.s06.title.prefixComparison", card.title().key());
    assertEquals("3", slotValue(card.title(), "matched"));
    assertEquals("3", slotValue(fact(card, "teaching.s06.fact.localPrefixRatio"), "matched"));
    assertEquals("0.75", slotValue(fact(card, "teaching.s06.fact.localPrefixRatio"), "ratio"));
    var brk = fact(card, "teaching.s06.fact.prefixBreak");
    assertEquals("3", slotValue(brk, "index"));
    assertEquals("DynamicMessages", slotValue(brk, "block"));
    var vendor = fact(card, "teaching.s06.fact.vendorCacheHit");
    assertEquals("768", slotValue(vendor, "hit"));
    assertEquals("VENDOR_API_AGENTSCOPE", slotValue(vendor, "source"));
    assertTrue(hasFact(card, "teaching.s06.fact.vendorCacheCountsPartial"));
    assertEquals("-", slotValue(card.materials().getFirst().preview(), "miss"));
    assertEquals("-", slotValue(card.materials().getFirst().preview(), "write"));
    assertEquals("1000", slotValue(fact(card, "teaching.s06.fact.inputTokens"), "tokens"));
    assertTrue(hasFact(card, "teaching.s06.fact.localVendorSeparate"));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s06.limit.contextCompositionMissing")));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s06.limit.cacheNotSavings")));
    assertEquals("OBSERVED", card.relation());
    assertEquals("MODEL", card.materials().getFirst().role());
    assertEquals("LOCATE", card.prompt().intent());
    var right = guidedChoiceByLabel(card, "teaching.s06.choice.localNotVendor");
    var wrong = guidedChoiceByLabel(card, "teaching.s06.choice.ratioIsVendorRate");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals("teaching.s06.feedback.localNotVendorWrong", miss.explanation().getFirst().key());
    assertEquals(3, card.prompt().choices().size());

    var firstCall =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06-first",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-1",
            "model-A",
            1000,
            100,
            500L,
            null,
            512,
            null,
            null,
            "VENDOR_API_AGENTSCOPE",
            "b".repeat(64),
            null,
            null);
    var firstSnap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(firstCall),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var firstCard = candidate(project(firstSnap), "S06").guided();
    assertBasisClosed(firstSnap, firstCard);
    assertEquals("teaching.s06.title.vendorCache", firstCard.title().key());
    assertTrue(hasFact(firstCard, "teaching.s06.fact.firstCallNotZero"));
    assertTrue(hasFact(firstCard, "teaching.s06.fact.vendorCacheHit"));
    assertNull(firstCard.prompt(), "只有供应商缓存字段时不出本地/供应商边界判分题");
    assertTrue(
        firstCard.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s06.limit.noCompactionInference")));
    assertTrue(
        firstCard.facts().stream()
            .noneMatch(f -> f.key().equals("teaching.s06.fact.localPrefixRatio")));

    // 供应商只上报 miss/write（没有 hit）仍是真实观测，不能因为 hit 为空就把整条调用丢弃。
    var usageOnly =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06-usage-only",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-3",
            "model-C",
            900,
            90,
            450L,
            null,
            null,
            123,
            45,
            "VENDOR_API_AGENTSCOPE",
            null,
            null,
            null);
    var usageOnlySnap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(usageOnly),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var usageCard = candidate(project(usageOnlySnap), "S06").guided();
    assertBasisClosed(usageOnlySnap, usageCard);
    assertEquals("teaching.s06.title.vendorCacheUsage", usageCard.title().key());
    assertEquals("123", slotValue(usageCard.title(), "miss"));
    assertEquals("45", slotValue(usageCard.title(), "write"));
    assertEquals("123", slotValue(fact(usageCard, "teaching.s06.fact.vendorCacheMiss"), "miss"));
    assertEquals("45", slotValue(fact(usageCard, "teaching.s06.fact.vendorCacheWrite"), "write"));
    assertTrue(hasFact(usageCard, "teaching.s06.fact.vendorCacheUnreported"));
    assertTrue(hasFact(usageCard, "teaching.s06.fact.vendorCacheCountsPartial"));
    assertFalse(hasFact(usageCard, "teaching.s06.fact.vendorCacheHit"));
    assertEquals("123", slotValue(usageCard.materials().getFirst().preview(), "miss"));
    assertEquals("45", slotValue(usageCard.materials().getFirst().preview(), "write"));
    assertNull(usageCard.prompt(), "只有供应商用量、没有本地比值时不出本地/供应商对照题");

    // 只有自己的前缀摘要/断层记录、尚无相邻比较比值时，也要能看到“有摘要不等于0%命中”。
    var digestOnly =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06-digest-only",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-4",
            "model-D",
            900,
            90,
            450L,
            null,
            null,
            null,
            null,
            "UNREPORTED",
            "d".repeat(64),
            null,
            1);
    var digestOnlySnap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(digestOnly),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var digestCard = candidate(project(digestOnlySnap), "S06").guided();
    assertBasisClosed(digestOnlySnap, digestCard);
    assertEquals("teaching.s06.title.prefixDigestOnly", digestCard.title().key());
    assertTrue(hasFact(digestCard, "teaching.s06.fact.firstCallNotZero"));
    var digestBreak = fact(digestCard, "teaching.s06.fact.prefixBreak");
    assertEquals("1", slotValue(digestBreak, "index"));
    assertEquals("FrozenMemorySnapshot", slotValue(digestBreak, "block"));
    assertFalse(hasFact(digestCard, "teaching.s06.fact.localPrefixRatio"));
    assertFalse(hasFact(digestCard, "teaching.s06.fact.vendorCacheHit"));
    assertEquals(
        "d".repeat(16) + "…", slotValue(digestCard.materials().getFirst().preview(), "prefix"));
    assertEquals("-", slotValue(digestCard.materials().getFirst().preview(), "ratio"));
    assertNull(digestCard.prompt());

    // 同一运行的其它真实缓存观测不能因“只选全局最完整的一条”而失去针对自身模型动作的 S06 入口；
    // 没有任何前缀/供应商观测的调用仍不生成候选，不借用其它调用的字段。
    var secondObserved =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06-second",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-2",
            "model-B",
            800,
            80,
            400L,
            null,
            256,
            null,
            null,
            "VENDOR_API_AGENTSCOPE",
            "c".repeat(64),
            null,
            null);
    var unobserved =
        new dev.workbench.persistence.repository.view.ModelData(
            "m-s06-unobserved",
            RUN,
            "COMPLETED",
            at,
            at,
            "agent-2",
            "model-B",
            800,
            80,
            400L,
            null,
            null,
            null,
            null,
            "UNREPORTED",
            null,
            null,
            null);
    var multiple =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(cached, firstCall, usageOnly, digestOnly, secondObserved, unobserved),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var multipleProjection = project(multiple);
    var s06Cards =
        multipleProjection.byCardId().values().stream()
            .filter(item -> item.ruleKey().equals("S06"))
            .map(TeachingGenerator.Candidate::guided)
            .toList();
    assertEquals(5, s06Cards.size(), "五个各有真实观测的模型派发各一条，未观测调用不应被硬造");
    assertEquals(
        java.util.Set.of(
            "act_mc_m-s06_d0",
            "act_mc_m-s06-first_d0",
            "act_mc_m-s06-usage-only_d0",
            "act_mc_m-s06-digest-only_d0",
            "act_mc_m-s06-second_d0"),
        s06Cards.stream()
            .map(TeachingCardDto::anchorActionId)
            .collect(java.util.stream.Collectors.toSet()));
    for (var s06Card : s06Cards) assertBasisClosed(multiple, s06Card);
  }

  // ---------------------------------------------------------------------------------------------
  // S05 · 网关决定性比较
  // ---------------------------------------------------------------------------------------------

  private static GatewayCheck grantCheck(String toolCode, String effect, int version) {
    var evidence = new LinkedHashMap<String, Object>();
    evidence.put("toolVersion", version);
    evidence.put("effect", effect);
    evidence.put("grantedByNode", toolCode);
    return new GatewayCheck("TOOL_REGISTRY_GRANT", "工具注册与节点权限", "PASS", "", 1L, evidence);
  }

  private static GatewayCheck casCheck(String status, String expected, String actual) {
    var evidence = new LinkedHashMap<String, Object>();
    if (expected != null) evidence.put("expectedVersion", expected);
    if (actual != null) evidence.put("actualVersion", actual);
    return new GatewayCheck("CAS_VERSION_GUARD", "CAS 版本守卫", status, "", 1L, evidence);
  }

  private static GatewayCheck byteLimitCheck(String status, long actualBytes, long maxBytes) {
    var evidence = new LinkedHashMap<String, Object>();
    evidence.put("maxBytes", maxBytes);
    evidence.put("actualBytes", actualBytes);
    return new GatewayCheck("WRITE_BYTE_LIMIT", "单次写入字节限额", status, "", 1L, evidence);
  }

  private static GatewayCheck postWriteCheck(String status, String after, String expectedWritten) {
    var evidence = new LinkedHashMap<String, Object>();
    evidence.put("afterSha256", after);
    evidence.put("expectedWrittenSha256", expectedWritten);
    evidence.put("postWriteSampled", true);
    evidence.put("matchesWrittenContent", expectedWritten != null && expectedWritten.equals(after));
    return new GatewayCheck("POST_WRITE_VERIFY", "落盘后校验", status, "", 1L, evidence);
  }

  private static GatewayCheck notExecuted(String gate) {
    return new GatewayCheck(gate, gate, "NOT_EXECUTED", "前序检查拒绝，动作未执行");
  }

  private static boolean hasFact(TeachingCardDto card, String key) {
    return card.facts().stream().anyMatch(k -> k.key().equals(key));
  }

  private static KeyedDto fact(TeachingCardDto card, String key) {
    return card.facts().stream()
        .filter(k -> k.key().equals(key))
        .findFirst()
        .orElseThrow(() -> new AssertionError("缺少事实 " + key));
  }

  @Test
  void s05CasPassShowsOperandsRuleComparisonAndFollowThrough() {
    var checks =
        List.of(
            grantCheck("WORKSPACE_WRITE", "WRITE", 1),
            casCheck("PASS", DIGEST_A, DIGEST_A),
            byteLimitCheck("PASS", 42, 1_000_000),
            commit(DIGEST_A, DIGEST_B),
            postWriteCheck("PASS", DIGEST_B, DIGEST_B));
    var snapshot = writeSnapshot(RunStatus.COMPLETED, null, checks);
    var projection = project(snapshot);
    var c = candidate(projection, "S05");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals(4, c.priority(), "有实际决定的网关比较属于顺位 4");
    assertTrue(c.targetDirect());
    assertTrue(c.twoSided());
    assertEquals("teaching.s05.title.casAllowed", card.title().key());
    assertEquals("E01", card.experiment(), "写前版本一致的 CAS 卡才提供 E01 只读版本变化实验入口");
    assertEquals(DIGEST_A, slotValue(fact(card, "teaching.s05.fact.casExpected"), "version"));
    assertEquals(DIGEST_A, slotValue(fact(card, "teaching.s05.fact.casActual"), "version"));
    assertTrue(hasFact(card, "teaching.s05.fact.casAllowedBecauseMatch"));
    assertTrue(hasFact(card, "teaching.s05.fact.casOperandSources"));
    assertTrue(hasFact(card, "teaching.s05.fact.atomicCommitted"));
    assertTrue(hasFact(card, "teaching.s05.fact.atomicChanged"));
    assertTrue(hasFact(card, "teaching.s05.fact.postWriteMatched"));
    assertTrue(hasFact(card, "teaching.s05.fact.postWriteBoundary"));
    assertEquals("LOCATE", card.prompt().intent());
    assertEquals("teaching.s05.question.casOutcome", card.prompt().question().key());
    assertEquals(3, card.prompt().choices().size());
    assertNotNull(c.promptPlan().correctChoiceId());
    var right = guidedChoiceByLabel(card, "teaching.s05.choice.casMatchAllow");
    var mismatch = guidedChoiceByLabel(card, "teaching.s05.choice.casMismatchDeny");
    var notChecked = guidedChoiceByLabel(card, "teaching.s05.choice.casNotChecked");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var wrong = TeachingGenerator.evaluate(c, "ANSWER", mismatch.id(), null);
    assertEquals("INCORRECT", wrong.verdict());
    assertEquals("RETRY", wrong.next());
    assertEquals("teaching.s05.feedback.casWrongWhenEqual", wrong.explanation().getFirst().key());
    assertEquals(
        "teaching.s05.feedback.casWrongWhenEqual",
        TeachingGenerator.evaluate(c, "ANSWER", notChecked.id(), null)
            .explanation()
            .getFirst()
            .key());
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s05.limit.readbackNotVerification")));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s05.limit.gatewayAllowNotBehavior")));
    assertTrue(card.occurrenceIds().contains("occ_gw_" + card.anchorActionId()));
    assertTrue(c.ready());
  }

  @Test
  void s05CasDenyIsGroundedInDifferentOperandsAndStopsTheAction() {
    var checks =
        List.of(
            grantCheck("WORKSPACE_WRITE", "WRITE", 1),
            casCheck("DENY", DIGEST_B, DIGEST_A),
            notExecuted("ATOMIC_WRITE_COMMIT"),
            notExecuted("POST_WRITE_VERIFY"));
    var snapshot = writeSnapshot(RunStatus.BLOCKED, null, checks);
    var projection = project(snapshot);
    var c = candidate(projection, "S05");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("teaching.s05.title.casBlocked", card.title().key());
    assertEquals(DIGEST_B, slotValue(fact(card, "teaching.s05.fact.casExpected"), "version"));
    assertEquals(DIGEST_A, slotValue(fact(card, "teaching.s05.fact.casActual"), "version"));
    assertTrue(hasFact(card, "teaching.s05.fact.casBlockedBecauseDifferent"));
    assertTrue(hasFact(card, "teaching.s05.fact.blockedActionNotRun"));
    assertFalse(hasFact(card, "teaching.s05.fact.atomicCommitted"));
    assertEquals("LOCATE", card.prompt().intent());
    var right = guidedChoiceByLabel(card, "teaching.s05.choice.casMismatchDeny");
    var wrong = guidedChoiceByLabel(card, "teaching.s05.choice.casMatchAllow");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals(
        "teaching.s05.feedback.casWrongWhenDifferent", miss.explanation().getFirst().key());
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s05.limit.denyScope")));
    assertTrue(
        card.limits().stream()
            .noneMatch(l -> l.key().equals("teaching.v01.limit.readbackNotVerification")));
  }

  @Test
  void s05ByteLimitAndContradictionsDoNotTreatNonPassAsDenial() {
    var blocked =
        writeSnapshot(
            RunStatus.BLOCKED,
            null,
            List.of(
                grantCheck("WORKSPACE_WRITE", "WRITE", 1),
                byteLimitCheck("DENY", 2_000_000, 1_000_000),
                notExecuted("ATOMIC_WRITE_COMMIT")));
    var blockedProjection = project(blocked);
    var blockedCard = candidate(blockedProjection, "S05").guided();
    assertBasisClosed(blocked, blockedCard);
    assertEquals("teaching.s05.title.byteLimitBlocked", blockedCard.title().key());
    assertEquals(
        "2000000", slotValue(fact(blockedCard, "teaching.s05.fact.byteActual"), "actualBytes"));
    assertEquals("1000000", slotValue(fact(blockedCard, "teaching.s05.fact.byteMax"), "maxBytes"));
    assertTrue(hasFact(blockedCard, "teaching.s05.fact.byteExceeded"));
    var tooLarge = guidedChoiceByLabel(blockedCard, "teaching.s05.choice.byteTooLarge");
    var within = guidedChoiceByLabel(blockedCard, "teaching.s05.choice.byteWithinLimit");
    assertEquals(
        "CORRECT",
        TeachingGenerator.evaluate(
                candidate(blockedProjection, "S05"), "ANSWER", tooLarge.id(), null)
            .verdict());
    var wrong =
        TeachingGenerator.evaluate(
            candidate(blockedProjection, "S05"), "ANSWER", within.id(), null);
    assertEquals(
        "teaching.s05.feedback.byteWrongWhenTooLarge", wrong.explanation().getFirst().key());

    var withinSnap =
        writeSnapshot(
            RunStatus.COMPLETED,
            null,
            List.of(
                grantCheck("WORKSPACE_WRITE", "WRITE", 1),
                byteLimitCheck("PASS", 42, 1_000_000),
                new GatewayCheck(
                    "CAS_VERSION_GUARD", "CAS 版本守卫", "NOT_RECORDED", "", null, Map.of())));
    var withinProjection = project(withinSnap);
    var withinCandidate = candidate(withinProjection, "S05");
    assertEquals("teaching.s05.title.byteLimitAllowed", withinCandidate.guided().title().key());
    assertTrue(hasFact(withinCandidate.guided(), "teaching.s05.fact.byteWithin"));
    var withinRight =
        guidedChoiceByLabel(withinCandidate.guided(), "teaching.s05.choice.byteWithinLimit");
    assertEquals(
        "CORRECT",
        TeachingGenerator.evaluate(withinCandidate, "ANSWER", withinRight.id(), null).verdict());

    var contradiction =
        writeSnapshot(
            RunStatus.COMPLETED,
            null,
            List.of(
                grantCheck("WORKSPACE_WRITE", "WRITE", 1),
                casCheck("PASS", DIGEST_B, DIGEST_A),
                commit(DIGEST_A, DIGEST_B)));
    var contradictionCandidate = candidate(project(contradiction), "S05");
    assertBasisClosed(contradiction, contradictionCandidate.guided());
    assertEquals(
        "teaching.s05.title.casRecordConflict", contradictionCandidate.guided().title().key());
    assertNull(contradictionCandidate.guided().prompt(), "操作数与状态矛盾时不得生成判分题");
    assertNull(contradictionCandidate.promptPlan());
    assertTrue(hasFact(contradictionCandidate.guided(), "teaching.s05.fact.casPassButDifferent"));
    assertTrue(
        contradictionCandidate.guided().limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s05.limit.casConflict")));

    var incomplete =
        writeSnapshot(
            RunStatus.COMPLETED,
            null,
            List.of(
                grantCheck("WORKSPACE_WRITE", "WRITE", 1),
                casCheck("NOT_RECORDED", DIGEST_A, null)));
    var incompleteCandidate = candidate(project(incomplete), "S05");
    assertBasisClosed(incomplete, incompleteCandidate.guided());
    assertEquals("teaching.s05.title.casIncomplete", incompleteCandidate.guided().title().key());
    assertNull(incompleteCandidate.guided().prompt());
    assertTrue(hasFact(incompleteCandidate.guided(), "teaching.s05.fact.casWithoutComparison"));
    assertEquals(
        DIGEST_A,
        slotValue(fact(incompleteCandidate.guided(), "teaching.s05.fact.casExpected"), "version"));
    assertTrue(
        incompleteCandidate.guided().limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s05.limit.casIncomplete")));
  }

  @Test
  void s05ReadOnlyGrantExplainsNotApplicableWithoutDenialOrGrade() {
    var checks =
        List.of(
            grantCheck("WORKSPACE_READ", "READ_ONLY", 1),
            new GatewayCheck(
                "PATH_WHITELIST",
                "路径白名单与读写隔离",
                "SKIP",
                "无路径参数",
                1L,
                Map.of("targetPaths", List.of(), "skipReason", "NO_PATH_PARAM")),
            new GatewayCheck(
                "DECLARATIVE_SECURITY_HOOK",
                "声明式安全 Hook",
                "NOT_ENABLED",
                "未启用",
                1L,
                Map.of("enabled", false)),
            new GatewayCheck(
                "CAS_VERSION_GUARD",
                "CAS 版本守卫",
                "NOT_APPLICABLE",
                "非工作区文件写入",
                1L,
                Map.of("reason", "NON_WORKSPACE_WRITE")),
            new GatewayCheck(
                "RISK_ASSESSMENT",
                "风险分级",
                "LOW",
                "只读",
                1L,
                Map.of("riskLevel", "LOW", "requiresApproval", false)));
    var snapshot =
        snapshot(
            RunStatus.COMPLETED,
            null,
            List.of(),
            List.of(tool("tr1", "读取授权文件", "COMPLETED", "2026-01-01T00:01:00Z", null)),
            Map.of("tr1", checks),
            List.of(),
            List.of(),
            List.of(),
            null,
            null);
    var candidate = candidate(project(snapshot), "S05");
    var card = candidate.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("teaching.s05.title.gatewayAllowed", card.title().key());
    assertTrue(hasFact(card, "teaching.s05.fact.noDenyRecorded"));
    assertTrue(hasFact(card, "teaching.s05.fact.writeGatesNotApplicable"));
    assertTrue(hasFact(card, "teaching.s05.fact.riskNoApproval"));
    assertTrue(hasFact(card, "teaching.s05.fact.grantedByNode"));
    assertNull(card.prompt(), "只读放行没有可判分的操作数比较时不出统计题");
    assertNull(candidate.promptPlan());
    assertEquals("NOT_APPLICABLE", card.relation());
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s05.limit.gatewayAllowNotBehavior")));
    assertTrue(
        card.facts().stream()
            .noneMatch(k -> k.key().equals("teaching.s05.fact.casBlockedBecauseDifferent")));
  }

  @Test
  void s07ExplainsOnlyRecordedFrozenMemoryMatchesWithoutInventingCandidatesOrImpact() {
    String at = "2026-01-01T00:00:03Z";
    var first =
        new dev.workbench.store.ReaderProjectionStore.MemoryMatchFact(
            "mem-1",
            "SEMANTIC",
            0.912345,
            "bm25=1.00, vector=0.80, rrf=0.00, path=0.00, recency=0.10, confidence=0.90,"
                + " lexical=1.00",
            3);
    var second =
        new dev.workbench.store.ReaderProjectionStore.MemoryMatchFact(
            "mem-2", "EPISODIC", 0.42, "bm25=0.10, vector=0.50", 1);
    var assembly =
        new dev.workbench.store.ReaderProjectionStore.AssemblyFact(
            "agent-1",
            at,
            "def-1",
            1,
            List.of("读取授权文件"),
            List.of(),
            "ANALYST",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            null,
            null,
            null,
            null,
            List.of(first, second));
    var snapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-mem", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(assembly),
            List.of(),
            null,
            null,
            List.of());
    var projection = project(snapshot);
    var c =
        projection.byCardId().values().stream()
            .filter(item -> item.ruleKey().equals("S07"))
            .filter(
                item ->
                    "mem-1"
                        .equals(
                            slotValue(fact(item.guided(), "teaching.s07.fact.memoryId"), "memory")))
            .findFirst()
            .orElseThrow();
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("teaching.s07.title.injected", card.title().key());
    assertEquals("OBSERVED", card.relation());
    assertEquals("MEMORY", card.materials().getFirst().role());
    assertEquals("mem-1", slotValue(fact(card, "teaching.s07.fact.memoryId"), "memory"));
    assertEquals("SEMANTIC", slotValue(fact(card, "teaching.s07.fact.memoryTypeVersion"), "type"));
    assertEquals("3", slotValue(fact(card, "teaching.s07.fact.memoryTypeVersion"), "version"));
    assertEquals("0.9123", slotValue(fact(card, "teaching.s07.fact.memoryScore"), "score"));
    assertTrue(
        slotValue(fact(card, "teaching.s07.fact.memoryRecallReason"), "reason")
            .contains("vector=0.80"));
    assertTrue(hasFact(card, "teaching.s07.fact.memoryInjectedFromAdapter"));
    assertEquals("1", slotValue(fact(card, "teaching.s07.fact.otherMemoryMatches"), "count"));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s07.limit.noCandidates")));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s07.limit.noContent")));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s07.limit.scoreNotImpact")));
    assertEquals("LOCATE", card.prompt().intent());
    var right = guidedChoiceByLabel(card, "teaching.s07.choice.injectedRecorded");
    var wrong = guidedChoiceByLabel(card, "teaching.s07.choice.noOtherCandidate");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals(
        "teaching.s07.feedback.injectedRecordedWrong", miss.explanation().getFirst().key());

    // 第二条也是冻结装配里实际注入的记忆。旧实现只取 findFirst，虽声称“另有 1 条”却没有任何入口可查看它；
    // 每条真实匹配必须有各自的 S07 候选和闭合的自身事实，不从评分或名称推断其它候选/筛选/影响。
    var s07Cards =
        projection.byCardId().values().stream()
            .filter(item -> item.ruleKey().equals("S07"))
            .map(TeachingGenerator.Candidate::guided)
            .toList();
    assertEquals(2, s07Cards.size(), "两条真实注入记忆各一条，不把第二条只写成计数");
    assertEquals(
        java.util.Set.of("mem-1", "mem-2"),
        s07Cards.stream()
            .map(memoryCard -> slotValue(fact(memoryCard, "teaching.s07.fact.memoryId"), "memory"))
            .collect(java.util.stream.Collectors.toSet()));
    for (var memoryCard : s07Cards) assertBasisClosed(snapshot, memoryCard);
    var secondCard =
        s07Cards.stream()
            .filter(
                memoryCard ->
                    "mem-2"
                        .equals(
                            slotValue(fact(memoryCard, "teaching.s07.fact.memoryId"), "memory")))
            .findFirst()
            .orElseThrow();
    assertEquals(
        "EPISODIC", slotValue(fact(secondCard, "teaching.s07.fact.memoryTypeVersion"), "type"));
    assertEquals(
        "1", slotValue(fact(secondCard, "teaching.s07.fact.memoryTypeVersion"), "version"));
    assertEquals("0.4200", slotValue(fact(secondCard, "teaching.s07.fact.memoryScore"), "score"));
    assertTrue(hasFact(secondCard, "teaching.s07.fact.memoryInjectedFromAdapter"));

    var withNull =
        new dev.workbench.store.ReaderProjectionStore.AssemblyFact(
            "agent-1",
            at,
            "def-1",
            1,
            List.of("读取授权文件"),
            List.of(),
            "ANALYST",
            true,
            1,
            false,
            "ws-1",
            DIGEST_A,
            List.of("WORKSPACE_READ"),
            null,
            null,
            null,
            null,
            null);
    var noMemorySnap =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-mem", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(withNull),
            List.of(),
            null,
            null,
            List.of());
    assertTrue(
        project(noMemorySnap).byCardId().values().stream()
            .noneMatch(view -> "S07".equals(view.ruleKey())),
        "未记录记忆的旧装配不能伪造 S07");
  }

  @Test
  void s08ReplaysRecordedLimitsAndStopCauseWithoutInventingRemainingBudgetOrCheckpoints() {
    String at = "2026-01-01T00:00:03Z";
    var limitedRun =
        new RunSnapshot(
            RUN_UUID,
            UUID.fromString("00000000-0000-0000-0000-000000000099"),
            null,
            RunStatus.LIMITED,
            4,
            11,
            10,
            20,
            3,
            32000L,
            2,
            180,
            42000L,
            6,
            15);
    var snapshot =
        new TeachingSnapshot(
            limitedRun,
            null,
            "MODEL_ROUND_LIMIT",
            1L,
            1L,
            List.of(model("m-s08", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var c = candidate(project(snapshot), "S08");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals(
        "act_outcome_" + RUN, card.anchorActionId(), "运行级限额/终止事实必须归于真实运行终点，不能因有模型调用就任意归到第一条模型");
    assertEquals("teaching.s08.title.recordedLimits", card.title().key());
    assertEquals("OBSERVED", card.relation());
    assertEquals("LIMITED", slotValue(fact(card, "teaching.s08.fact.runStatus"), "status"));
    assertEquals("4", slotValue(fact(card, "teaching.s08.fact.maxRounds"), "used"));
    assertEquals("10", slotValue(fact(card, "teaching.s08.fact.maxRounds"), "max"));
    assertEquals("11", slotValue(fact(card, "teaching.s08.fact.maxTools"), "used"));
    assertEquals("20", slotValue(fact(card, "teaching.s08.fact.maxTools"), "max"));
    assertEquals("3", slotValue(fact(card, "teaching.s08.fact.maxPerTool"), "max"));
    assertEquals("32000", slotValue(fact(card, "teaching.s08.fact.maxReportedTokens"), "max"));
    assertEquals("180", slotValue(fact(card, "teaching.s08.fact.maxSeconds"), "max"));
    assertEquals("42000", slotValue(fact(card, "teaching.s08.fact.maxSeconds"), "elapsedMs"));
    assertEquals("6", slotValue(fact(card, "teaching.s08.fact.maxAgentRounds"), "max"));
    assertEquals("15", slotValue(fact(card, "teaching.s08.fact.maxAgentTools"), "max"));
    assertEquals("2", slotValue(fact(card, "teaching.s08.fact.maxIdenticalTools"), "max"));
    assertEquals(
        "MODEL_ROUND_LIMIT", slotValue(fact(card, "teaching.s08.fact.stopCauseRecorded"), "cause"));
    assertTrue(hasFact(card, "teaching.s08.fact.noCostOrCheckpointEvidence"));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s08.limit.noRemaining")));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s08.limit.noReservationOrCheckpoint")));
    assertNull(card.prompt(), "S08 仅重放已记录值，不出没有依据的判分题");

    // 受信前门/复现检查可能在第一次模型派发前就因限额或检查失败终止。此时仍真实记录了运行级限额/stopCause，
    // S08 必须落到运行终点，不能因为 model 列表为空就把整条规则连同事实一起丢掉。
    var terminatedBeforeAnyModel =
        new TeachingSnapshot(
            limitedRun,
            null,
            "MODEL_ROUND_LIMIT",
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var beforeModelProjection = project(terminatedBeforeAnyModel);
    var beforeModelCard = candidate(beforeModelProjection, "S08").guided();
    assertBasisClosed(terminatedBeforeAnyModel, beforeModelCard);
    assertEquals("act_outcome_" + RUN, beforeModelCard.anchorActionId());
    assertEquals(
        "LIMITED", slotValue(fact(beforeModelCard, "teaching.s08.fact.runStatus"), "status"));
    assertEquals("10", slotValue(fact(beforeModelCard, "teaching.s08.fact.maxRounds"), "max"));
    assertEquals(
        "MODEL_ROUND_LIMIT",
        slotValue(fact(beforeModelCard, "teaching.s08.fact.stopCauseRecorded"), "cause"));
    assertTrue(hasFact(beforeModelCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));

    // 只有连续相同工具调用的上限被记录时，仍是真实的运行预算约束；不能因其它限额字段为空而漏掉整张 S08。
    var identicalOnlyRun =
        new RunSnapshot(
            RUN_UUID,
            UUID.fromString("00000000-0000-0000-0000-000000000099"),
            null,
            RunStatus.LIMITED,
            0,
            0,
            null,
            null,
            null,
            null,
            2,
            null,
            0L,
            null,
            null);
    var identicalOnlySnapshot =
        new TeachingSnapshot(
            identicalOnlyRun,
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var identicalOnlyCard = candidate(project(identicalOnlySnapshot), "S08").guided();
    assertBasisClosed(identicalOnlySnapshot, identicalOnlyCard);
    assertEquals("act_outcome_" + RUN, identicalOnlyCard.anchorActionId());
    assertEquals(
        "2", slotValue(fact(identicalOnlyCard, "teaching.s08.fact.maxIdenticalTools"), "max"));
    assertEquals(
        "LIMITED", slotValue(fact(identicalOnlyCard, "teaching.s08.fact.runStatus"), "status"));
    assertNull(identicalOnlyCard.prompt(), "单一记录上限仍只重放事实，不推算剩余或判分");

    // 进行中尚无“运行终点”这个动作；有真实模型调用时仍可把全局限额事实借它展示，但明确不是触发者。
    var activeLimitRun =
        new RunSnapshot(
            RUN_UUID,
            UUID.fromString("00000000-0000-0000-0000-000000000099"),
            null,
            RunStatus.RUNNING,
            0,
            0,
            null,
            null,
            null,
            null,
            2,
            null,
            0L,
            null,
            null);
    var activeLimitSnapshot =
        new TeachingSnapshot(
            activeLimitRun,
            null,
            null,
            1L,
            1L,
            List.of(model("m-s08-active", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var activeLimitCard = candidate(project(activeLimitSnapshot), "S08").guided();
    assertBasisClosed(activeLimitSnapshot, activeLimitCard);
    assertEquals("act_mc_m-s08-active_d0", activeLimitCard.anchorActionId());
    assertEquals(
        "RUNNING", slotValue(fact(activeLimitCard, "teaching.s08.fact.runStatus"), "status"));
    assertEquals(
        "2", slotValue(fact(activeLimitCard, "teaching.s08.fact.maxIdenticalTools"), "max"));

    // 角色/工具种类的专属限额保存在任务定义里；即使 RunSnapshot 的各项运行级上限都为空，
    // 这些已授权的真实配置也应让 S08 出现，并且只展示配置值、不伪造使用量或剩余额度。
    var taskWithBudgets =
        new TaskDefinition(
            RUN_UUID,
            "只读核对预算事实",
            Scenario.NORMAL,
            ModelMode.MOCK,
            "ws-budget",
            "authorized.txt",
            false,
            null,
            false,
            List.of(),
            List.of(),
            TaskEntryKind.GENERAL,
            List.of("authorized.txt"),
            Map.of(
                AgentRole.ANALYST,
                new RoleBudget(3, null),
                AgentRole.REVIEWER,
                new RoleBudget(null, 2)),
            Map.of(ToolKind.WORKSPACE_WRITE, 1, ToolKind.WORKSPACE_READ, 4),
            null,
            "zh-CN",
            false);
    var taskBudgetSnapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            taskWithBudgets,
            null,
            1L,
            1L,
            List.of(model("m-s08-task-budget", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    var taskBudgetCard = candidate(project(taskBudgetSnapshot), "S08").guided();
    assertBasisClosed(taskBudgetSnapshot, taskBudgetCard);
    assertEquals("act_mc_m-s08-task-budget_d0", taskBudgetCard.anchorActionId());
    assertEquals(
        "ANALYST(maxModelCalls=3), REVIEWER(maxToolCalls=2)",
        slotValue(fact(taskBudgetCard, "teaching.s08.fact.roleBudgets"), "budgets"));
    assertEquals(
        "WORKSPACE_READ=4, WORKSPACE_WRITE=1",
        slotValue(fact(taskBudgetCard, "teaching.s08.fact.toolBudgets"), "budgets"));
    assertFalse(hasFact(taskBudgetCard, "teaching.s08.fact.maxRounds"));
    assertFalse(hasFact(taskBudgetCard, "teaching.s08.fact.maxIdenticalTools"));
    assertTrue(hasFact(taskBudgetCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));
    assertNull(taskBudgetCard.prompt(), "仅记录配置预算仍不出没有过程依据的题");

    // 实际费用账本已经存在：S08 必须重放当前累计与逐笔留存行，不再谎称“没有费用记录”。
    var costLimit =
        new TeachingSnapshot.CostLimitFact(
            RUN, 10000L, 1500L, 5000L, 1, 300L, "2026-01-01T00:00:00Z", "2026-01-01T00:00:05Z");
    var settled =
        new TeachingSnapshot.CostReservationFact(
            "reservation-1",
            "price-v1",
            4000L,
            3000L,
            0L,
            "SETTLED",
            "2026-01-01T00:00:01Z",
            "2026-01-01T00:00:02Z");
    var cancelled =
        new TeachingSnapshot.CostReservationFact(
            "reservation-2",
            "price-v1",
            2000L,
            null,
            0L,
            "CANCELLED",
            "2026-01-01T00:00:02Z",
            "2026-01-01T00:00:03Z");
    var unknown =
        new TeachingSnapshot.CostReservationFact(
            "reservation-3",
            "price-v1",
            1500L,
            null,
            0L,
            "UNKNOWN",
            "2026-01-01T00:00:03Z",
            "2026-01-01T00:00:04Z");
    var overBudget =
        new TeachingSnapshot.CostReservationFact(
            "reservation-4",
            "price-v1",
            1000L,
            4000L,
            300L,
            "OVER_BUDGET",
            "2026-01-01T00:00:04Z",
            "2026-01-01T00:00:05Z");
    var costLedgerSnapshot =
        new TeachingSnapshot(
            run(RunStatus.LIMITED),
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(),
            List.of(settled, cancelled, unknown, overBudget),
            costLimit);
    var costLedgerCard = candidate(project(costLedgerSnapshot), "S08").guided();
    assertBasisClosed(costLedgerSnapshot, costLedgerCard);
    assertEquals("act_outcome_" + RUN, costLedgerCard.anchorActionId());
    assertEquals("teaching.s08.title.recordedLimits", costLedgerCard.title().key());
    var cumulative = fact(costLedgerCard, "teaching.s08.fact.costLimitCumulative");
    assertEquals("10000", slotValue(cumulative, "max"));
    assertEquals("1500", slotValue(cumulative, "reserved"));
    assertEquals("5000", slotValue(cumulative, "settled"));
    assertEquals("1", slotValue(cumulative, "unknownCalls"));
    assertEquals("300", slotValue(cumulative, "overage"));
    assertEquals(
        "4",
        slotValue(fact(costLedgerCard, "teaching.s08.fact.costReservationRowsCount"), "count"));
    var reservationRows =
        costLedgerCard.facts().stream()
            .filter(item -> item.key().equals("teaching.s08.fact.costReservationRow"))
            .toList();
    assertEquals(4, reservationRows.size());
    assertEquals("1", slotValue(reservationRows.get(0), "ordinal"));
    assertEquals("SETTLED", slotValue(reservationRows.get(0), "status"));
    assertEquals("4000", slotValue(reservationRows.get(0), "reserved"));
    assertEquals("3000", slotValue(reservationRows.get(0), "settled"));
    assertEquals("0", slotValue(reservationRows.get(0), "overBudget"));
    assertEquals("2", slotValue(reservationRows.get(1), "ordinal"));
    assertEquals("CANCELLED", slotValue(reservationRows.get(1), "status"));
    assertEquals("UNKNOWN", slotValue(reservationRows.get(1), "settled"));
    assertEquals("3", slotValue(reservationRows.get(2), "ordinal"));
    assertEquals("UNKNOWN", slotValue(reservationRows.get(2), "status"));
    assertEquals("UNKNOWN", slotValue(reservationRows.get(2), "settled"));
    assertEquals("4", slotValue(reservationRows.get(3), "ordinal"));
    assertEquals("OVER_BUDGET", slotValue(reservationRows.get(3), "status"));
    assertEquals("4000", slotValue(reservationRows.get(3), "settled"));
    assertEquals("300", slotValue(reservationRows.get(3), "overBudget"));
    assertTrue(hasFact(costLedgerCard, "teaching.s08.fact.costLedgerBoundary"));
    assertFalse(hasFact(costLedgerCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));
    assertTrue(
        costLedgerCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.costLedgerNotRemaining")));
    assertTrue(
        costLedgerCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.checkpointRecoveryMissing")));
    assertFalse(
        costLedgerCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.noReservationOrCheckpoint")));
    assertNull(costLedgerCard.prompt(), "费用行只重放真实账本，不推造剩余预算或判分题");

    // 只有运行费用累计而没有逐笔行时：明确“未读到行”，不编造预留，也不说没有费用记录。
    var costLimitOnlySnapshot =
        new TeachingSnapshot(
            run(RunStatus.LIMITED),
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(),
            List.of(),
            costLimit);
    var costLimitOnlyCard = candidate(project(costLimitOnlySnapshot), "S08").guided();
    assertBasisClosed(costLimitOnlySnapshot, costLimitOnlyCard);
    assertTrue(hasFact(costLimitOnlyCard, "teaching.s08.fact.costReservationRowsAbsent"));
    assertFalse(hasFact(costLimitOnlyCard, "teaching.s08.fact.costReservationRowsCount"));
    assertFalse(hasFact(costLimitOnlyCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));

    // 只保存过检查点、且没有费用账本：可以展示受控元数据，但不能把它包装成费用事实或恢复成功。
    var beforeTool =
        new TeachingSnapshot.CheckpointFact(
            "checkpoint-1", 3, "BEFORE_TOOL", 1, 0, 500L, "AGENTSCOPE", at);
    var beforeReview =
        new TeachingSnapshot.CheckpointFact(
            "checkpoint-2", 4, "BEFORE_REVIEW", 2, 1, 1234L, "AGENTSCOPE", at);
    var checkpointOnlySnapshot =
        new TeachingSnapshot(
            run(RunStatus.LIMITED),
            null,
            null,
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(),
            List.of(),
            null,
            List.of(beforeTool, beforeReview));
    var checkpointOnlyCard = candidate(project(checkpointOnlySnapshot), "S08").guided();
    assertBasisClosed(checkpointOnlySnapshot, checkpointOnlyCard);
    assertEquals("act_outcome_" + RUN, checkpointOnlyCard.anchorActionId());
    assertEquals(
        "2",
        slotValue(fact(checkpointOnlyCard, "teaching.s08.fact.checkpointsSavedCount"), "count"));
    var checkpointRows =
        checkpointOnlyCard.facts().stream()
            .filter(item -> item.key().equals("teaching.s08.fact.checkpointSavedRow"))
            .toList();
    assertEquals(2, checkpointRows.size());
    assertEquals("1", slotValue(checkpointRows.get(0), "ordinal"));
    assertEquals("BEFORE_TOOL", slotValue(checkpointRows.get(0), "stage"));
    assertEquals("AGENTSCOPE", slotValue(checkpointRows.get(0), "engine"));
    assertEquals("3", slotValue(checkpointRows.get(0), "version"));
    assertEquals("1", slotValue(checkpointRows.get(0), "rounds"));
    assertEquals("0", slotValue(checkpointRows.get(0), "tools"));
    assertEquals("500", slotValue(checkpointRows.get(0), "elapsedMs"));
    assertEquals("2", slotValue(checkpointRows.get(1), "ordinal"));
    assertEquals("BEFORE_REVIEW", slotValue(checkpointRows.get(1), "stage"));
    assertEquals("4", slotValue(checkpointRows.get(1), "version"));
    assertEquals("2", slotValue(checkpointRows.get(1), "rounds"));
    assertEquals("1", slotValue(checkpointRows.get(1), "tools"));
    assertEquals("1234", slotValue(checkpointRows.get(1), "elapsedMs"));
    assertTrue(hasFact(checkpointOnlyCard, "teaching.s08.fact.checkpointSavedBoundary"));
    assertTrue(hasFact(checkpointOnlyCard, "teaching.s08.fact.noCostLedgerEvidence"));
    assertFalse(hasFact(checkpointOnlyCard, "teaching.s08.fact.costLedgerBoundary"));
    assertFalse(hasFact(checkpointOnlyCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));
    assertFalse(hasFact(checkpointOnlyCard, "teaching.s08.fact.costReservationRow"));
    assertTrue(
        checkpointOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.noCostLedger")));
    assertTrue(
        checkpointOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.checkpointRecoveryNotProven")));
    assertFalse(
        checkpointOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.checkpointRecoveryMissing")));
    assertFalse(
        checkpointOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.noReservationOrCheckpoint")));
    assertNull(checkpointOnlyCard.prompt(), "保存元数据不证明恢复或剩余预算，不硬出题");

    // 有恢复相关事件但没有任何检查点保存行：事件可以陈列，但不得补造保存行，也不得把 RESUMED 当恢复成功。
    var savedEvent = new TeachingSnapshot.RecoveryEventFact("CHECKPOINT_SAVED", 3L, null, at, null);
    var skippedEvent =
        new TeachingSnapshot.RecoveryEventFact("CHECKPOINT_SKIPPED", 7L, "WRITE_TASK", at, null);
    var resumedEvent = new TeachingSnapshot.RecoveryEventFact("RESUMED", 9L, null, at, null);
    var recoveryStartedEvent =
        new TeachingSnapshot.RecoveryEventFact("RECOVERY_STARTED", 1L, null, at, "node-source");
    var eventOnlySnapshot =
        new TeachingSnapshot(
            run(RunStatus.LIMITED),
            null,
            "USER_REVIEW",
            1L,
            1L,
            List.of(),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(),
            List.of(),
            null,
            List.of(),
            List.of(savedEvent, skippedEvent, resumedEvent, recoveryStartedEvent));
    var eventOnlyCard = candidate(project(eventOnlySnapshot), "S08").guided();
    assertBasisClosed(eventOnlySnapshot, eventOnlyCard);
    assertEquals("act_outcome_" + RUN, eventOnlyCard.anchorActionId());
    var eventCounts = fact(eventOnlyCard, "teaching.s08.fact.recoveryEventCounts");
    assertEquals("1", slotValue(eventCounts, "savedEvents"));
    assertEquals("1", slotValue(eventCounts, "skippedEvents"));
    assertEquals("1", slotValue(eventCounts, "resumedEvents"));
    assertEquals("1", slotValue(eventCounts, "recoveryStartedEvents"));
    assertEquals("0", slotValue(eventCounts, "savedCheckpointRows"));
    var recoveryEventRows =
        eventOnlyCard.facts().stream()
            .filter(item -> item.key().equals("teaching.s08.fact.recoveryEventRow"))
            .toList();
    assertEquals(4, recoveryEventRows.size());
    assertEquals("CHECKPOINT_SAVED", slotValue(recoveryEventRows.get(0), "eventType"));
    assertEquals("3", slotValue(recoveryEventRows.get(0), "runSeq"));
    assertEquals("NOT_RECORDED", slotValue(recoveryEventRows.get(0), "reasonCode"));
    assertEquals("CHECKPOINT_SKIPPED", slotValue(recoveryEventRows.get(1), "eventType"));
    assertEquals("7", slotValue(recoveryEventRows.get(1), "runSeq"));
    assertEquals("WRITE_TASK", slotValue(recoveryEventRows.get(1), "reasonCode"));
    assertEquals("RESUMED", slotValue(recoveryEventRows.get(2), "eventType"));
    assertEquals("9", slotValue(recoveryEventRows.get(2), "runSeq"));
    assertEquals("RECOVERY_STARTED", slotValue(recoveryEventRows.get(3), "eventType"));
    assertEquals("1", slotValue(recoveryEventRows.get(3), "runSeq"));
    assertTrue(hasFact(eventOnlyCard, "teaching.s08.fact.recoveryEventsBoundary"));
    assertTrue(hasFact(eventOnlyCard, "teaching.s08.fact.noCostLedgerEvidence"));
    assertFalse(hasFact(eventOnlyCard, "teaching.s08.fact.checkpointSavedBoundary"));
    assertFalse(hasFact(eventOnlyCard, "teaching.s08.fact.noCostOrCheckpointEvidence"));
    assertTrue(
        eventOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.recoveryEventNotProof")));
    assertFalse(
        eventOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.checkpointRecoveryMissing")));
    assertFalse(
        eventOnlyCard.limits().stream()
            .anyMatch(item -> item.key().equals("teaching.s08.limit.checkpointRecoveryNotProven")));
    assertNull(eventOnlyCard.prompt(), "事件名称不是恢复成功或预算正确性的判分依据");

    var noLimits =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-s08", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    assertTrue(
        project(noLimits).byCardId().values().stream()
            .noneMatch(view -> "S08".equals(view.ruleKey())),
        "没有限制与停止原因的空记录不能生成 S08");
  }

  @Test
  void s09ShowsOnlyRecordedSubagentLedgerAndNeverClaimsParentAdoptionOrInheritedGrants() {
    String at = "2026-01-01T00:00:03Z";
    var entry =
        new dev.workbench.store.SubagentLedgerStore.Entry(
            "sub-01",
            "run-s09",
            "node-parent",
            "call-sub-01",
            "只读探索测试入口",
            1,
            3,
            1200,
            800,
            250,
            12345L,
            "SUCCEEDED",
            at);
    var parentNode =
        new PlanNodeFact(
            "node-parent",
            3,
            "delegate",
            "派出只读侦察",
            "RESEARCH",
            "ANALYST",
            "COMPLETED",
            "agent-parent",
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var unrelatedFirstModelNode =
        new PlanNodeFact(
            "node-other",
            1,
            "read",
            "先读取授权材料",
            "RESEARCH",
            "ANALYST",
            "COMPLETED",
            "agent-other",
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var snapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-s09", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(parentNode, unrelatedFirstModelNode),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(entry));
    var c = candidate(project(snapshot), "S09");
    var card = c.guided();
    assertBasisClosed(snapshot, card);
    assertEquals("act_node_node-parent", card.anchorActionId(), "S09 必须回到账本记录的父节点，而不是任意第一条模型调用");
    assertEquals("OBSERVED", card.relation());
    assertEquals("call-sub-01", slotValue(fact(card, "teaching.s09.fact.subagentCall"), "call"));
    assertEquals("只读探索测试入口", slotValue(fact(card, "teaching.s09.fact.purpose"), "purpose"));
    assertEquals("SUCCEEDED", slotValue(fact(card, "teaching.s09.fact.status"), "status"));
    assertEquals("1", slotValue(fact(card, "teaching.s09.fact.depth"), "depth"));
    assertEquals("3", slotValue(fact(card, "teaching.s09.fact.toolCalls"), "count"));
    assertEquals("1200", slotValue(fact(card, "teaching.s09.fact.parentSavedEstimate"), "tokens"));
    assertEquals("800", slotValue(fact(card, "teaching.s09.fact.subagentTokens"), "input"));
    assertEquals("250", slotValue(fact(card, "teaching.s09.fact.subagentTokens"), "output"));
    assertEquals("12345", slotValue(fact(card, "teaching.s09.fact.subagentCost"), "micros"));
    assertTrue(hasFact(card, "teaching.s09.fact.reliabilityBoundary"));
    assertTrue(
        card.limits().stream().anyMatch(l -> l.key().equals("teaching.s09.limit.noInputOrReturn")));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s09.limit.noGrantInheritance")));
    assertTrue(
        card.limits().stream()
            .anyMatch(l -> l.key().equals("teaching.s09.limit.successNotAdoption")));
    assertEquals("LOCATE", card.prompt().intent());
    var right = guidedChoiceByLabel(card, "teaching.s09.choice.ledgerOnly");
    var wrong = guidedChoiceByLabel(card, "teaching.s09.choice.successMeansAdopted");
    assertEquals("CORRECT", TeachingGenerator.evaluate(c, "ANSWER", right.id(), null).verdict());
    var miss = TeachingGenerator.evaluate(c, "ANSWER", wrong.id(), null);
    assertEquals("INCORRECT", miss.verdict());
    assertEquals("teaching.s09.feedback.ledgerOnlyWrong", miss.explanation().getFirst().key());

    // 旧账本只有父实例标识且能唯一映射到一个节点时可定位；无法唯一对应（未知或重复实例）时保留在运行终点。
    var legacyEntry =
        new dev.workbench.store.SubagentLedgerStore.Entry(
            "sub-02",
            "run-s09",
            "agent-parent",
            "call-sub-02",
            "旧格式仅记父实例",
            1,
            0,
            null,
            null,
            null,
            null,
            "TIMED_OUT",
            at);
    var legacySnapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-s09", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(parentNode, unrelatedFirstModelNode),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(legacyEntry));
    var legacyCard = candidate(project(legacySnapshot), "S09").guided();
    assertBasisClosed(legacySnapshot, legacyCard);
    assertEquals("act_node_node-parent", legacyCard.anchorActionId());

    var duplicateParentA =
        new PlanNodeFact(
            "node-first-replay",
            1,
            "read-a",
            "首轮读取",
            "RESEARCH",
            "ANALYST",
            "REUSED",
            "agent-shared",
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var duplicateParentB =
        new PlanNodeFact(
            "node-second-replay",
            2,
            "read-b",
            "复用读取",
            "RESEARCH",
            "ANALYST",
            "COMPLETED",
            "agent-shared",
            "pv-1",
            true,
            false,
            List.of(),
            at,
            at);
    var ambiguousEntry =
        new dev.workbench.store.SubagentLedgerStore.Entry(
            "sub-03",
            "run-s09",
            "agent-shared",
            "call-sub-03",
            "父实例不唯一",
            1,
            0,
            null,
            null,
            null,
            null,
            "CANCELLED",
            at);
    var ambiguousSnapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(
                model("m-s09", "model-A", at),
                new ModelData(
                    "m-parent-shared",
                    RUN,
                    "COMPLETED",
                    at,
                    at,
                    "agent-shared",
                    "model-A",
                    10,
                    5,
                    2L,
                    null)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(duplicateParentA, duplicateParentB),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(ambiguousEntry));
    var ambiguousCard = candidate(project(ambiguousSnapshot), "S09").guided();
    assertBasisClosed(ambiguousSnapshot, ambiguousCard);
    assertEquals(
        "act_mc_m-parent-shared_d0",
        ambiguousCard.anchorActionId(),
        "节点不唯一时应回到确实属于该父实例的真实模型调用，而非全局第一条或任取节点");

    var unknownRunningEntry =
        new dev.workbench.store.SubagentLedgerStore.Entry(
            "sub-04",
            "run-s09",
            "agent-not-in-snapshot",
            "call-sub-04",
            "来源未解析的进行中账本",
            1,
            0,
            null,
            null,
            null,
            null,
            "SUCCEEDED",
            at);
    var unknownRunningSnapshot =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-s09", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(parentNode, unrelatedFirstModelNode),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of(),
            List.of(unknownRunningEntry));
    assertTrue(
        project(unknownRunningSnapshot).byCardId().values().stream()
            .noneMatch(view -> "S09".equals(view.ruleKey())),
        "进行中且无法解析父实例时不得借用无关模型动作，宁可不生成错误关联");

    var noLedger =
        new TeachingSnapshot(
            run(RunStatus.RUNNING),
            null,
            null,
            1L,
            1L,
            List.of(model("m-s09", "model-A", at)),
            List.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            List.of());
    assertTrue(
        project(noLedger).byCardId().values().stream()
            .noneMatch(view -> "S09".equals(view.ruleKey())),
        "无账本行不能生成 S09");
  }
}
