package dev.workbench.inbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import dev.workbench.app.WorkbenchApplication;
import dev.workbench.domain.RunStatus;
import dev.workbench.domain.StopCause;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

/**
 * `GET /api/inbox` 的端到端回归（真实 H2，不 mock 数据源与仓储）。
 *
 * <p>覆盖 V9 Phase 3 Step 3D 门禁的全部 6 类：双账号隔离、历史无归属记录的领取语义、异构归属交叉、
 * 生命周期退出与 {@code CHECK_FAILED} 正反例、白名单脱敏、以及确定性排序/静态快照分页与 {@code no-store}。
 * 数据一律经 {@link JdbcTemplate} 直接落库，以便精确控制 {@code expires_at} 的整秒/小数秒形态与运行停止原因；
 * 账号、会话与请求链走真实 HTTP 契约（与仓库既有集成测试同一套 MockMvc + MockHttpSession 写法）。
 */
@AutoConfigureMockMvc
@SpringBootTest(
    classes = WorkbenchApplication.class,
    properties = {
      "spring.datasource.url=jdbc:h2:mem:inbox_step3d;DB_CLOSE_DELAY=-1",
      "workbench.workspace-root=${java.io.tmpdir}/agent-workbench-inbox-step3d"
    })
class InboxIntegrationTest {
  private static final String CREATED = "2026-01-01T00:00:00Z";
  /** 固定的历史时刻：排序用例用它构造整秒与小数秒混排，不依赖机器当前时间。 */
  private static final Instant FIXED = Instant.parse("2026-12-04T06:00:00Z");

  @Autowired MockMvc mvc;
  @Autowired ObjectMapper json;
  @Autowired JdbcTemplate db;

  /**
   * 同一内存库被本类所有用例共享（Spring 上下文复用），故每例只清空收件箱相关业务行，保留账号与初始化状态，
   * 让每个用例都从「零待办」基线独立开始。
   */
  @BeforeEach
  void resetInboxDomain() {
    for (String table :
        List.of(
            "tool_approval_requests",
            "run_supplements",
            "git_delivery_requests",
            "resource_ownership",
            "runs",
            "tasks",
            "workspaces")) {
      db.update("delete from " + table);
    }
  }

  // ------------------------------------------------------------------ 1 双账号严格隔离

  @Test
  void showsNothingOfAnotherAccountsApprovalsSupplementsOrDeliveries() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-alice");
    addUser(admin, "inbox-bob");
    MockHttpSession alice = login("inbox-alice");
    MockHttpSession bob = login("inbox-bob");
    String aliceScope = scopeOf("inbox-alice");

    task("task-a", "甲的任务", aliceScope);
    run("run-a", "task-a", RunStatus.RUNNING, null);
    approval("approval-a", "run-a", "shell.exec", "HIGH", Instant.now(), future());
    run("run-a-blocked", "task-a", RunStatus.BLOCKED, StopCause.CHECK_FAILED);
    supplement(
        "supplement-a",
        "run-a-blocked",
        "MISSING_TEST_FILE",
        "请提供测试文件路径",
        "OPEN",
        Instant.now());
    workspace("workspace-a", "/repos/inbox-alpha", aliceScope);
    delivery("delivery-a", "workspace-a", "PUSH", "origin/main", "PENDING", null, null, Instant.now());

    JsonNode aliceBody = inbox(alice);
    assertEquals(3, aliceBody.path("totalCount").asInt());
    assertEquals(Set.of("approval-a", "supplement-a", "delivery-a"), resourceIds(aliceBody));
    assertEquals(1, count(aliceBody, "TOOL_APPROVAL"));
    assertEquals(1, count(aliceBody, "SUPPLEMENT"));
    assertEquals(1, count(aliceBody, "GIT_DELIVERY"));
    JsonNode approvalItem = item(aliceBody, "approval-a");
    assertEquals("RUN", approvalItem.path("targetType").asText());
    assertEquals("run-a", approvalItem.path("targetId").asText());
    assertEquals("/runs/run-a", approvalItem.path("targetRoute").asText());
    assertEquals("TOOL_APPROVAL:approval-a", approvalItem.path("id").asText());
    JsonNode deliveryItem = item(aliceBody, "delivery-a");
    assertEquals("WORKSPACE", deliveryItem.path("targetType").asText());
    assertEquals("workspace-a", deliveryItem.path("targetId").asText());
    assertEquals("/workspaces?id=workspace-a", deliveryItem.path("targetRoute").asText());

