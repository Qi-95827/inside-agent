package dev.workbench.studio;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.domain.ExecutionScope;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.framework.agent.definition.AgentDefinitionCatalog;
import dev.workbench.planning.BlueprintRunLauncher;
import dev.workbench.studio.BlueprintModels.Draft;
import dev.workbench.studio.BlueprintModels.LaunchRequest;
import dev.workbench.studio.BlueprintModels.Node;
import dev.workbench.workspace.WorkspaceAuthorizationService;
import dev.workbench.workspace.WorkspaceService;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.web.server.ResponseStatusException;

/**
 * 启动幂等与「同键异参」冲突。
 *
 * <p>只验证编排契约本身：同键同参返回原运行、同键异参 409、首次启动恰好调用一次公共启动端口并写入一条幂等记录。
 */
class BlueprintLaunchServiceTest {
  private final ObjectMapper json = new ObjectMapper();
  private BlueprintService blueprints;
  private StudioStore store;
  private WorkspaceService workspaces;
  private WorkspaceAuthorizationService authorizations;
  private AgentDefinitionCatalog definitions;
  private BlueprintRunLauncher launcher;
  private dev.workbench.modelconnection.ModelConnectionService connections;
  private dev.workbench.privateagent.PrivateAgentCatalog privateAgents;
  private dev.workbench.task.CostService costs;
  private dev.workbench.planning.PlanService plans;
  private dev.workbench.store.GlassboxTraceStore traces;
  private BlueprintLaunchService service;
  private StudioStore.LaunchRow captured;

  @BeforeEach
  void setUp() {
    blueprints = mock(BlueprintService.class);
    store = mock(StudioStore.class);
    workspaces = mock(WorkspaceService.class);
    authorizations = mock(WorkspaceAuthorizationService.class);
    definitions = mock(AgentDefinitionCatalog.class);
    launcher = mock(BlueprintRunLauncher.class);
    connections = mock(dev.workbench.modelconnection.ModelConnectionService.class);
    privateAgents = mock(dev.workbench.privateagent.PrivateAgentCatalog.class);
    costs = mock(dev.workbench.task.CostService.class);
    plans = mock(dev.workbench.planning.PlanService.class);
    traces = mock(dev.workbench.store.GlassboxTraceStore.class);
    var scopes = mock(ExecutionScopeResolver.class);
    when(scopes.current()).thenReturn(ExecutionScope.LOCAL);
    when(workspaces.listOwned()).thenReturn(List.of());
    when(authorizations.prepare(any(), any(), any(), any()))
        .thenReturn(new WorkspaceAuthorizationService.Prepared(List.of(), List.of(), List.of(), List.of()));
    when(definitions.forLegacyRole(any()))
        .thenReturn(new dev.workbench.framework.agent.definition.AgentDefinitionRef("analyst", 1));
    when(store.findLaunch(anyString(), anyString()))
        .thenAnswer(invocation -> Optional.ofNullable(captured));
    Mockito.doAnswer(
            invocation -> {
              captured =
                  new StudioStore.LaunchRow(
                      "launch-1",
                      invocation.getArgument(0),
                      invocation.getArgument(1),
                      invocation.getArgument(2),
                      invocation.getArgument(3),
                      invocation.getArgument(4),
                      invocation.getArgument(5),
                      "2026-11-29T00:00:00Z");
              return null;
            })
        .when(store)
        .insertLaunch(any(), any(), any(), any(), anyInt(), any());
    service =
        new BlueprintLaunchService(
            blueprints,
            store,
            scopes,
            workspaces,
            authorizations,
            definitions,
            launcher,
            mock(
                dev.workbench.store.RunRecordReadPort.class,
                org.mockito.Mockito.RETURNS_DEEP_STUBS),
            connections,
            privateAgents,
            costs,
            plans,
            traces,
            new org.springframework.transaction.support.TransactionTemplate(
                mock(org.springframework.transaction.PlatformTransactionManager.class)),
            json);
  }

  private void version(Draft snapshot) {
    when(blueprints.requireVersion("bp-1", 1))
        .thenReturn(
            new StudioStore.VersionRow(
                "bp-1",
                1,
                "TEXT_ONLY",
                1,
                BlueprintGraph.digest(json, snapshot),
                BlueprintGraph.write(json, snapshot),
                "2026-11-29T00:00:00Z"));
    when(store.normalizedGraph(any())).thenReturn(new StudioStore.StoredGraph(snapshot));
  }

