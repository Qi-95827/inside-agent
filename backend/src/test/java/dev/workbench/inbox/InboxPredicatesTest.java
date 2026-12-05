package dev.workbench.inbox;

import static org.junit.jupiter.api.Assertions.*;

import dev.workbench.domain.RunStatus;
import dev.workbench.domain.StopCause;
import dev.workbench.persistence.entity.WorkspaceEntity;
import java.time.Instant;
import org.junit.jupiter.api.Test;

/**
 * 收件箱三条活跃谓词与摘要/分页规则的纯单元回归。
 *
 * <p>这里可以精确构造「{@code expiresAt} 恰好等于当前时刻」这类边界：整秒省略小数位后 ASCII {@code '.'} <
 * {@code 'Z'}，任何把 ISO-8601 字符串直接做字典序比较的实现都会在这些断言上翻车。
 */
class InboxPredicatesTest {
  private static final Instant NOW = Instant.parse("2026-12-04T06:00:00.500Z");

  @Test
  void treatsApprovalExpiringExactlyNowAsExpired() {
    assertFalse(
        InboxService.consumableApproval(
            RunStatus.RUNNING.name(), NOW.toString(), NOW),
        "expiresAt 恰好等于当前时刻必须视为已到期");
    assertFalse(
        InboxService.consumableApproval(
            RunStatus.RUNNING.name(), NOW.minusNanos(1).toString(), NOW));
    assertTrue(
        InboxService.consumableApproval(
            RunStatus.RUNNING.name(), NOW.plusNanos(1).toString(), NOW),
        "只差 1 纳秒也必须判为未到期");
  }

  @Test
  void comparesWholeSecondAndFractionalTimestampsAsInstants() {
    // 同一秒的整秒写法与小数秒写法：字符串序把 "…:00Z" 排在 "…:00.500Z" 之后（'Z' > '.'），
    // 精确时间却更早——按字符串比较会把已经到期的单子当成仍可审批。
    String wholeSecondSameInstantSecond = "2026-12-04T06:00:00Z";
    assertTrue(wholeSecondSameInstantSecond.compareTo(NOW.toString()) > 0, "字符串序会误判为未到期");
    assertFalse(
        InboxService.consumableApproval(
            RunStatus.RUNNING.name(), wholeSecondSameInstantSecond, NOW),
        "整秒写法必须按精确时间判为已到期");
    // 整秒但更晚一秒：必须判为未到期（字符串比较在这里恰好也正确，用于锁定正向行为）。
    assertTrue(
        InboxService.consumableApproval(RunStatus.RUNNING.name(), "2026-12-04T06:00:01Z", NOW));
  }

  @Test
  void requiresActionableRunStatusForApprovals() {
    String futureExpiry = NOW.plusSeconds(60).toString();
    for (RunStatus status : new RunStatus[] {RunStatus.PENDING, RunStatus.RUNNING, RunStatus.PAUSED})
      assertTrue(
          InboxService.consumableApproval(status.name(), futureExpiry, NOW), status.name());
    for (RunStatus status :
        new RunStatus[] {
          RunStatus.BLOCKED,
          RunStatus.COMPLETED,
          RunStatus.FAILED,
          RunStatus.CANCELLED,
          RunStatus.LIMITED,
          RunStatus.INTERRUPTED
        })
      assertFalse(
          InboxService.consumableApproval(status.name(), futureExpiry, NOW), status.name());
    assertFalse(InboxService.consumableApproval(null, futureExpiry, NOW));
    assertFalse(InboxService.consumableApproval("NOT_A_STATUS", futureExpiry, NOW));
    assertFalse(InboxService.consumableApproval(RunStatus.RUNNING.name(), null, NOW));
    assertFalse(InboxService.consumableApproval(RunStatus.RUNNING.name(), "不是时间", NOW));
  }