    // 乙看不到甲的任何一条，且计数侧信道必须同为 0。
    JsonNode bobBody = inbox(bob);
    assertEquals(0, bobBody.path("totalCount").asInt(), bobBody.toString());
    assertEquals(0, bobBody.path("items").size(), bobBody.toString());
    assertEquals(0, count(bobBody, "TOOL_APPROVAL"));
    assertEquals(0, count(bobBody, "SUPPLEMENT"));
    assertEquals(0, count(bobBody, "GIT_DELIVERY"));
    assertEquals(20, bobBody.path("limit").asInt());
    assertFalse(bobBody.path("hasMore").asBoolean());
  }

  // ------------------------------------------------------------------ 2 历史无归属记录

  @Test
  void legacyHistoryStaysHiddenUntilAnAdminClaimsIt() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-user");
    MockHttpSession user = login("inbox-user");

    // 无归属登记的历史数据：任务路径与工作区路径各一条。
    task("legacy-task", "历史任务", null);
    run("legacy-run", "legacy-task", RunStatus.RUNNING, null);
    approval("legacy-approval", "legacy-run", "shell.exec", "MEDIUM", Instant.now(), future());
    workspace("legacy-workspace", "/repos/inbox-legacy", null);
    delivery(
        "legacy-delivery", "legacy-workspace", "MERGE", "main", "PENDING", null, null, Instant.now());

    assertEquals(0, inbox(user).path("totalCount").asInt(), "领取前普通用户不可见无归属历史");
    assertEquals(0, inbox(admin).path("totalCount").asInt(), "领取前管理员同样不可见");

    mvc.perform(post("/api/auth/claim-legacy").with(csrf()).session(admin))
        .andExpect(status().isOk());

    JsonNode claimed = inbox(admin);
    assertEquals(2, claimed.path("totalCount").asInt(), claimed.toString());
    assertEquals(Set.of("legacy-approval", "legacy-delivery"), resourceIds(claimed));
    assertEquals(0, inbox(user).path("totalCount").asInt(), "领取只对执行领取的管理员生效");

    // 反向：普通用户自己归属的条目对管理员不可见。
    task("user-task", "用户任务", scopeOf("inbox-user"));
    run("user-run", "user-task", RunStatus.RUNNING, null);
    approval("user-approval", "user-run", "shell.exec", "LOW", Instant.now(), future());
    assertEquals(Set.of("user-approval"), resourceIds(inbox(user)));
    assertEquals(Set.of("legacy-approval", "legacy-delivery"), resourceIds(inbox(admin)));
  }

  // ------------------------------------------------------------------ 3 异构归属交叉

  @Test
  void limitsEachOwnershipPathToItsOwnResources() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-owner-a");
    addUser(admin, "inbox-owner-b");
    MockHttpSession ownerA = login("inbox-owner-a");
    MockHttpSession ownerB = login("inbox-owner-b");
    String scopeA = scopeOf("inbox-owner-a");
    String scopeB = scopeOf("inbox-owner-b");

    // A 有任务、B 有工作区：两条路径互不串味。
    task("task-a", "甲任务", scopeA);
    run("run-a", "task-a", RunStatus.RUNNING, null);
    approval("approval-of-a", "run-a", "shell.exec", "HIGH", Instant.now(), future());
    workspace("workspace-b", "/repos/inbox-bravo", scopeB);
    delivery(
        "delivery-of-b", "workspace-b", "PUSH", "origin/main", "PENDING", null, null, Instant.now());
    // 反向各一条，确保不是靠「谁先出现」碰巧通过。
    workspace("workspace-a", "/repos/inbox-alpha", scopeA);
    delivery(
        "delivery-of-a", "workspace-a", "MERGE", "main", "PENDING", null, null, Instant.now());
    task("task-b", "乙任务", scopeB);
    run("run-b", "task-b", RunStatus.RUNNING, null);
    approval("approval-of-b", "run-b", "file.write", "MEDIUM", Instant.now(), future());

    JsonNode bodyA = inbox(ownerA);
    assertEquals(Set.of("approval-of-a", "delivery-of-a"), resourceIds(bodyA));
    assertEquals(1, count(bodyA, "TOOL_APPROVAL"));
    assertEquals(0, count(bodyA, "SUPPLEMENT"));
    assertEquals(1, count(bodyA, "GIT_DELIVERY"));

    JsonNode bodyB = inbox(ownerB);
    assertEquals(Set.of("approval-of-b", "delivery-of-b"), resourceIds(bodyB));
    assertEquals(1, count(bodyB, "TOOL_APPROVAL"));
    assertEquals(1, count(bodyB, "GIT_DELIVERY"));
  }

  // ------------------------------------------------------------------ 4a 审批生命周期

  @Test
  void dropsDecidedExpiredOrInactiveApprovalsImmediately() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-lifecycle");
    MockHttpSession user = login("inbox-lifecycle");
    String scope = scopeOf("inbox-lifecycle");

    task("task-life", "生命周期", scope);
    run("run-active", "task-life", RunStatus.RUNNING, null);
    run("run-cancelled", "task-life", RunStatus.CANCELLED, StopCause.USER_CANCELLED);
    run("run-blocked", "task-life", RunStatus.BLOCKED, StopCause.CHECK_FAILED);

    approval("approval-live", "run-active", "shell.exec", "HIGH", Instant.now(), future());
    // 整秒与小数秒两种存法都必须被 Instant 精确判定：整秒值省略小数位，SQL 字符串比较会判反。
    approval(
        "approval-whole-second",
        "run-active",
        "shell.exec",
        "MEDIUM",
        Instant.now(),
        Instant.now().truncatedTo(ChronoUnit.SECONDS).plusSeconds(60));
    approval(
        "approval-fraction",
        "run-active",
        "shell.exec",
        "MEDIUM",
        Instant.now(),
        Instant.now().truncatedTo(ChronoUnit.SECONDS).plusSeconds(60).plusMillis(500));
    // 已裁决、自然过期、恰好等于当前时刻，以及终态运行下的遗留待审单，全部不得进入待办。
    approvalWith(
        "approval-approved",
        "run-active",
        "shell.exec",
        "HIGH",
        "APPROVED",
        Instant.now(),
        future(),
        "{\"command\":\"ls\"}",
        null,
        null);
    approvalWith(
        "approval-rejected",
        "run-active",
        "shell.exec",
        "HIGH",
        "REJECTED",
        Instant.now(),
        future(),
        "{\"command\":\"ls\"}",
        null,
        "用户拒绝");
    approval("approval-expired", "run-active", "shell.exec", "HIGH", Instant.now(), past());
    approval("approval-expired-at-now", "run-active", "shell.exec", "HIGH", Instant.now(), Instant.now());
    approval("approval-on-cancelled", "run-cancelled", "shell.exec", "HIGH", Instant.now(), future());
    approval("approval-on-blocked", "run-blocked", "shell.exec", "HIGH", Instant.now(), future());

    JsonNode initial = inbox(user);
    assertEquals(
        Set.of("approval-live", "approval-whole-second", "approval-fraction"),
        resourceIds(initial),
        initial.toString());
    assertEquals(3, initial.path("totalCount").asInt());
    assertEquals(3, count(initial, "TOOL_APPROVAL"));

    // 裁决即时退出：状态一改，列表与计数同步收敛。
    db.update("update tool_approval_requests set status = 'REJECTED' where id = ?", "approval-live");
    JsonNode afterDecision = inbox(user);
    assertEquals(Set.of("approval-whole-second", "approval-fraction"), resourceIds(afterDecision));
    assertEquals(2, count(afterDecision, "TOOL_APPROVAL"));

    // 自然过期即时退出（把 expires_at 改到过去，模拟等待超时）。
    db.update(
        "update tool_approval_requests set expires_at = ? where id = ?",
        past().toString(),
        "approval-whole-second");
    JsonNode afterExpiry = inbox(user);
    assertEquals(Set.of("approval-fraction"), resourceIds(afterExpiry));
    assertEquals(1, afterExpiry.path("totalCount").asInt());

    // 运行取消即时退出：未过期的待审单也不得再出现在任何可交互待办里。
    db.update("update runs set status = 'CANCELLED' where id = ?", "run-active");
    JsonNode afterCancel = inbox(user);
    assertEquals(0, afterCancel.path("totalCount").asInt(), afterCancel.toString());
    assertEquals(0, afterCancel.path("items").size());
    assertEquals(0, count(afterCancel, "TOOL_APPROVAL"));
  }

  // ------------------------------------------------------------------ 4b 补充与 Git 交付

  @Test
  void countsSupplementsOnlyForBlockedCheckFailedRunsAndDropsDecidedDeliveries() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-supplement");
    MockHttpSession user = login("inbox-supplement");
    String scope = scopeOf("inbox-supplement");

    task("task-sup", "补充任务", scope);
    run("run-check", "task-sup", RunStatus.BLOCKED, StopCause.CHECK_FAILED);
    supplement("sup-open", "run-check", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", Instant.now());
    supplement("sup-applied", "run-check", "MISSING_TEST_FILE", "请提供测试文件", "APPLIED", Instant.now());
    // 唯一差别是 stopCause：其余完全相同的 OPEN 行必须被排除。
    run("run-human", "task-sup", RunStatus.BLOCKED, StopCause.HUMAN_REVIEW_REQUIRED);
    supplement("sup-human", "run-human", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", Instant.now());
    run("run-no-cause", "task-sup", RunStatus.BLOCKED, null);
    supplement("sup-no-cause", "run-no-cause", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", Instant.now());
    run("run-cancelled", "task-sup", RunStatus.CANCELLED, null);
    supplement("sup-cancelled", "run-cancelled", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", Instant.now());

    workspace("workspace-sup", "/repos/inbox-git", scope);
    delivery("git-pending", "workspace-sup", "PUSH", "origin/main", "PENDING", null, null, Instant.now());
    delivery("git-approved", "workspace-sup", "PUSH", "origin/main", "APPROVED", null, null, Instant.now());
    delivery("git-rejected", "workspace-sup", "PUSH", "origin/main", "REJECTED", null, null, Instant.now());
    delivery("git-started", "workspace-sup", "PUSH", "origin/main", "STARTED", null, null, Instant.now());
    delivery("git-confirmed", "workspace-sup", "MERGE", "main", "CONFIRMED", null, null, Instant.now());

    JsonNode baseline = inbox(user);
    assertEquals(Set.of("sup-open", "git-pending"), resourceIds(baseline), baseline.toString());
    assertEquals(1, count(baseline, "SUPPLEMENT"));
    assertEquals(1, count(baseline, "GIT_DELIVERY"));
    assertEquals(2, baseline.path("totalCount").asInt());

    // 仅改变 run.stopCause（CHECK_FAILED → HUMAN_REVIEW_REQUIRED）：items / 分类计数 / 总数同时收敛。
    db.update("update runs set stop_cause = 'HUMAN_REVIEW_REQUIRED' where id = ?", "run-check");
    JsonNode flipped = inbox(user);
    assertFalse(resourceIds(flipped).contains("sup-open"));
    assertEquals(0, count(flipped, "SUPPLEMENT"));
    assertEquals(1, flipped.path("totalCount").asInt());

    // 改回 CHECK_FAILED 后条目恢复：证明差异只来自 stopCause，而不是数据行本身。
    db.update("update runs set stop_cause = 'CHECK_FAILED' where id = ?", "run-check");
    JsonNode restored = inbox(user);
    assertTrue(resourceIds(restored).contains("sup-open"));
    assertEquals(1, count(restored, "SUPPLEMENT"));
    assertEquals(2, restored.path("totalCount").asInt());

    // 运行取消后，仍然 OPEN 的补充单立即退出。
    db.update("update runs set status = 'CANCELLED' where id = ?", "run-check");
    JsonNode afterCancel = inbox(user);
    assertEquals(Set.of("git-pending"), resourceIds(afterCancel));
    assertEquals(0, count(afterCancel, "SUPPLEMENT"));

    // Git 交付一经裁决即时退出。
    db.update("update git_delivery_requests set status = 'APPROVED' where id = ?", "git-pending");
    JsonNode afterDeliveryDecision = inbox(user);
    assertEquals(0, afterDeliveryDecision.path("totalCount").asInt(), afterDeliveryDecision.toString());
    assertEquals(0, count(afterDeliveryDecision, "GIT_DELIVERY"));
  }

  // ------------------------------------------------------------------ 5 白名单脱敏

  @Test
  void returnsOnlyWhitelistedFieldsWithMaskedSummaries() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-secret");
    MockHttpSession user = login("inbox-secret");
    String scope = scopeOf("inbox-secret");
    String githubToken = "ghp_abcdefghijklmnopqrstuvwxyz0123";

    task("task-secret", "修复 sk-abcdefghijklmn 泄漏", scope);
    run("run-secret", "task-secret", RunStatus.RUNNING, null);
    approvalWith(
        "approval-secret",
        "run-secret",
        "shell.exec",
        "HIGH",
        "PENDING",
        Instant.now(),
        future(),
        "{\"command\":\"curl -H 'Authorization: Bearer abcdefgh1234'\"}",
        "{\"command\":\"edited-bearer\"}",
        "内部理由-原始参数别名");
    run("run-sup-secret", "task-secret", RunStatus.BLOCKED, StopCause.CHECK_FAILED);
    supplement(
        "supplement-secret",
        "run-sup-secret",
        "MISSING_TEST_FILE",
        "请把测试文件放到 /secret/answer.txt",
        "OPEN",
        Instant.now());
    workspace("workspace-secret", "/repos/inbox-secret", scope);
    delivery(
        "delivery-secret",
        "workspace-secret",
        "PUSH",
        "origin/main",
        "PENDING",
        "含令牌 " + githubToken + " 的备注",
        "result-secret-detail",
        Instant.now());

    MvcResult response =
        mvc.perform(get("/api/inbox").session(user)).andExpect(status().isOk()).andReturn();
    String body = response.getResponse().getContentAsString();
    JsonNode tree = json.readTree(body);

    // 响应与条目的字段集合必须严格等于白名单，不得多出任何字段。
    assertEquals(
        Set.of("schemaVersion", "totalCount", "countsByType", "limit", "offset", "hasMore", "items"),
        fieldNames(tree));
    assertEquals(Set.of("TOOL_APPROVAL", "SUPPLEMENT", "GIT_DELIVERY"), fieldNames(tree.path("countsByType")));
    assertEquals(3, tree.path("items").size());
    for (JsonNode node : tree.path("items")) {
      assertEquals(
          Set.of(
              "id",
              "itemType",
              "resourceId",
              "titleSummary",
              "status",
              "riskLevel",
              "createdAt",
              "expiresAt",
              "targetType",
              "targetId",
              "targetRoute"),
          fieldNames(node),
          node.toString());
    }

    // 绝不出现敏感字段名。
    for (String forbidden :
        List.of(
            "originalArgsJson",
            "original_args_json",
            "editedArgsJson",
            "edited_args_json",
            "decisionReason",
            "decision_reason",
            "riskReason",
            "answerPath",
            "answer_path",
            "answerSha256",
            "question",
            "toolSpecSha256",
            "finalArgsSha256",
            "remoteUrl",
            "remote_url",
            "headCommit",
            "sourceBranch",
            "resultDetail",
            "note")) {
      assertFalse(body.contains(forbidden), "响应体不得包含字段名 " + forbidden + "：" + body);
    }
    // 绝不出现敏感正文或令牌原文。
    for (String secret :
        List.of(
            githubToken,
            "Bearer abcdefgh1234",
            "edited-bearer",
            "内部理由-原始参数别名",
            "/secret/answer.txt",
            "result-secret-detail",
            "含令牌",
            "abcdefghijklmn")) {
      assertFalse(body.contains(secret), "响应体不得包含敏感原文 " + secret + "：" + body);
    }

    // 摘要仍可读：任务目标被脱敏而未丢结构，工具名与原因码来自白名单元数据。
    JsonNode approvalItem = item(tree, "approval-secret");
    assertTrue(approvalItem.path("titleSummary").asText().contains("***MASKED***"), body);
    assertTrue(approvalItem.path("titleSummary").asText().contains("shell.exec"), body);
    assertEquals("HIGH", approvalItem.path("riskLevel").asText());
    assertEquals("PENDING", approvalItem.path("status").asText());
    assertEquals("修复 sk-***MASKED*** 泄漏 · shell.exec", approvalItem.path("titleSummary").asText());

    JsonNode supplementItem = item(tree, "supplement-secret");
    assertEquals(
        "修复 sk-***MASKED*** 泄漏 · MISSING_TEST_FILE",
        supplementItem.path("titleSummary").asText());
    assertEquals("OPEN", supplementItem.path("status").asText());
    assertTrue(supplementItem.path("expiresAt").isNull(), "补充单没有过期时间");
    assertTrue(supplementItem.path("riskLevel").isNull(), "补充单没有风险等级");

    JsonNode deliveryItem = item(tree, "delivery-secret");
    assertEquals("inbox-secret · PUSH → origin/main", deliveryItem.path("titleSummary").asText());
    assertEquals("PENDING", deliveryItem.path("status").asText());
  }

  // ------------------------------------------------------------------ 6 排序与分页

  @Test
  void ordersByInstantThenTypeRankThenIdDescending() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-order");
    MockHttpSession user = login("inbox-order");
    String scope = scopeOf("inbox-order");

    task("task-order", "排序任务", scope);
    run("run-order", "task-order", RunStatus.RUNNING, null);
    run("run-order-blocked", "task-order", RunStatus.BLOCKED, StopCause.CHECK_FAILED);
    workspace("workspace-order", "/repos/inbox-order", scope);

    // 整秒与小数秒混排：字符串比较会把 "...:00Z" 排在 "...:00.500Z" 之前（'.' < 'Z'），精确时间相反。
    approval(
        "order-whole-second",
        "run-order",
        "shell.exec",
        "LOW",
        Instant.parse("2026-12-04T06:00:00Z"),
        future());
    approval(
        "order-fraction",
        "run-order",
        "shell.exec",
        "LOW",
        Instant.parse("2026-12-04T06:00:00.500Z"),
        future());
    // 同一 Instant 内：类型优先级（审批 → 补充 → 交付）再按条目标识降序。
    approval("order-aa", "run-order", "shell.exec", "LOW", FIXED.plusSeconds(1), future());
    approval("order-ab", "run-order", "shell.exec", "LOW", FIXED.plusSeconds(1), future());
    supplement(
        "order-supplement", "run-order-blocked", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", FIXED.plusSeconds(1));
    delivery(
        "order-delivery",
        "workspace-order",
        "PUSH",
        "origin/main",
        "PENDING",
        null,
        null,
        FIXED.plusSeconds(1));

    JsonNode body = inbox(user);
    assertEquals(
        List.of(
            "order-ab",
            "order-aa",
            "order-supplement",
            "order-delivery",
            "order-fraction",
            "order-whole-second"),
        orderedResourceIds(body),
        body.toString());
    assertEquals(
        List.of("TOOL_APPROVAL", "TOOL_APPROVAL", "SUPPLEMENT", "GIT_DELIVERY", "TOOL_APPROVAL", "TOOL_APPROVAL"),
        orderedItemTypes(body));
    // 响应中的时间必须是可直接解析的精确时间戳。
    assertEquals(
        Instant.parse("2026-12-04T06:00:00.500Z"),
        Instant.parse(item(body, "order-fraction").path("createdAt").asText()));
  }

  @Test
  void capsLimitAndRejectsInvalidPaging() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-paging");
    MockHttpSession user = login("inbox-paging");
    String scope = scopeOf("inbox-paging");

    task("task-paging", "分页任务", scope);
    run("run-paging", "task-paging", RunStatus.RUNNING, null);
    for (int index = 0; index < 55; index++)
      approval(
          "paging-" + index,
          "run-paging",
          "shell.exec",
          "LOW",
          FIXED.plusSeconds(index),
          future());

    JsonNode defaults = inbox(user);
    assertEquals(20, defaults.path("limit").asInt());
    assertEquals(0, defaults.path("offset").asInt());
    assertEquals(55, defaults.path("totalCount").asInt());
    assertEquals(20, defaults.path("items").size());
    assertTrue(defaults.path("hasMore").asBoolean());

    // 上限收敛：请求 999 条也不会放大到 999，响应如实回报生效上限。
    JsonNode capped = inbox(user, "limit", "999");
    assertEquals(InboxService.MAX_LIMIT, capped.path("limit").asInt());
    assertEquals(50, capped.path("items").size());
    assertEquals(55, capped.path("totalCount").asInt());
    assertTrue(capped.path("hasMore").asBoolean());

    JsonNode atLimit = inbox(user, "limit", "50");
    assertEquals(50, atLimit.path("items").size());
    assertEquals(50, atLimit.path("limit").asInt());

    JsonNode lastPage = inbox(user, "limit", "50", "offset", "50");
    assertEquals(5, lastPage.path("items").size());
    assertFalse(lastPage.path("hasMore").asBoolean());

    JsonNode beyond = inbox(user, "limit", "20", "offset", "999");
    assertEquals(0, beyond.path("items").size());
    assertFalse(beyond.path("hasMore").asBoolean());
    assertEquals(55, beyond.path("totalCount").asInt());

    // 非法参数一律 400（limit 下界、offset 下界、非数字）。
    mvc.perform(get("/api/inbox").param("limit", "0").session(user))
        .andExpect(status().isBadRequest());
    mvc.perform(get("/api/inbox").param("limit", "-3").session(user))
        .andExpect(status().isBadRequest());
    mvc.perform(get("/api/inbox").param("offset", "-1").session(user))
        .andExpect(status().isBadRequest());
    mvc.perform(get("/api/inbox").param("limit", "abc").session(user))
        .andExpect(status().isBadRequest());
  }

  @Test
  void pagesAStaticSnapshotWithoutGapsOrDuplicates() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-snapshot");
    MockHttpSession user = login("inbox-snapshot");
    String scope = scopeOf("inbox-snapshot");

    task("task-snapshot", "快照任务", scope);
    run("run-snapshot", "task-snapshot", RunStatus.RUNNING, null);
    run("run-snapshot-blocked", "task-snapshot", RunStatus.BLOCKED, StopCause.CHECK_FAILED);
    workspace("workspace-snapshot", "/repos/inbox-snapshot", scope);
    for (int index = 0; index < 5; index++)
      approval(
          "snap-approval-" + index,
          "run-snapshot",
          "shell.exec",
          "LOW",
          FIXED.plusSeconds(index),
          future());
    supplement(
        "snap-supplement", "run-snapshot-blocked", "MISSING_TEST_FILE", "请提供测试文件", "OPEN", FIXED.plusSeconds(5));
    delivery(
        "snap-delivery",
        "workspace-snapshot",
        "PUSH",
        "origin/main",
        "PENDING",
        null,
        null,
        FIXED.plusSeconds(6));
    supplement(
        "snap-supplement-old",
        "run-snapshot-blocked",
        "MISSING_TEST_FILE",
        "请提供测试文件",
        "OPEN",
        FIXED);

    JsonNode full = inbox(user, "limit", "50");
    List<String> expected = orderedResourceIds(full);
    assertEquals(8, expected.size());
    assertEquals(8, full.path("totalCount").asInt());

    List<String> paged = new ArrayList<>();
    for (int offset = 0; offset < expected.size(); offset += 3) {
      JsonNode page = inbox(user, "limit", "3", "offset", String.valueOf(offset));
      paged.addAll(orderedResourceIds(page));
      assertEquals(8, page.path("totalCount").asInt(), "总数不因翻页变化");
      assertEquals(3, page.path("limit").asInt());
    }
    assertEquals(expected, paged, "静态快照跨页不得漏项或重复");
    assertEquals(new LinkedHashSet<>(expected).size(), paged.size(), "跨页不得出现重复条目");

    // 排序键稳定：同一条目在不同窗口中的相对次序完全一致。
    assertEquals(
        expected.subList(0, 3), orderedResourceIds(inbox(user, "limit", "3", "offset", "0")));
    assertEquals(
        expected.subList(3, 6), orderedResourceIds(inbox(user, "limit", "3", "offset", "3")));
  }

  @Test
  void forbidsCachingAndRequiresAuthentication() throws Exception {
    MockHttpSession admin = admin();
    addUser(admin, "inbox-cache");
    MockHttpSession user = login("inbox-cache");
    task("task-cache", "缓存任务", scopeOf("inbox-cache"));
    run("run-cache", "task-cache", RunStatus.RUNNING, null);
    approval("approval-cache", "run-cache", "shell.exec", "LOW", Instant.now(), future());

    MvcResult result =
        mvc.perform(get("/api/inbox").session(user)).andExpect(status().isOk()).andReturn();
    String cacheControl = result.getResponse().getHeader("Cache-Control");
    assertNotNull(cacheControl, "必须显式声明 Cache-Control");
    assertEquals("no-store", cacheControl, "待办摘要不得被任何缓存复用");

    // 初始化后未登录请求同样不得泄露任何待办。
    mvc.perform(get("/api/inbox")).andExpect(status().isUnauthorized());
  }

  // ------------------------------------------------------------------ fixtures

  private MockHttpSession admin() throws Exception {
    String status =
        mvc.perform(get("/api/auth/status")).andReturn().getResponse().getContentAsString();
    if (!json.readTree(status).path("initialized").asBoolean()) {
      MvcResult result =
          mvc.perform(
                  post("/api/auth/initialize")
                      .contentType(MediaType.APPLICATION_JSON)
                      .content(
                          json.writeValueAsString(
                              Map.of(
                                  "username",
                                  "admin",
                                  "password",
                                  "admin-pass-1",
                                  "displayName",
                                  "管理员",
                                  "claimLegacyHistory",
                                  false))))
              .andExpect(status().isOk())
              .andReturn();
      return (MockHttpSession) result.getRequest().getSession(false);
    }
    return login("admin");
  }

  private void addUser(MockHttpSession admin, String username) throws Exception {
    String users =
        mvc.perform(get("/api/auth/users").session(admin))
            .andReturn()
            .getResponse()
            .getContentAsString();
    for (JsonNode node : json.readTree(users))
      if (username.equals(node.path("username").asText())) return;
    mvc.perform(
            post("/api/auth/users")
                .with(csrf())
                .session(admin)
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    json.writeValueAsString(
                        Map.of(
                            "username",
                            username,
                            "password",
                            username + "-pass-1",
                            "displayName",
                            username,
                            "role",
                            "USER"))))
        .andExpect(status().isOk());
  }

  private MockHttpSession login(String username) throws Exception {
    String password = "admin".equals(username) ? "admin-pass-1" : username + "-pass-1";
    MvcResult result =
        mvc.perform(
                post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(
                        json.writeValueAsString(
                            Map.of("username", username, "password", password))))
            .andExpect(status().isOk())
            .andReturn();
    return (MockHttpSession) result.getRequest().getSession(false);
  }

  /** 账号的服务端归属键，与 {@code AuthService.scope()} 完全一致。 */
  private String scopeOf(String username) {
    String id =
        db.queryForObject("select id from users where username = ?", String.class, username);
    assertNotNull(id, "账号必须已创建：" + username);
    return "USER_" + id.replace("-", "").toUpperCase(Locale.ROOT);
  }

  private void task(String taskId, String goal, String ownerScopeKey) {
    db.update(
        "insert into tasks(id, goal, scenario, created_at) values(?,?,?,?)",
        taskId,
        goal,
        "normal",
        CREATED);
    if (ownerScopeKey != null) ownership("TASK", taskId, ownerScopeKey);
  }

  private void run(String runId, String taskId, RunStatus status, StopCause cause) {
    db.update(
        "insert into runs(id, task_id, status, rounds, tools, elapsed_ms, created_at, updated_at,"
            + " stop_cause) values(?,?,?,0,0,0,?,?,?)",
        runId,
        taskId,
        status.name(),
        CREATED,
        CREATED,
        cause == null ? null : cause.name());
  }

  private void workspace(String workspaceId, String repositoryPath, String ownerScopeKey) {
    db.update(
        "insert into workspaces(id, repository_path, workspace_path, base_branch, base_commit,"
            + " branch_name, created_at) values(?,?,?,?,?,?,?)",
        workspaceId,
        repositoryPath,
        repositoryPath + "-worktree",
        "main",
        "0".repeat(40),
        "workbench/" + workspaceId,
        CREATED);
    if (ownerScopeKey != null) ownership("WORKSPACE", workspaceId, ownerScopeKey);
  }

  private void ownership(String resourceType, String resourceId, String ownerScopeKey) {
    db.update(
        "insert into resource_ownership(id, resource_type, resource_id, owner_scope_key, created_at)"
            + " values(?,?,?,?,?)",
        resourceType + ":" + resourceId,
        resourceType,
        resourceId,
        ownerScopeKey,
        CREATED);
  }

  private void approval(
      String id, String runId, String toolName, String riskLevel, Instant requestedAt, Instant expiresAt) {
    approvalWith(
        id,
        runId,
        toolName,
        riskLevel,
        "PENDING",
        requestedAt,
        expiresAt,
        "{\"command\":\"ls\"}",
        null,
        null);
  }

  private void approvalWith(
      String id,
      String runId,
      String toolName,
      String riskLevel,
      String approvalStatus,
      Instant requestedAt,
      Instant expiresAt,
      String originalArgsJson,
      String editedArgsJson,
      String decisionReason) {
    db.update(
        "insert into tool_approval_requests(id, run_id, node_id, agent_id, tool_name, tool_version,"
            + " original_args_json, edited_args_json, risk_level, risk_reason, status,"
            + " decision_reason, requested_at, expires_at) values(?,?,?,?,?,1,?,?,?,?,?,?,?,?)",
        id,
        runId,
        "node-" + id,
        "agent-1",
        toolName,
        originalArgsJson,
        editedArgsJson,
        riskLevel,
        "risk-reason-" + id,
        approvalStatus,
        decisionReason,
        requestedAt.toString(),
        expiresAt.toString());
  }

  private void supplement(
      String id,
      String runId,
      String reasonCode,
      String question,
      String supplementStatus,
      Instant createdAt) {
    db.update(
        "insert into run_supplements(id, run_id, node_id, reason_code, question, kind, status,"
            + " task_version, created_at) values(?,?,?,?,?,'TEST_FILE',?,1,?)",
        id,
        runId,
        "node-" + id,
        reasonCode,
        question,
        supplementStatus,
        createdAt.toString());
  }

  private void delivery(
      String id,
      String workspaceId,
      String kind,
      String target,
      String deliveryStatus,
      String note,
      String resultDetail,
      Instant createdAt) {
    db.update(
        "insert into git_delivery_requests(id, workspace_id, kind, remote, target, target_commit,"
            + " head_commit, source_branch, status, note, result_detail, created_at, updated_at)"
            + " values(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        id,
        workspaceId,
        kind,
        "origin",
        target,
        null,
        "0".repeat(40),
        "main",
        deliveryStatus,
        note,
        resultDetail,
        createdAt.toString(),
        createdAt.toString());
  }

  // ------------------------------------------------------------------ request helpers

  private JsonNode inbox(MockHttpSession session, String... params) throws Exception {
    var request = get("/api/inbox").session(session);
    for (int index = 0; index + 1 < params.length; index += 2)
      request = request.param(params[index], params[index + 1]);
    MvcResult result = mvc.perform(request).andExpect(status().isOk()).andReturn();
    return json.readTree(result.getResponse().getContentAsString());
  }

  private static int count(JsonNode body, String type) {
    return body.path("countsByType").path(type).asInt();
  }

  private static Set<String> resourceIds(JsonNode body) {
    Set<String> ids = new LinkedHashSet<>();
    for (JsonNode node : body.path("items")) ids.add(node.path("resourceId").asText());
    return ids;
  }

  private static List<String> orderedResourceIds(JsonNode body) {
    List<String> ids = new ArrayList<>();
    for (JsonNode node : body.path("items")) ids.add(node.path("resourceId").asText());
    return ids;
  }

  private static List<String> orderedItemTypes(JsonNode body) {
    List<String> types = new ArrayList<>();
    for (JsonNode node : body.path("items")) types.add(node.path("itemType").asText());
    return types;
  }

  private static JsonNode item(JsonNode body, String resourceId) {
    for (JsonNode node : body.path("items"))
      if (resourceId.equals(node.path("resourceId").asText())) return node;
    return fail("响应中没有条目 " + resourceId + "：" + body);
  }

  private static Set<String> fieldNames(JsonNode node) {
    Set<String> names = new LinkedHashSet<>();
    node.fieldNames().forEachRemaining(names::add);
    return names;
  }

  private static Instant future() {
    return Instant.now().plus(30, ChronoUnit.MINUTES);
  }

  private static Instant past() {
    return Instant.now().minus(1, ChronoUnit.SECONDS);
  }
}
