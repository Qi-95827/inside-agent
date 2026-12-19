package dev.workbench.store;

import dev.workbench.domain.WorkbenchIds;
import dev.workbench.domain.WorkbenchTime;
import dev.workbench.persistence.entity.LessonLaunchEntity;
import dev.workbench.persistence.repository.LessonLaunchRepository;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * A2 {@code lesson_launch} 持久化与 CAS 状态迁移账本（02 §2）。
 *
 * <p>严格保证：
 *
 * <ul>
 *   <li>同一 {@code (ownerId, idempotencyKey)} 在任何失败分支都不删除键，避免重送退化成二次创建；
 *   <li>每次状态迁移均以 {@code WHERE launch_id=? AND status=? AND version=?} 执行，更新数为 0 一律重读，
 *       过期租约的工作者绝不允许继续推进；
 *   <li>内部绑定契约 {@link LaunchBinding} 在创建任务与首运行的同一事务中完成 {@code READY -> RUN_BOUND}。
 * </ul>
 */
@Service
public class LessonLaunchStore {

  public static final String STATUS_RESERVED = "RESERVED";
  public static final String STATUS_INITIALIZING = "INITIALIZING";
  public static final String STATUS_READY = "READY";
  public static final String STATUS_RUN_BOUND = "RUN_BOUND";
  public static final String STATUS_SCHEDULED = "SCHEDULED";
  public static final String STATUS_RECONCILE = "RECONCILE";
  public static final String STATUS_INIT_FAILED = "INIT_FAILED";
  public static final String STATUS_NEEDS_ATTENTION = "NEEDS_ATTENTION";

  /** 内部启动绑定契约：绝不暴露给通用 {@code /api/tasks} 创建请求。 */
  public record LaunchBinding(
      String launchId,
      int expectedVersion,
      String ownerScopeKey,
      String connectionOwnerId,
      boolean builtinDemo) {
    public LaunchBinding(
        String launchId, int expectedVersion, String ownerScopeKey, String connectionOwnerId) {
      this(launchId, expectedVersion, ownerScopeKey, connectionOwnerId, false);
    }

    public LaunchBinding(String launchId, int expectedVersion) {
      this(launchId, expectedVersion, null, null, false);
    }
  }

  public record ReserveRequest(
      String ownerId,
      String idempotencyKey,
      String requestDigest,
      String templateId,
      String templateVersion,
      String connectionId,
      String policyDigest,
      Integer maxRounds,
      Integer maxTools,
      Integer maxSeconds,
      Long maxCostMicros,
      String locale,
      String leaseUntil) {}

  public record ReserveOutcome(boolean created, LessonLaunchEntity row) {}

  private final LessonLaunchRepository repo;

  public LessonLaunchStore(LessonLaunchRepository repo) {
    this.repo = repo;
  }

  public Optional<LessonLaunchEntity> findByOwnerAndKey(String ownerId, String idempotencyKey) {
    if (ownerId == null || idempotencyKey == null) return Optional.empty();
    return repo.findByOwnerIdAndIdempotencyKey(ownerId, idempotencyKey);
  }

  public Optional<LessonLaunchEntity> findByLaunchIdAndOwner(String launchId, String ownerId) {
    if (launchId == null || ownerId == null) return Optional.empty();
    return repo.findByLaunchIdAndOwnerId(launchId, ownerId);
  }

  public Optional<LessonLaunchEntity> findById(String launchId) {
    if (launchId == null) return Optional.empty();
    return repo.findById(launchId);
  }

  public Optional<LessonLaunchEntity> findByRunId(String runId) {
    if (runId == null || runId.isBlank()) return Optional.empty();
    return repo.findByRunId(runId);
  }

  public List<LessonLaunchEntity> listByOwner(String ownerId) {
    if (ownerId == null) return List.of();
    return repo.findByOwnerIdOrderByCreatedAtDescLaunchIdDesc(ownerId);
  }

  public List<LessonLaunchEntity> findExpiredInProgress(Instant cutoff) {
    return repo.findByStatusInAndLeaseUntilLessThanOrderByCreatedAtAsc(
        List.of(STATUS_INITIALIZING, STATUS_READY, STATUS_RUN_BOUND, STATUS_RECONCILE),
        cutoff.toString());
  }

  /**
   * 短事务占坑 RESERVED。若唯一索引 {@code (owner_id, idempotency_key)} 冲突则回滚占坑并交给调用方新事务重读。
   */
  @Transactional
  public LessonLaunchEntity reserve(ReserveRequest req) {
    String now = WorkbenchTime.now();
    var entity =
        new LessonLaunchEntity(
            WorkbenchIds.newId(),
            req.ownerId(),
            req.idempotencyKey(),
            req.requestDigest(),
            req.templateId(),
            req.templateVersion(),
            req.connectionId(),
            req.policyDigest(),
            req.maxRounds(),
            req.maxTools(),
            req.maxSeconds(),
            req.maxCostMicros(),
            req.locale(),
            null,
            null,
            STATUS_RESERVED,
            0,
            req.leaseUntil(),
            null,
            now,
            now);
    return repo.saveAndFlush(entity);
  }

