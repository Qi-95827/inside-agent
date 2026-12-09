package dev.workbench.studio;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.ExecutionScopeResolver;
import dev.workbench.framework.tool.CanonicalJson;
import dev.workbench.modelconnection.ModelConnectionService;
import dev.workbench.modelconnection.ModelPolicyService;
import dev.workbench.studio.BlueprintModels.Budget;
import dev.workbench.studio.BlueprintModels.Draft;
import dev.workbench.studio.BlueprintModels.Edge;
import dev.workbench.studio.BlueprintModels.HandoffContract;
import dev.workbench.studio.BlueprintModels.LaunchRequest;
import dev.workbench.studio.BlueprintModels.ModelOverride;
import dev.workbench.studio.BlueprintModels.Node;
import dev.workbench.studio.BlueprintModels.PublishRequest;
import java.util.LinkedHashMap;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * M4B：Studio 蓝图不再强加默认费用预算。
 *
 * <p>真实 Spring/H2 + 真实 {@link BlueprintLaunchService}：{@code maxCostMicros == null} 时无参考单价的
 * BYOK 连接可以正常启动；显式填写预算时才冻结价格，缺价返回
 * {@code MODEL_REFERENCE_PRICE_REQUIRED}、跨币种返回 {@code INCONSISTENT_BUDGET_CURRENCY}；
 * 多节点各自按 {@code user_connection:<id>} 冻结互不覆盖。
 */
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:studio_launch_max_cost;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-studio-max-cost",
      "workbench.retention.enabled=false"
    })
class StudioLaunchCostBudgetIntegrationTest {
  @Autowired BlueprintService blueprints;
  @Autowired BlueprintLaunchService launches;
  @Autowired ModelConnectionService connections;
  @Autowired StudioStore store;
  @Autowired ExecutionScopeResolver scopes;
  @Autowired com.fasterxml.jackson.databind.ObjectMapper json;
  @Autowired JdbcTemplate db;

