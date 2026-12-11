package dev.workbench.orchestration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import dev.workbench.domain.ModelMode;
import dev.workbench.domain.Scenario;
import dev.workbench.domain.TaskDefinition;
import dev.workbench.domain.TaskEntryKind;
import dev.workbench.store.RunIterationRecordService;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** 迭代/恢复等复制路径必须沿用源任务的运行期 RAG 授权，不能在新定义上静默归零。 */
class RuntimeRagPropagationTest {
  @Test
  void iterationModelOverrideKeepsSourceRuntimeRagFlag() {
    var task =
        new TaskDefinition(
            UUID.randomUUID(),
            "M3 RAG 继承",
            Scenario.NORMAL,
            ModelMode.MOCK,
            null,
            null,
            false,
            null,
            false,
            List.of(),
            List.of(),
            TaskEntryKind.GENERAL,
            List.of(),
            Map.of(),
            Map.of(),
            null,
            "zh-CN",
            true);
    var iterations = mock(RunIterationRecordService.class);
    when(iterations.note("run-1"))
        .thenReturn(
            Optional.of(
                new RunIterationRecordService.Note(
                    "run-1", 2, "调改", "上一轮", null, "user", "conn-1", "now")));

    TaskDefinition effective = WorkflowScheduler.effectiveTask("run-1", task, iterations);

    assertEquals(ModelMode.USER, effective.modelMode());
    assertTrue(effective.runtimeRagEnabled(), "迭代复制不得把源任务的运行期 RAG 授权清零");
  }

  @Test
  void planCandidateLocaleCopyKeepsRuntimeRagFlag() {
    var input =
        new dev.workbench.planning.PlanCandidateInput(
            "M3 规划",
            dev.workbench.domain.TaskEntryKind.CODE,
            "ws-1",
            true,
            List.of("src/a.ts"),
            List.of(),
            List.of("可运行"),
            "交付",
            "BUILTIN",
            null,
            null,
            List.of(),
            false,
            null,
            "zh-CN",
            List.of(),
            List.of(),
            null,
            true);
    assertTrue(input.withLocale("en-US").runtimeRagEnabled());
  }
}