  private static Draft textOnlySnapshot() {
    return new Draft(
        "纯文本蓝图",
        "测试",
        "TEXT_ONLY",
        1,
        List.of(
            new Node(
                "analyze",
                "分析",
                "WORKER",
                "analyst",
                "builtin-analyst",
                null,
                List.of(),
                List.of(),
                List.of(),
                null,
                null,
                false,
                0,
                0)),
        List.of(),
        List.of());
  }

  private static LaunchRequest request(String clientRequestId, String goal) {
    return new LaunchRequest(null, goal, "mock", null, clientRequestId, List.of(), List.of());
  }

  @Test
  void globExpandsOnlyWithinAuthorizedFiles() {
    var workspace = mock(WorkspaceService.Workspace.class);
    when(workspace.id()).thenReturn("ws-1");
    when(workspaces.listOwned()).thenReturn(List.of(workspace));
    when(workspaces.authorizedFiles(eq("ws-1"), any(), any()))
        .thenReturn(List.of("src/a.java", "src/b.java", "notes.md"));
    var node =
        new Node(
            "code",
            "实现",
            "WORKER",
            "coder",
            "builtin-coder",
            null,
            List.of("src/*.java"),
            List.of("src/*.java"),
            List.of(),
            null,
            null,
            true,
            0,
            0);
    version(workspaceSnapshot(node));
    var captured = org.mockito.ArgumentCaptor.forClass(BlueprintRunLauncher.Launch.class);
    service.launch("bp-1", 1, new LaunchRequest("ws-1", "目标", "mock", null, "req-glob", List.of(), List.of()));
    verify(launcher).launch(captured.capture());
    assertEquals(
        List.of("src/a.java", "src/b.java"),
        captured.getValue().plan().nodes().getFirst().writeFiles(),
        "glob 必须在授权文件集内展开");
  }