  @Test
  void noReferencePriceConnectionLaunchesWhenBudgetIsOmitted() {
    var connection = connection("M4B 无单价", "CNY", null, null);
    String blueprintId = twoNodeBlueprint(connection.id(), connection.id());

    var launched =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "无参考单价也应能启动", "mock", null, "m4b-null-" + System.nanoTime(), List.of(), List.of(), null));

    assertNotNull(launched.runId());
    assertEquals(
        0,
        db.queryForObject(
            "select count(*) from run_cost_limits where run_id=?", Integer.class, launched.runId()),
        "未填写预算时不得冻结任何账本");
  }

  @Test
  void explicitBudgetWithoutReferencePriceIsRejected() {
    var connection = connection("M4B 无单价 2", "CNY", null, null);
    String blueprintId = twoNodeBlueprint(connection.id(), connection.id());

    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                launches.launch(
                    blueprintId,
                    1,
                    new LaunchRequest(
                        null, "显式预算", "mock", null, "m4b-price-" + System.nanoTime(), List.of(), List.of(), 10_000_000L)));
    assertEquals(ModelPolicyService.MODEL_REFERENCE_PRICE_REQUIRED, rejected.errorCode());
  }

  @Test
  void twoByokNodesFreezeTheirOwnConnectionsAndCrossCurrencyIsRejected() {
    var first = connection("M4B 连接 A", "CNY", 1.0, 2.0);
    var second = connection("M4B 连接 B", "CNY", 5.0, 9.0);
    String blueprintId = twoNodeBlueprint(first.id(), second.id());

    var launched =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "双 BYOK", "mock", null, "m4b-two-" + System.nanoTime(), List.of(), List.of(), 10_000_000L));
    String ledger =
        db.queryForObject(
            "select model_price_versions_json from run_cost_limits where run_id=?",
            String.class,
            launched.runId());
    assertTrue(ledger.contains("user_connection:" + first.id()), ledger);
    assertTrue(ledger.contains("user_connection:" + second.id()), ledger);

    var usd = connection("M4B 美元连接", "USD", 1.0, 2.0);
    String mixed = twoNodeBlueprint(first.id(), usd.id());
    var rejected =
        assertThrows(
            dev.workbench.framework.api.CodedClientException.class,
            () ->
                launches.launch(
                    mixed,
                    1,
                    new LaunchRequest(
                        null, "跨币种", "mock", null, "m4b-mixed-" + System.nanoTime(), List.of(), List.of(), 10_000_000L)));
    assertEquals(ModelPolicyService.INCONSISTENT_BUDGET_CURRENCY, rejected.errorCode());
  }

  // ------------------------------------------------------------------ helpers

  /** 升级前旧摘要（无 maxCostMicros 键）必须与空预算请求一致；显式预算才改变摘要。 */
  @Test
  void idempotencyDigestPreservesLegacyKeyAndDetectsBudgetChanges() {
    var connection = connection("M4 幂等预算", "CNY", null, null);
    String blueprintId = twoNodeBlueprint(connection.id(), connection.id());
    var seed =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null,
                "幂等目标",
                "mock",
                null,
                "m4-seed-" + System.nanoTime(),
                List.of(),
                List.of(),
                null));
    String owner = scopes.current().ownerScopeKey();

    // 1. 升级前旧记录：摘要不含 maxCostMicros 键；同参无预算请求必须回放原运行。
    store.insertLaunch(
        owner, "m4-legacy-replay", legacyDigest(blueprintId, 1, "幂等目标"), blueprintId, 1, seed.runId());
    var replay =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "幂等目标", "mock", null, "m4-legacy-replay", List.of(), List.of(), null));
    assertTrue(replay.replayed(), "无预算请求必须兼容升级前的旧摘要并回放");
    assertEquals(seed.runId(), replay.runId());

    // 2. 同一旧幂等键新增预算 → 摘要变化 → 409。
    var addedBudget =
        assertThrows(
            ResponseStatusException.class,
            () ->
                launches.launch(
                    blueprintId,
                    1,
                    new LaunchRequest(
                        null, "幂等目标", "mock", null, "m4-legacy-replay", List.of(), List.of(), 1000L)));
    assertEquals(HttpStatus.CONFLICT, addedBudget.getStatusCode());

    // 3. 已含预算的幂等记录：同额回放，改额（1000 → 2000）必须 409。
    store.insertLaunch(
        owner,
        "m4-budget-key",
        digest(blueprintId, 1, "幂等目标", 1000L),
        blueprintId,
        1,
        seed.runId());
    var sameBudget =
        launches.launch(
            blueprintId,
            1,
            new LaunchRequest(
                null, "幂等目标", "mock", null, "m4-budget-key", List.of(), List.of(), 1000L));
    assertTrue(sameBudget.replayed());
    var changedBudget =
        assertThrows(
            ResponseStatusException.class,
            () ->
                launches.launch(
                    blueprintId,
                    1,
                    new LaunchRequest(
                        null, "幂等目标", "mock", null, "m4-budget-key", List.of(), List.of(), 2000L)));
    assertEquals(HttpStatus.CONFLICT, changedBudget.getStatusCode());
  }

  private String legacyDigest(String blueprintId, int version, String goal) {
    var canonical = new LinkedHashMap<String, Object>();
    canonical.put("blueprintId", blueprintId);
    canonical.put("version", version);
    canonical.put("workspaceId", null);
    canonical.put("goal", goal);
    canonical.put("modelMode", "mock");
    canonical.put("modelConnectionId", null);
    canonical.put("constraints", List.of());
    canonical.put("acceptanceCriteria", List.of());
    return CanonicalJson.digest(json, canonical);
  }

  private String digest(String blueprintId, int version, String goal, long maxCostMicros) {
    var canonical = new LinkedHashMap<String, Object>();
    canonical.put("blueprintId", blueprintId);
    canonical.put("version", version);
    canonical.put("workspaceId", null);
    canonical.put("goal", goal);
    canonical.put("modelMode", "mock");
    canonical.put("modelConnectionId", null);
    canonical.put("constraints", List.of());
    canonical.put("acceptanceCriteria", List.of());
    canonical.put("maxCostMicros", maxCostMicros);
    return CanonicalJson.digest(json, canonical);
  }

  private ModelConnectionService.ConnectionView connection(
      String name, String currency, Double input, Double output) {
    return connections.create(
        new ModelConnectionService.SaveRequest(
            name,
            "CUSTOM_OPENAI",
            "http://127.0.0.1:1/v1",
            "example-model",
            "sk-test-1234",
            true,
            false,
            input,
            output,
            currency));
  }

  private String twoNodeBlueprint(String firstConnection, String secondConnection) {
    var first =
        new Node(
            "first",
            "第一个分析节点",
            "WORKER",
            "analyst",
            "builtin-analyst",
            null,
            List.of(),
            List.of(),
            List.of(),
            new Budget(2, 0),
            new ModelOverride("user", firstConnection),
            false,
            0,
            0);
    var second =
        new Node(
            "second",
            "第二个分析节点",
            "WORKER",
            "analyst",
            "builtin-analyst",
            null,
            List.of(),
            List.of(),
            List.of(),
            new Budget(2, 0),
            new ModelOverride("user", secondConnection),
            false,
            0,
            0);
    var review =
        new Node(
            "review",
            "审查节点",
            "REVIEWER",
            "reviewer",
            "builtin-reviewer",
            null,
            List.of(),
            List.of(),
            List.of(),
            new Budget(2, 0),
            new ModelOverride("mock", null),
            false,
            0,
            0);
    var created =
        blueprints.create(
            new Draft(
                "双 BYOK 蓝图",
                "M4B 预算测试",
                "TEXT_ONLY",
                2,
                List.of(first, second, review),
                List.of(
                    new Edge("first", "review", new HandoffContract(List.of(), "复核"), false),
                    new Edge("second", "review", new HandoffContract(List.of(), "复核"), false)),
                List.of()));
    return blueprints.publish(created.id(), new PublishRequest(created.draftSha256())).blueprintId();
  }
}
