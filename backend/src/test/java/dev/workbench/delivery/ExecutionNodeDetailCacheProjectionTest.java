package dev.workbench.delivery;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.InvocationStatus;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.framework.workflow.plan.PlanNode;
import dev.workbench.framework.workflow.plan.WorkflowAttempt;
import dev.workbench.ownership.OwnershipService;
import dev.workbench.persistence.repository.EventRepository;
import dev.workbench.planning.PlanService;
import dev.workbench.store.AgentAssemblyRecordService;
import dev.workbench.store.GlassboxTraceStore;
import dev.workbench.store.RunStateStore;
import dev.workbench.task.WorkflowExecutionService;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * P3 契约：{@code model_invocations} 的 7 个 M4 缓存/前缀列必须原样穿过节点详情投影。
 *
 * <p>前端 {@code CacheBillingPanel} 以 {@code CACHE_BILLING_SOURCE} 是否以 {@code VENDOR_API_} 开头判定
 * 「账单 A 已实报」。因此投影一旦丢列或把历史行补成 0，前端就会把未上报渲染成真实账单；
 * 这里同时锁定「历史行保持 null」与「厂商列不吸收本地前缀诊断」两条诚实口径。
 */
class ExecutionNodeDetailCacheProjectionTest {
  private static final String RUN_ID = UUID.randomUUID().toString();
  private static final UUID NODE_ID = UUID.randomUUID();
  private static final UUID AGENT_ID = UUID.randomUUID();

  private final RunStateStore runs = mock(RunStateStore.class);
  private final AgentAssemblyRecordService agents = mock(AgentAssemblyRecordService.class);
  private final PlanService plans = mock(PlanService.class);
  private final WorkflowExecutionService workflows = mock(WorkflowExecutionService.class);
  private final EventRepository events = mock(EventRepository.class);
  private final ExecutionGraphProjector graph = mock(ExecutionGraphProjector.class);
  private final OwnershipService ownership = mock(OwnershipService.class);
  private final GlassboxTraceStore traces = mock(GlassboxTraceStore.class);
  private final AgentDefinitionCatalog definitions = mock(AgentDefinitionCatalog.class);

  private ExecutionNodeDetailProjector projector() {
    return new ExecutionNodeDetailProjector(
        runs, agents, plans, workflows, events, graph, ownership, traces, definitions);
  }

  private void stubNodeWithOneAttempt(List<Map<String, Object>> modelRows) {
    var node = mock(PlanNode.class);
    when(node.id()).thenReturn(NODE_ID);
    when(node.label()).thenReturn("验证节点");
    when(node.systemCheck()).thenReturn(false);
    when(plans.find(RUN_ID)).thenReturn(List.of(node));
    var attempt =
        new WorkflowAttempt(
            UUID.randomUUID(), NODE_ID, 1, AGENT_ID, InvocationStatus.COMPLETED, null, null, null);
    when(workflows.workflowAttempts(RUN_ID)).thenReturn(List.of(attempt));
    when(agents.models(RUN_ID)).thenReturn(modelRows);
    when(traces.modelPayloadsByIds(anyString(), any())).thenReturn(Map.of());
  }

  private static Map<String, Object> modelRow(boolean withCacheColumns) {
    var row = new LinkedHashMap<String, Object>();
    row.put("ID", "mc-1");
    row.put("RUN_ID", RUN_ID);
    row.put("STATUS", "COMPLETED");
    row.put("CREATED_AT", "2026-12-11T13:00:00Z");
    row.put("UPDATED_AT", "2026-12-11T13:00:01Z");
    row.put("AGENT_ID", AGENT_ID.toString());
    row.put("MODEL_NAME", "deepseek-chat");
    row.put("INPUT_TOKENS", 100);
    row.put("OUTPUT_TOKENS", 20);
    row.put("DURATION_MS", 850L);
    row.put("ERROR_MESSAGE", null);
    if (withCacheColumns) {
      // 值类型刻意混用 Long/Double，模拟 JPQL 聚合列的实际装箱差异。
      row.put("VENDOR_CACHE_HIT_TOKENS", 10L);
      row.put("VENDOR_CACHE_MISS_TOKENS", 90);
      row.put("VENDOR_CACHE_WRITE_TOKENS", 0);
      row.put("CACHE_BILLING_SOURCE", "VENDOR_API_DEEPSEEK");
      row.put("PREFIX_SHA256", "a".repeat(64));
      row.put("LOCAL_PREFIX_HIT_RATIO", 0.75d);
      row.put("PREFIX_BREAK_BLOCK_INDEX", 3);
    }
    return row;
  }