  @Transactional
  public Optional<LessonLaunchEntity> claimForInitializing(
      String launchId, String expectedStatus, int expectedVersion, Instant leaseUntil) {
    var existing = repo.findById(launchId).orElse(null);
    if (existing == null) return Optional.empty();
    int updated =
        repo.casTransition(
            launchId,
            expectedStatus,
            expectedVersion,
            STATUS_INITIALIZING,
            existing.getWorkspaceId(),
            existing.getRunId(),
            leaseUntil == null ? null : leaseUntil.toString(),
            null,
            WorkbenchTime.now());
    if (updated == 0) return Optional.empty();
    return repo.findById(launchId);
  }

  @Transactional
  public Optional<LessonLaunchEntity> markReady(
      String launchId, int expectedVersion, String workspaceId, Instant leaseUntil) {
    int updated =
        repo.casTransition(
            launchId,
            STATUS_INITIALIZING,
            expectedVersion,
            STATUS_READY,
            workspaceId,
            null,
            leaseUntil == null ? null : leaseUntil.toString(),
            null,
            WorkbenchTime.now());
    if (updated == 0) return Optional.empty();
    return repo.findById(launchId);
  }

  /**
   * 必须在 {@code TaskCreationService.persist} 事务内调用：绑定 {@code runId} 并推进 {@code READY -> RUN_BOUND}。
   * 返回 {@code false}（或抛异常）触发外层事务完整回滚。
   */
  @Transactional
  public void bindRunInTransaction(
      LaunchBinding binding, String runId, String workspaceId, Instant leaseUntil) {
    if (binding == null) return;
    int updated =
        repo.casTransition(
            binding.launchId(),
            STATUS_READY,
            binding.expectedVersion(),
            STATUS_RUN_BOUND,
            workspaceId,
            runId,
            leaseUntil == null ? null : leaseUntil.toString(),
            null,
            WorkbenchTime.now());
    if (updated != 1) {
      throw new StaleLaunchLeaseException(
          "教学启动租约或状态已变更，已放弃绑定新运行以防止重复创建：" + binding.launchId());
    }
  }

  @Transactional
  public boolean markScheduledByRunId(String runId) {
    var row = repo.findByRunId(runId).orElse(null);
    if (row == null) return false;
    if (!STATUS_RUN_BOUND.equals(row.getStatus()) && !STATUS_RECONCILE.equals(row.getStatus())) {
      return STATUS_SCHEDULED.equals(row.getStatus());
    }
    return repo.casTransition(
            row.getLaunchId(),
            row.getStatus(),
            row.getVersion(),
            STATUS_SCHEDULED,
            row.getWorkspaceId(),
            row.getRunId(),
            null,
            null,
            WorkbenchTime.now())
        == 1;
  }

  @Transactional
  public boolean markReconcileByRunId(String runId, String failureCode, Instant leaseUntil) {
    var row = repo.findByRunId(runId).orElse(null);
    if (row == null) return false;
    if (!STATUS_RUN_BOUND.equals(row.getStatus())) return false;
    return repo.casTransition(
            row.getLaunchId(),
            STATUS_RUN_BOUND,
            row.getVersion(),
            STATUS_RECONCILE,
            row.getWorkspaceId(),
            row.getRunId(),
            leaseUntil == null ? null : leaseUntil.toString(),
            failureCode,
            WorkbenchTime.now())
        == 1;
  }

  @Transactional
  public boolean markFailure(
      String launchId,
      String expectedStatus,
      int expectedVersion,
      String failureStatus,
      String workspaceId,
      String runId,
      String failureCode) {
    return repo.casTransition(
            launchId,
            expectedStatus,
            expectedVersion,
            failureStatus,
            workspaceId,
            runId,
            null,
            failureCode,
            WorkbenchTime.now())
        == 1;
  }

  public static boolean isUniqueConflict(Throwable error) {
    Throwable cur = error;
    while (cur != null) {
      if (cur instanceof DataIntegrityViolationException) return true;
      if (cur.getMessage() != null
          && (cur.getMessage().contains("23505")
              || cur.getMessage().toLowerCase().contains("unique")
              || cur.getMessage().toLowerCase().contains("uq_lesson_launch"))) {
        return true;
      }
      cur = cur.getCause();
    }
    return false;
  }

  public static final class StaleLaunchLeaseException extends IllegalStateException {
    public StaleLaunchLeaseException(String message) {
      super(message);
    }
  }
}
