package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.LessonLaunchEntity;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface LessonLaunchRepository extends JpaRepository<LessonLaunchEntity, String> {

  Optional<LessonLaunchEntity> findByOwnerIdAndIdempotencyKey(
      String ownerId, String idempotencyKey);

  Optional<LessonLaunchEntity> findByLaunchIdAndOwnerId(String launchId, String ownerId);

  Optional<LessonLaunchEntity> findByRunId(String runId);

  List<LessonLaunchEntity> findByOwnerIdOrderByCreatedAtDescLaunchIdDesc(String ownerId);

  List<LessonLaunchEntity> findByStatusInAndLeaseUntilLessThanOrderByCreatedAtAsc(
      List<String> statuses, String leaseCutoffIso);

  @Modifying(clearAutomatically = true, flushAutomatically = true)
  @Query(
      """
      update LessonLaunchEntity l
      set l.status = :nextStatus,
          l.version = l.version + 1,
          l.workspaceId = :workspaceId,
          l.runId = :runId,
          l.leaseUntil = :leaseUntil,
          l.failureCode = :failureCode,
          l.updatedAt = :updatedAt
      where l.launchId = :launchId
        and l.status = :expectedStatus
        and l.version = :expectedVersion
      """)
  int casTransition(
      @Param("launchId") String launchId,
      @Param("expectedStatus") String expectedStatus,
      @Param("expectedVersion") int expectedVersion,
      @Param("nextStatus") String nextStatus,
      @Param("workspaceId") String workspaceId,
      @Param("runId") String runId,
      @Param("leaseUntil") String leaseUntil,
      @Param("failureCode") String failureCode,
      @Param("updatedAt") String updatedAt);
}
