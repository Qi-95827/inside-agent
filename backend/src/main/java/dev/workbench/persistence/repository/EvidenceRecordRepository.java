package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.EvidenceRecordEntity;
import dev.workbench.persistence.entity.EvidenceRecordId;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EvidenceRecordRepository
    extends JpaRepository<EvidenceRecordEntity, EvidenceRecordId> {

  List<EvidenceRecordEntity> findByRunIdOrderByCreatedAtAscRecordIdAscRevisionDesc(String runId);

  List<EvidenceRecordEntity> findByRunIdAndSourceKindAndSourceIdOrderByDispatchOrdinalAscRevisionDesc(
      String runId, String sourceKind, String sourceId);

  @Query(
      """
      select r from EvidenceRecordEntity r
      where r.runId = :runId
        and r.sourceKind = :sourceKind
        and r.sourceId = :sourceId
        and r.direction = :direction
        and r.captureState in ('COMPLETE', 'PARTIAL', 'SUMMARY')
      order by r.dispatchOrdinal desc, r.revision desc
      """)
  List<EvidenceRecordEntity> findPublishedBySourceAndDirection(
      @Param("runId") String runId,
      @Param("sourceKind") String sourceKind,
      @Param("sourceId") String sourceId,
      @Param("direction") String direction);

  Optional<EvidenceRecordEntity> findByRunIdAndRecordIdAndRevision(
      String runId, String recordId, int revision);

  @Query(
      """
      select coalesce(max(r.revision), 0) from EvidenceRecordEntity r
      where r.recordId = :recordId
      """)
  int findMaxRevision(@Param("recordId") String recordId);

  @Query(
      """
      select r from EvidenceRecordEntity r
      where r.captureState = :captureState and r.createdAt < :createdBefore
      order by r.createdAt asc
      """)
  List<EvidenceRecordEntity> findStaleByState(
      @Param("captureState") String captureState, @Param("createdBefore") String createdBefore);

  @Query(
      """
      select r from EvidenceRecordEntity r
      where r.runId = :runId and r.captureState = :captureState
      """)
  List<EvidenceRecordEntity> findByRunIdAndCaptureState(
      @Param("runId") String runId, @Param("captureState") String captureState);

  @Modifying
  @Query(
      """
      update EvidenceRecordEntity r
      set r.captureState = :newState, r.storedBytes = :storedBytes, r.gapCode = :gapCode
      where r.recordId = :recordId and r.revision = :revision and r.captureState = :expectedState
      """)
  int transitionState(
      @Param("recordId") String recordId,
      @Param("revision") int revision,
      @Param("expectedState") String expectedState,
      @Param("newState") String newState,
      @Param("storedBytes") long storedBytes,
      @Param("gapCode") String gapCode);

  @Modifying
  @Query("update EvidenceRecordEntity r set r.captureState = 'TOMBSTONED' where r.runId = :runId")
  int markTombstonedByRunId(@Param("runId") String runId);

  @Modifying
  @Query("delete from EvidenceRecordEntity r where r.runId = :runId")
  int deleteByRunId(@Param("runId") String runId);
}
