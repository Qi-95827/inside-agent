package dev.workbench.delivery.reader;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.domain.*;
import dev.workbench.persistence.repository.view.ModelData;
import dev.workbench.persistence.repository.view.ToolData;
import dev.workbench.store.ReaderProjectionStore.*;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * A2 确定性因果动作投影（03 §3）与九大机制映射（05 §1）及偏离轨迹测试：
 * 验证额外搜索、未重读直接结束、阻塞写、activities-v1 零提示题库与仅 shipping-v1 单题触发。
 */
class ReaderProjectionA2Test {

  @Test
  void shippingLessonProjectsNodeHandoffToolRequestToolExecutionAndSingleOpportunityPerAction() {
    UUID runId = UUID.randomUUID();
    UUID taskId = UUID.randomUUID();
    UUID node1Id = UUID.randomUUID();
    UUID node2Id = UUID.randomUUID();
    var run =
        new RunSnapshot(
            runId,
            taskId,
            null,
            RunStatus.COMPLETED,
            2,
            2,
            6,
            8,
            4,
            null,
            null,
            180,
            500,
            null,
            null);
    var task =
        new TaskDefinition(
            taskId,
            "让空购物车免运费",
            Scenario.NORMAL,
            ModelMode.USER,
            "ws-1",
            "shipping.js",
            true,
            null,
            false,
            List.of(),
            List.of(),
            TaskEntryKind.CODE,
            List.of("shipping.js"),
            Map.of(),
            Map.of(),
            "conn-1",
            "zh-CN",
            false);

    var planNodes =
        List.of(
            new PlanNodeFact(
                node1Id.toString(),
                1,
                "analyze",
                "分析授权文件",
                "analysis",
                "ANALYST",
                "COMPLETED",
                "agent-1",
                "pv-1",
                true,
                false,
                List.of(),
                "2026-12-13T00:00:01Z",
                "2026-12-13T00:00:05Z"),
            new PlanNodeFact(
                node2Id.toString(),
                2,
                "edit",
                "按授权修改",
                "implementation",
                "IMPLEMENTER",
                "COMPLETED",
                "agent-2",
                "pv-1",
                true,
                true,
                List.of(node1Id.toString()),
                "2026-12-13T00:00:06Z",
                "2026-12-13T00:00:10Z"));

    var handoffs =
        List.of(
            new HandoffFact(
                "2026-12-13T00:00:06Z",
                "att-1",
                node1Id.toString(),
                "agent-1",
                node1Id.toString(),
                "att-2",
                node2Id.toString(),
                "agent-2",
                null,
                "分析结论"));

    var assemblies =
        List.of(
            new AssemblyFact("agent-1", "2026-12-13T00:00:01Z", "def-a", 1, List.of("读取授权文件", "搜索授权文件"), List.of(), "ANALYST"),
            new AssemblyFact("agent-2", "2026-12-13T00:00:06Z", "def-e", 1, List.of("读取授权文件", "写入授权文件"), List.of(), "IMPLEMENTER"));

    var models =
        List.of(
            new ModelData("m1", runId.toString(), "COMPLETED", "2026-12-13T00:00:02Z", "2026-12-13T00:00:03Z", "agent-2", "deepseek-chat", 100, 20, 1000L, null),
            new ModelData("m2", runId.toString(), "COMPLETED", "2026-12-13T00:00:07Z", "2026-12-13T00:00:08Z", "agent-2", "deepseek-chat", 120, 15, 800L, null));

    var tools =
        List.of(
            new ToolData("t-read", runId.toString(), "COMPLETED", "2026-12-13T00:00:03Z", "2026-12-13T00:00:04Z", "agent-2", "读取授权文件", "ok", null, 30L, 1, "sha-v1", "m1", "call_1", "req:m1:0:0"),
            new ToolData("t-write", runId.toString(), "REJECTED", "2026-12-13T00:00:08Z", "2026-12-13T00:00:09Z", "agent-2", "写入授权文件", null, "版本冲突", 15L, 1, "sha-v1", "m2", "call_2", "req:m2:0:0"));

    var records =
        List.of(
            new RecordView("r1_out", 1, runId.toString(), "pv-1", node2Id.toString(), "att-2", "agent-2", "main", "MODEL_CALL", "m1", 0, "OUTPUT", "COMPLETE", "JSON", "RECONSTRUCTED", "v1", 50L, 50L, null, "2026-12-13T00:00:02Z"),
            new RecordView("r2_in", 1, runId.toString(), "pv-1", node2Id.toString(), "att-2", "agent-2", "main", "MODEL_CALL", "m2", 0, "INPUT", "COMPLETE", "JSON", "RECONSTRUCTED", "v1", 80L, 80L, null, "2026-12-13T00:00:07Z"));

    var blocks =
        List.of(
            new BlockView("r1_out", 1, "b_req1", 0, 0, "ASSISTANT", "TOOL_USE", "req:m1:0:0", "call_1", null, "d1", 0L, 20L, "COMPLETE"),
            new BlockView("r2_in", 1, "b_res1", 1, 0, "TOOL", "TOOL_RESULT", "req:m1:0:0", "call_1", "t-read", "d2", 0L, 30L, "COMPLETE"));

    var facts =
        new RunReaderFacts(
            run,
            task,
            10L,
            2L,
            List.of(),
            models,
            tools,
            Map.of(),
            Map.of(),
            records,
            blocks,
            List.of(),
            "shipping-v1",
            "launch-1",
            planNodes,
            handoffs,
            assemblies);

    var codec =
        new ReaderCursorCodec(
            new com.fasterxml.jackson.databind.ObjectMapper(), "test-secret".getBytes());
    var page = ReaderProjector.projectActionsPage(facts, "owner", codec, null, null, null, 50);
    var kinds = page.items().stream().map(ReaderDtos.ActionSummaryDto::kind).toList();
    assertTrue(kinds.containsAll(List.of("NODE", "HANDOFF", "MODEL_CALL", "TOOL_REQUEST", "TOOL_EXECUTION", "OUTCOME")));

    // 验证被拒绝写动作优先级最高题为 lesson.q.whyBlocked（每动作最多 1 题）
    String blockedActionId =
        page.items().stream()
            .filter(a -> "TOOL_EXECUTION".equals(a.kind()) && "REJECTED".equals(a.state()))
            .findFirst()
            .orElseThrow()
            .actionId();
    var blockedDetail = ReaderProjector.projectActionDetail(facts, blockedActionId);
    assertEquals(1, blockedDetail.opportunities().size());
    assertEquals("lesson.q.whyBlocked", blockedDetail.opportunities().getFirst().questionKey());

    // 九大机制索引核验：memory 已关闭标 DISABLED；extension 未触发标 NOT_TRIGGERED；前五机制标 OBSERVED
    var mech = ReaderProjector.projectMechanisms(facts, "zh-CN");
    assertEquals(9, mech.items().size());
    var byTopic = new java.util.HashMap<String, MechanismCatalog.RunMechanismItem>();
    mech.items().forEach(i -> byTopic.put(i.definition().topicKey(), i));
    assertEquals("OBSERVED", byTopic.get("plan").availability());
    assertEquals("OBSERVED", byTopic.get("assembly").availability());
    assertEquals("OBSERVED", byTopic.get("handoff").availability());
    assertEquals("OBSERVED", byTopic.get("loop").availability());
    assertEquals("OBSERVED", byTopic.get("gateway").availability());
    assertEquals("DISABLED", byTopic.get("memory").availability());
    assertEquals("NOT_TRIGGERED", byTopic.get("extension").availability());
  }

