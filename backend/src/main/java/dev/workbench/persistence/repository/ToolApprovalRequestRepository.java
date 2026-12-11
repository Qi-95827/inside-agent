package dev.workbench.persistence.repository;

import dev.workbench.framework.tool.ToolApprovalStatus;
import dev.workbench.persistence.entity.ToolApprovalRequestEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ToolApprovalRequestRepository
    extends JpaRepository<ToolApprovalRequestEntity, String> {
  List<ToolApprovalRequestEntity> findByRunIdOrderByRequestedAtDesc(String runId);

  List<ToolApprovalRequestEntity> findByRunIdAndStatusOrderByRequestedAtDesc(
      String runId, ToolApprovalStatus status);

  Optional<ToolApprovalRequestEntity> findByIdAndRunId(String id, String runId);

  /**
   * 原子决策：只有仍为当日状态且未过期的审批单能被改写。
   *
   * <p>不新增数据库列（历史迁移脚本禁止改动）：用条件更新 + 影响行数替代乐观锁版本号， 并发决策、超时到期与重启清理互相不会覆写。
   *
   * @return 影响行数；1 表示本次决策生效，0 表示已被其它路径处理
   */
  @org.springframework.data.jpa.repository.Modifying(
      flushAutomatically = true,
      clearAutomatically = true)
  @org.springframework.transaction.annotation.Transactional
  @org.springframework.data.jpa.repository.Query(
      "update ToolApprovalRequestEntity r set r.status = :next, r.decisionAction = :action,"
          + " r.editedArgsJson = :editedArgs, r.decisionReason = :reason, r.decidedAt = :decidedAt"
          + " where r.id = :id and r.runId = :runId and r.status = :expected")
  int decideIfPending(
      @org.springframework.data.repository.query.Param("id") String id,
      @org.springframework.data.repository.query.Param("runId") String runId,
      @org.springframework.data.repository.query.Param("expected") ToolApprovalStatus expected,
      @org.springframework.data.repository.query.Param("next") ToolApprovalStatus next,
      @org.springframework.data.repository.query.Param("action") String action,
      @org.springframework.data.repository.query.Param("editedArgs") String editedArgs,
      @org.springframework.data.repository.query.Param("reason") String reason,
      @org.springframework.data.repository.query.Param("decidedAt") String decidedAt);

  /**
   * 原子决策并同一次写入实际生效参数的规范化摘要。
   *
   * <p>摘要与批准动作必须在同一条 UPDATE 里落库，否则会出现「已批准但无摘要」的窗口， 让 V2 复用校验无法判断该批准单是否可信。
   *
   * @return 影响行数；1 表示本次决策生效，0 表示已被其它路径处理
   */
  @org.springframework.data.jpa.repository.Modifying(
      flushAutomatically = true,
      clearAutomatically = true)
  @org.springframework.transaction.annotation.Transactional
  @org.springframework.data.jpa.repository.Query(
      "update ToolApprovalRequestEntity r set r.status = :next, r.decisionAction = :action,"
          + " r.editedArgsJson = :editedArgs, r.decisionReason = :reason, r.decidedAt = :decidedAt,"
          + " r.finalArgsSha256 = :finalArgsSha256, r.hookRuleSetSha256 = :hookRuleSetSha256"
          + " where r.id = :id and r.runId = :runId and r.status = :expected")
  int decideIfPendingWithDigestAndHook(
      @org.springframework.data.repository.query.Param("id") String id,
      @org.springframework.data.repository.query.Param("runId") String runId,
      @org.springframework.data.repository.query.Param("expected") ToolApprovalStatus expected,
      @org.springframework.data.repository.query.Param("next") ToolApprovalStatus next,
      @org.springframework.data.repository.query.Param("action") String action,
      @org.springframework.data.repository.query.Param("editedArgs") String editedArgs,
      @org.springframework.data.repository.query.Param("reason") String reason,
      @org.springframework.data.repository.query.Param("decidedAt") String decidedAt,
      @org.springframework.data.repository.query.Param("finalArgsSha256") String finalArgsSha256,
      @org.springframework.data.repository.query.Param("hookRuleSetSha256") String hookRuleSetSha256);

  /** 旧调用兼容：M2/M3 路径没有 H1 规则集摘要，落 NULL 并在执行期按缺失处理。 */
  default int decideIfPendingWithDigest(
      String id,
      String runId,
      ToolApprovalStatus expected,
      ToolApprovalStatus next,
      String action,
      String editedArgs,
      String reason,
      String decidedAt,
      String finalArgsSha256) {
    return decideIfPendingWithDigestAndHook(
        id, runId, expected, next, action, editedArgs, reason, decidedAt, finalArgsSha256, null);
  }

  /** 级联作废某运行的遗留待审批单（取消、超时、重启清理）。 */
  @org.springframework.data.jpa.repository.Modifying(
      flushAutomatically = true,
      clearAutomatically = true)
  @org.springframework.transaction.annotation.Transactional
  @org.springframework.data.jpa.repository.Query(
      "update ToolApprovalRequestEntity r set r.status = :next, r.decidedAt = :decidedAt"
          + " where r.runId = :runId and r.status = :expected")
  int expirePendingForRun(
      @org.springframework.data.repository.query.Param("runId") String runId,
      @org.springframework.data.repository.query.Param("expected") ToolApprovalStatus expected,
      @org.springframework.data.repository.query.Param("next") ToolApprovalStatus next,
      @org.springframework.data.repository.query.Param("decidedAt") String decidedAt);

  Optional<ToolApprovalRequestEntity>
      findFirstByRunIdAndNodeIdAndToolNameAndStatusOrderByRequestedAtDesc(
          String runId, String nodeId, String toolName, ToolApprovalStatus status);

  /**
   * 收件箱读取：给定运行集合下指定状态的审批单最小投影。
   *
   * <p>只投影标题与活跃判定所需列，参数正文与决策理由完全不进入内存；调用方负责空集短路。
   */
  @org.springframework.data.jpa.repository.Query(
      "select new dev.workbench.persistence.repository.ToolApprovalInboxRow("
          + "r.id, r.runId, r.toolName, r.riskLevel, r.status, r.requestedAt, r.expiresAt)"
          + " from ToolApprovalRequestEntity r"
          + " where r.runId in :runIds and r.status = :status")
  List<ToolApprovalInboxRow> findInboxByRunIdIn(
      @org.springframework.data.repository.query.Param("runIds")
          java.util.Collection<String> runIds,
      @org.springframework.data.repository.query.Param("status") ToolApprovalStatus status);
}