  @Test
  void projectsAllSevenCacheAndPrefixColumnsToTheAttemptModelView() {
    stubNodeWithOneAttempt(List.of(modelRow(true)));

    var detail = projector().detail(RUN_ID, NODE_ID.toString());
    var model = detail.attempts().getFirst().models().getFirst();

    assertEquals(10, model.vendorCacheHitTokens(), "厂商命中必须原样投影");
    assertEquals(90, model.vendorCacheMissTokens());
    assertEquals(0, model.vendorCacheWriteTokens(), "显式上报的 0 与未上报的 null 必须区分");
    assertEquals("VENDOR_API_DEEPSEEK", model.cacheBillingSource());
    assertEquals("a".repeat(64), model.prefixSha256());
    assertEquals(0.75d, model.localPrefixHitRatio(), "本地命中率属于账单 B，不能被丢弃");
    assertEquals(3, model.prefixBreakBlockIndex());
  }

  @Test
  void legacyRowsKeepEveryCacheColumnNullSoBillAStaysHonestlyUnreported() {
    stubNodeWithOneAttempt(List.of(modelRow(false)));

    var detail = projector().detail(RUN_ID, NODE_ID.toString());
    var model = detail.attempts().getFirst().models().getFirst();

    assertNull(model.vendorCacheHitTokens(), "历史行不能补 0");
    assertNull(model.vendorCacheMissTokens());
    assertNull(model.vendorCacheWriteTokens());
    assertNull(model.cacheBillingSource(), "无来源即未上报，前端不得据此填账单 A");
    assertNull(model.prefixSha256());
    assertNull(model.localPrefixHitRatio());
    assertNull(model.prefixBreakBlockIndex());
  }

  /**
   * 接口契约而非内部字段名：前端按 camelCase 读取 {@code attempts[].models[]}。
   *
   * <p>序列化必须保留 7 个键（历史行为 null 或省略都可），否则面板只能看到 undefined 并静默退化为
   * 「未记录」——两种诚实态无法区分。
   */
  @Test
  void jsonFieldNamesMatchWhatTheCacheBillingPanelReads() throws Exception {
    stubNodeWithOneAttempt(List.of(modelRow(true)));

    var detail = projector().detail(RUN_ID, NODE_ID.toString());
    var root = new ObjectMapper().writeValueAsString(detail);
    var model = new ObjectMapper().readTree(root).path("attempts").get(0).path("models").get(0);

    assertEquals(10, model.path("vendorCacheHitTokens").asInt());
    assertEquals(90, model.path("vendorCacheMissTokens").asInt());
    assertEquals(0, model.path("vendorCacheWriteTokens").asInt());
    assertEquals("VENDOR_API_DEEPSEEK", model.path("cacheBillingSource").asText());
    assertEquals("a".repeat(64), model.path("prefixSha256").asText());
    assertEquals(0.75d, model.path("localPrefixHitRatio").asDouble());
    assertEquals(3, model.path("prefixBreakBlockIndex").asInt());
    // 密钥式脱敏字段不得把 token 明细挤进 payload；7 列在模型节点上平铺。
    assertTrue(model.has("payload"));
  }
}