  @Test
  void activitiesTransferExerciseEmitsZeroQuestionOpportunitiesAndSupportsNoReadEndings() {
    UUID runId = UUID.randomUUID();
    UUID taskId = UUID.randomUUID();
    var run =
        new RunSnapshot(
            runId,
            taskId,
            null,
            RunStatus.COMPLETED,
            1,
            0,
            4,
            4,
            2,
            null,
            null,
            120,
            200,
            null,
            null);
    var task =
        new TaskDefinition(
            taskId,
            "读取 activities.json",
            Scenario.NORMAL,
            ModelMode.USER,
            "ws-2",
            "activities.json",
            false,
            null,
            false,
            List.of(),
            List.of(),
            TaskEntryKind.TEST,
            List.of("activities.json"),
            Map.of(),
            Map.of(),
            "conn-1",
            "zh-CN",
            false);
    var models =
        List.of(
            new ModelData("m-only", runId.toString(), "COMPLETED", "2026-12-13T00:00:02Z", "2026-12-13T00:00:03Z", "agent-1", "qwen2.5:7b", 50, 12, 200L, null));

    var facts =
        new RunReaderFacts(
            run,
            task,
            3L,
            0L,
            List.of(),
            models,
            List.of(),
            Map.of(),
            Map.of(),
            List.of(),
            List.of(),
            List.of(),
            "activities-v1",
            "launch-2",
            List.of(),
            List.of(),
            List.of());

    var codec =
        new ReaderCursorCodec(
            new com.fasterxml.jackson.databind.ObjectMapper(), "test-secret".getBytes());
    var page = ReaderProjector.projectActionsPage(facts, "owner", codec, null, null, null, 50);
    for (var action : page.items()) {
      var detail = ReaderProjector.projectActionDetail(facts, action.actionId());
      assertTrue(
          detail.opportunities().isEmpty(),
          "activities-v1 迁移练习严禁预置问题、答案或推荐高亮");
    }
    var outcome =
        page.items().stream().filter(a -> "OUTCOME".equals(a.kind())).findFirst().orElseThrow();
    assertEquals(0, outcome.args().get("completedReadCount"));
    assertEquals("UNKNOWN", outcome.args().get("verificationState"));
    assertFalse(outcome.args().containsKey("verificationExecuted"));
  }
}