  @Test
  void requiresBlockedCheckFailedForSupplements() {
    assertTrue(
        InboxService.answerableSupplement(
            RunStatus.BLOCKED.name(), StopCause.CHECK_FAILED.name()));
    // 仅 stopCause 不同就必须退出：这些原因下写接口必然拒绝补充提交。
    for (StopCause cause :
        new StopCause[] {
          StopCause.HUMAN_REVIEW_REQUIRED,
          StopCause.OUTPUT_MISSING,
          StopCause.VALIDATION_MISSING,
          StopCause.USER_REVIEW
        })
      assertFalse(InboxService.answerableSupplement(RunStatus.BLOCKED.name(), cause.name()), cause.name());
    assertFalse(InboxService.answerableSupplement(RunStatus.BLOCKED.name(), null));
    assertFalse(InboxService.answerableSupplement(RunStatus.CANCELLED.name(), StopCause.CHECK_FAILED.name()));
    assertFalse(InboxService.answerableSupplement(null, null));
  }

  @Test
  void clampsLimitToHardCapAndRejectsNonPositive() {
    assertEquals(InboxService.DEFAULT_LIMIT, InboxService.pageSize(InboxService.DEFAULT_LIMIT));
    assertEquals(1, InboxService.pageSize(1));
    assertEquals(InboxService.MAX_LIMIT, InboxService.pageSize(InboxService.MAX_LIMIT));
    assertEquals(InboxService.MAX_LIMIT, InboxService.pageSize(InboxService.MAX_LIMIT + 1));
    assertEquals(InboxService.MAX_LIMIT, InboxService.pageSize(10_000));
    assertThrows(IllegalArgumentException.class, () -> InboxService.pageSize(0));
    assertThrows(IllegalArgumentException.class, () -> InboxService.pageSize(-1));
  }

  @Test
  void masksAndTruncatesSummariesToTheWhitelistBudget() {
    assertEquals(
        "修复 sk-***MASKED*** 泄漏 · shell.exec",
        InboxService.titleSummary("修复 sk-abcdefghijklmn 泄漏", "shell.exec", InboxItemType.TOOL_APPROVAL));
    // 任一侧为空时不得拼出多余分隔符，且空摘要退回类型名，绝不返回空字符串。
    assertEquals(
        "shell.exec", InboxService.titleSummary(null, "shell.exec", InboxItemType.TOOL_APPROVAL));
    assertEquals("只有一个目标", InboxService.titleSummary("只有一个目标", "  ", InboxItemType.SUPPLEMENT));
    assertEquals("GIT_DELIVERY", InboxService.titleSummary(null, null, InboxItemType.GIT_DELIVERY));
    // 超长目标必须被硬截断到 120 字符以内（先脱敏再截断）。
    String longGoal = "很长的任务目标".repeat(60);
    String summary = InboxService.titleSummary(longGoal, "shell.exec", InboxItemType.TOOL_APPROVAL);
    assertTrue(summary.length() <= InboxService.TITLE_MAX_CHARS, "摘要长度 " + summary.length());
    assertEquals(InboxService.TITLE_MAX_CHARS, summary.length());
  }

  @Test
  void ignoresUnparsableTimestampsInsteadOfFailingTheWholeInbox() {
    assertNull(InboxService.parseInstant(null));
    assertNull(InboxService.parseInstant("  "));
    assertNull(InboxService.parseInstant("2026-12-04 06:00:00"));
    assertEquals(NOW, InboxService.parseInstant(" 2026-12-04T06:00:00.500Z "));
  }

  @Test
  void extractsWorkspaceNameWithTrailingSeparatorsAndFallsBackToId() {
    assertEquals("demo", InboxService.workspaceName(workspaceWithPath("ws-1", "C:\\repo\\demo\\")));
    assertEquals("demo", InboxService.workspaceName(workspaceWithPath("ws-2", "/srv/work/demo///")));
    assertEquals("demo", InboxService.workspaceName(workspaceWithPath("ws-3", "demo")));
    assertEquals("ws-4", InboxService.workspaceName(workspaceWithPath("ws-4", "/")));
    assertEquals("ws-5", InboxService.workspaceName(workspaceWithPath("ws-5", "   ")));
    assertEquals("ws-6", InboxService.workspaceName(workspaceWithPath("ws-6", null)));
  }

  private static WorkspaceEntity workspaceWithPath(String id, String repositoryPath) {
    return new WorkspaceEntity(id, repositoryPath, "/tmp/wt", "main", "abc", "feat", NOW.toString());
  }
}