  @Test
  void overlappingGlobsResolvingToSameFileAreRejected() {
    var workspace = mock(WorkspaceService.Workspace.class);
    when(workspace.id()).thenReturn("ws-1");
    when(workspaces.listOwned()).thenReturn(List.of(workspace));
    when(workspaces.authorizedFiles(eq("ws-1"), any(), any()))
        .thenReturn(List.of("src/a.java", "other/a.java"));
    var first =
        new Node(
            "code", "实现甲", "WORKER", "coder", "builtin-coder", null,
            List.of("src/*.java"), List.of("src/*.java"), List.of(), null, null, true, 0, 0);
    var second =
        new Node(
            "code2", "实现乙", "WORKER", "coder", "builtin-coder", null,
            List.of("**/a.java"), List.of("**/a.java"), List.of(), null, null, false, 0, 0);
    version(workspaceSnapshot(first, second));
    when(workspaces.authorizedFiles(eq("ws-1"), any(), any()))
        .thenReturn(List.of("src/a.java", "other/a.java"));
    var error =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, new LaunchRequest("ws-1", "目标", "mock", null, "req-g2", List.of(), List.of())));
    assertEquals(422, error.getStatusCode().value(), "两个 glob 展开到同一文件必须拦截");
  }

  @Test
  void writeGlobMatchingNothingIsRejected() {
    var workspace = mock(WorkspaceService.Workspace.class);
    when(workspace.id()).thenReturn("ws-1");
    when(workspaces.listOwned()).thenReturn(List.of(workspace));
    when(workspaces.authorizedFiles(eq("ws-1"), any(), any()))
        .thenReturn(List.of("src/a.java"));
    var node =
        new Node(
            "code", "实现", "WORKER", "coder", "builtin-coder", null,
            List.of("src/*.java"), List.of("src/*.kt"), List.of(), null, null, true, 0, 0);
    version(workspaceSnapshot(node));
    var error =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, new LaunchRequest("ws-1", "目标", "mock", null, "req-g3", List.of(), List.of())));
    assertEquals(422, error.getStatusCode().value(), "写模式匹配为空必须阻断");
  }

  private static Draft workspaceSnapshot(Node... nodes) {
    return new Draft(
        "工作区蓝图",
        "测试",
        "WORKSPACE_WRITE_AUTHORIZED",
        1,
        List.of(nodes),
        List.of(),
        List.of());
  }

  private static Node privateNode(
      String key, int version, BlueprintModels.ModelOverride override) {
    return new Node(
        key,
        "私有节点",
        "code",
        "private",
        "pa-1",
        version,
        List.of(),
        List.of(),
        List.of(),
        null,
        override,
        true,
        0,
        0);
  }

  private Node withBudget(Node node, Integer modelCalls, Integer toolCalls) {
    return new Node(
        node.key(),
        node.label(),
        node.semanticRole(),
        node.agentKind(),
        node.definitionId(),
        node.definitionVersion(),
        node.readPatterns(),
        node.writePatterns(),
        node.outputs(),
        new BlueprintModels.Budget(modelCalls, toolCalls),
        node.modelOverride(),
        node.breakpointBefore(),
        node.posX(),
        node.posY());
  }

  private void privateVersion(String defaultBudget) {
    var version = mock(dev.workbench.persistence.entity.PrivateAgentVersionEntity.class);
    when(version.getDefaultBudgetJson()).thenReturn(defaultBudget);
    when(privateAgents.version(any(), any())).thenReturn(version);
  }

  private static Draft singleNodeSnapshot(Node node) {
    return new Draft("纯文本蓝图", "测试", "TEXT_ONLY", 1, List.of(node), List.of(), List.of());
  }

  @Test
  void nodeModelOverrideBeatsPrivateFixedModel() {
    privateVersion(null);
    when(privateAgents.fixedModelMode(any()))
        .thenReturn(java.util.Optional.of(dev.workbench.domain.ModelMode.MOCK));
    version(singleNodeSnapshot(privateNode("code", 1, new BlueprintModels.ModelOverride("deepseek", null))));
    var captured = org.mockito.ArgumentCaptor.forClass(BlueprintRunLauncher.Launch.class);
    service.launch("bp-1", 1, request("req-fixed", "目标"));
    verify(launcher).launch(captured.capture());
    assertEquals(
        "deepseek",
        captured.getValue().plan().modelOverrides().get("code").mode(),
        "显式节点覆盖必须胜过私有 FIXED");
  }

  @Test
  void budgetFieldsMergeWithPrivateAgentDefault() {
    privateVersion("{\"maxModelCalls\":5,\"maxToolCalls\":7}");
    when(privateAgents.fixedModelMode(any())).thenReturn(java.util.Optional.empty());
    version(singleNodeSnapshot(withBudget(privateNode("code", 1, null), 3, null)));
    var captured = org.mockito.ArgumentCaptor.forClass(BlueprintRunLauncher.Launch.class);
    service.launch("bp-1", 1, request("req-budget", "目标"));
    verify(launcher).launch(captured.capture());
    var budget = captured.getValue().plan().nodeBudgets().get("code");
    assertEquals(3, budget.maxModelCalls(), "节点字段覆盖默认预算");
    assertEquals(7, budget.maxToolCalls(), "未覆盖字段继承默认预算");
  }

  @Test
  void byokPricingIsFrozenAndPassedToPersisterPort() {
    version(textOnlySnapshot());
    var reviewer =
        new Node(
            "review", "审查", "reviewer", "REVIEWER", "builtin-reviewer", null,
            List.of(), List.of(), List.of(), null,
            new BlueprintModels.ModelOverride("user", "conn-1"), false, 0, 0);
    var nodes = new java.util.ArrayList<>(textOnlySnapshot().nodes());
    nodes.add(reviewer);
    version(
        new Draft("纯文本蓝图", "测试", "TEXT_ONLY", 1, List.copyOf(nodes), List.of(), List.of()));
    when(connections.requireEnabledOwned("conn-1")).thenReturn("conn-1");
    var pricing =
        new dev.workbench.planning.BudgetPricing(
            1_000_000L,
            List.of(
                new dev.workbench.planning.BudgetPricing.ModelPrice(
                    dev.workbench.domain.ModelKind.USER_CONNECTION, "price-1", "USD")));
    when(costs.requireBudgetPricingFor(any(), anyLong())).thenReturn(pricing);
    var captured = org.mockito.ArgumentCaptor.forClass(BlueprintRunLauncher.Launch.class);
    // M4B：只有显式填写 maxCostMicros 才冻结价格；不再强加平台默认预算。
    service.launch(
        "bp-1",
        1,
        new LaunchRequest(
            null, "目标", "mock", null, "req-price", List.of(), List.of(), 1_000_000L));
    verify(launcher).launch(captured.capture());
    assertEquals(pricing, captured.getValue().pricing(), "冻结定价必须传给物化端口");
    assertEquals(
        "user",
        captured.getValue().plan().modelOverrides().get("review").mode(),
        "BYOK 覆盖必须冻结进计划");
  }

  @Test
  void disabledOwnConnectionIs422ButForeignIs404() {
    version(textOnlySnapshot());
    var reviewer =
        new Node(
            "review", "审查", "reviewer", "REVIEWER", "builtin-reviewer", null,
            List.of(), List.of(), List.of(), null,
            new BlueprintModels.ModelOverride("user", "conn-x"), false, 0, 0);
    var nodes = new java.util.ArrayList<>(textOnlySnapshot().nodes());
    nodes.add(reviewer);
    version(
        new Draft("纯文本蓝图", "测试", "TEXT_ONLY", 1, List.copyOf(nodes), List.of(), List.of()));
    when(connections.requireEnabledOwned("conn-x"))
        .thenThrow(new IllegalStateException("连接未启用"));
    var disabled =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, request("req-disabled", "目标")));
    assertEquals(422, disabled.getStatusCode().value(), "本人连接禁用是参数问题");

    Mockito.reset(connections);
    when(connections.requireEnabledOwned("conn-x"))
        .thenThrow(new org.springframework.dao.EmptyResultDataAccessException(1));
    var foreign =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, request("req-foreign", "目标")));
    assertEquals(404, foreign.getStatusCode().value(), "不存在/外属连接统一 404");
    verify(launcher, never()).launch(any());
  }

  @Test
  void hostDeepseekRequiresLegacyKeyEligibility() {
    version(textOnlySnapshot());
    Mockito.doThrow(new dev.workbench.auth.AuthService.AccessDeniedException("宿主密钥仅限管理员"))
        .when(connections)
        .requireLegacyKeyAccess();
    var request =
        new LaunchRequest(null, "目标", "deepseek", null, "req-host", List.of(), List.of());
    assertThrows(
        dev.workbench.auth.AuthService.AccessDeniedException.class,
        () -> service.launch("bp-1", 1, request));
    verify(launcher, never()).launch(any());
  }

  @Test
  void userModelOverrideMustReferenceAnOwnedConnection() {
    var snapshot = textOnlySnapshot();
    var reviewer =
        new Node(
            "review",
            "审查",
            "REVIEWER",
            "reviewer",
            "builtin-reviewer",
            null,
            List.of(),
            List.of(),
            List.of(),
            null,
            new BlueprintModels.ModelOverride("user", "conn-other-user"),
            false,
            0,
            0);
    var nodes = new java.util.ArrayList<>(snapshot.nodes());
    nodes.add(reviewer);
    snapshot =
        new Draft(
            snapshot.name(),
            snapshot.description(),
            snapshot.requiredScope(),
            snapshot.maxAttempts(),
            List.copyOf(nodes),
            snapshot.edges(),
            snapshot.revisionEdges());
    version(snapshot);
    Mockito.when(connections.requireEnabledOwned("conn-other-user"))
        .thenThrow(new IllegalArgumentException("连接不属于当前用户"));
    var error =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, request("req-user", "目标")));
    assertEquals(404, error.getStatusCode().value(), "外属 BYOK 连接按跨用户资源隔离统一 404");
    verify(launcher, never()).launch(any());
  }

  @Test
  void firstLaunchThenReplayWithSameKeyReturnsOriginalRun() {
    version(textOnlySnapshot());
    var first = service.launch("bp-1", 1, request("req-1", "目标 A"));
    assertFalse(first.replayed());
    verify(launcher, times(1)).launch(any());
    verify(store, times(1)).insertLaunch(any(), any(), any(), any(), anyInt(), any());

    var replay = service.launch("bp-1", 1, request("req-1", "目标 A"));
    assertTrue(replay.replayed(), "同键同参必须返回原运行");
    assertEquals(first.runId(), replay.runId());
    verify(launcher, times(1)).launch(any());
  }

  @Test
  void sameKeyWithDifferentArgsIsConflict() {
    version(textOnlySnapshot());
    service.launch("bp-1", 1, request("req-1", "目标 A"));
    var conflict =
        assertThrows(
            ResponseStatusException.class,
            () -> service.launch("bp-1", 1, request("req-1", "目标 B")));
    assertEquals(409, conflict.getStatusCode().value());
    verify(launcher, times(1)).launch(any());
  }

  @Test
  void launchWithoutIdempotencyKeyAlwaysCreatesNewRun() {
    version(textOnlySnapshot());
    service.launch("bp-1", 1, request(null, "目标 A"));
    service.launch("bp-1", 1, request(null, "目标 A"));
    verify(launcher, times(2)).launch(any());
    verify(store, never()).insertLaunch(any(), any(), any(), any(), anyInt(), any());
  }
}
