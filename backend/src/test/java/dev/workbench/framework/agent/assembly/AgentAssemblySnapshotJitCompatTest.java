package dev.workbench.framework.agent.assembly;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.AgentRole;
import dev.workbench.domain.ModelMode;
import dev.workbench.domain.ToolKind;
import dev.workbench.framework.agent.definition.AgentDefinitionRef;
import dev.workbench.framework.model.AgentModelRegistry.ModelReference;
import dev.workbench.framework.skill.SkillCatalogIndex;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * JIT 字段必须能随装配快照一起落库与回读，同时 100% 兼容 M4 之前的历史 JSON。
 *
 * <p>两种「没有」严格区分：历史快照缺失字段 → 索引卡空列表 + 度量为 null（未记录）；
 * 采集过但确实为 0 → 数值 0。
 */
class AgentAssemblySnapshotJitCompatTest {
  private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();

  private static AgentAssemblySnapshot.Components base() {
    return new AgentAssemblySnapshot.Components(
        new AgentDefinitionRef("analyst", 1),
        "a".repeat(64),
        new ModelReference(ModelMode.MOCK, "mock", 1),
        null,
        1,
        List.of(),
        Map.of(ToolKind.SKILL_MANUAL_READ, 1),
        new AgentAssemblySnapshot.Authorization(1, AgentRole.ANALYST, 4, null, 0, null, false),
        new AgentAssemblySnapshot.Input("b".repeat(64), List.of()),
        List.of(),
        List.of(),
        List.of());
  }

  @Test
  void jitEvidenceRoundTripsThroughThePersistedJson() throws Exception {
    var card =
        new SkillCatalogIndex.Card("ANALYZE_EVIDENCE", "问题分析", "先拆分三类信息。", "BUILTIN");
    var components =
        new AgentAssemblySnapshot.Components(
            base().definition(),
            base().definitionSha256(),
            base().model(),
            null,
            1,
            List.of(),
            Map.of(ToolKind.SKILL_MANUAL_READ, 1),
            base().authorization(),
            base().input(),
            List.of(),
            List.of(),
            List.of(),
            List.of(card),
            37,
            120L);

    var restored =
        json.readValue(json.writeValueAsString(components), AgentAssemblySnapshot.Components.class);

    assertEquals(List.of(card), restored.skillIndexCards());
    assertEquals(37, restored.assemblyDurationMs());
    assertEquals(120L, restored.estimatedFirstTurnSavedTokens());
    assertEquals(components.tools(), restored.tools());
  }

  @Test
  void legacyJsonWithoutJitFieldsReadsAsNotRecorded() throws Exception {
    var legacy =
        json.readTree(json.writeValueAsString(base()))
            .deepCopy();
    ((com.fasterxml.jackson.databind.node.ObjectNode) legacy)
        .remove(List.of("skillIndexCards", "assemblyDurationMs", "estimatedFirstTurnSavedTokens"));

    var restored =
        json.readValue(legacy.toString(), AgentAssemblySnapshot.Components.class);

    assertEquals(List.of(), restored.skillIndexCards());
    assertNull(restored.assemblyDurationMs(), "历史快照必须是未记录，而不是 0");
    assertNull(restored.estimatedFirstTurnSavedTokens(), "历史快照必须是未记录，而不是 0");
  }

  @Test
  void zeroIsKeptDistinctFromNotRecorded() {
    var components =
        new AgentAssemblySnapshot.Components(
            base().definition(),
            base().definitionSha256(),
            base().model(),
            null,
            1,
            List.of(),
            Map.of(),
            base().authorization(),
            base().input(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            0,
            0L);

    assertEquals(0, components.assemblyDurationMs());
    assertEquals(0L, components.estimatedFirstTurnSavedTokens());
    assertEquals(List.of(), components.skillIndexCards());
  }

  @Test
  void negativeMeasurementsAreRejected() {
    assertThrows(
        IllegalArgumentException.class,
        () ->
            new AgentAssemblySnapshot.Components(
                base().definition(),
                base().definitionSha256(),
                base().model(),
                null,
                1,
                List.of(),
                Map.of(),
                base().authorization(),
                base().input(),
                List.of(),
                List.of(),
                List.of(),
                List.of(),
                -1,
                null));
  }

  /** 老调用方只传 MCP 决策时，JIT 字段必须是未记录空值。 */
  @Test
  void legacyConstructorLeavesJitEvidenceUnrecorded() {
    assertEquals(List.of(), base().skillIndexCards());
    assertNull(base().assemblyDurationMs());
    assertNull(base().estimatedFirstTurnSavedTokens());
  }

  @Test
  void assemblyDecisionRoundTripsAndLegacyJsonReadsAsNotRecorded() throws Exception {
    var decision =
        new AgentAssemblySnapshot.AssemblyDecisionView(
            List.of("WORKSPACE_READ", "WORKSPACE_WRITE"),
            List.of("WORKSPACE_READ"),
            List.of("WORKSPACE_READ"),
            Map.of("WORKSPACE_READ", "authorized", "WORKSPACE_WRITE", "writeGrantRemoved"),
            "assembled");
    var components =
        new AgentAssemblySnapshot.Components(
            base().definition(),
            base().definitionSha256(),
            base().model(),
            null,
            1,
            List.of(),
            Map.of(ToolKind.WORKSPACE_READ, 1),
            base().authorization(),
            base().input(),
            List.of(),
            List.of(),
            List.of(),
            List.of(),
            null,
            null,
            decision);
    var restored =
        json.readValue(
            json.writeValueAsString(components), AgentAssemblySnapshot.Components.class);
    assertEquals(decision, restored.assemblyDecision());
    assertEquals("writeGrantRemoved", restored.assemblyDecision().decisionByTool().get("WORKSPACE_WRITE"));

    var legacy = json.readTree(json.writeValueAsString(base())).deepCopy();
    ((com.fasterxml.jackson.databind.node.ObjectNode) legacy).remove("assemblyDecision");
    var legacyRestored =
        json.readValue(legacy.toString(), AgentAssemblySnapshot.Components.class);
    assertNull(legacyRestored.assemblyDecision(), "历史装配快照必须读成未记录，而不是空决策");
  }
}
