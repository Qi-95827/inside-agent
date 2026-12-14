package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.EvidenceBlockEntity;
import dev.workbench.persistence.entity.EvidenceBlockId;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EvidenceBlockRepository
    extends JpaRepository<EvidenceBlockEntity, EvidenceBlockId> {

  List<EvidenceBlockEntity> findByRecordIdAndRevisionOrderByMessageIndexAscBlockIndexAsc(
      String recordId, int revision);

  @Query(
      """
      select b from EvidenceBlockEntity b
      join EvidenceRecordEntity r on r.recordId = b.recordId and r.revision = b.revision
      where r.runId = :runId
      order by r.createdAt asc, b.recordId asc, b.revision desc, b.messageIndex asc, b.blockIndex asc
      """)
  List<EvidenceBlockEntity> findByRunId(@Param("runId") String runId);

  Optional<EvidenceBlockEntity> findByRecordIdAndRevisionAndBlockId(
      String recordId, int revision, String blockId);

  @Query(
      """
      select b from EvidenceBlockEntity b
      join EvidenceRecordEntity r on r.recordId = b.recordId and r.revision = b.revision
      where r.runId = :runId
        and r.captureState in ('COMPLETE', 'PARTIAL', 'SUMMARY')
        and b.requestRef = :requestRef
      order by r.createdAt asc, b.messageIndex asc, b.blockIndex asc
      """)
  List<EvidenceBlockEntity> findPublishedByRunIdAndRequestRef(
      @Param("runId") String runId, @Param("requestRef") String requestRef);

  @Query(
      """
      select b from EvidenceBlockEntity b
      join EvidenceRecordEntity r on r.recordId = b.recordId and r.revision = b.revision
      where r.runId = :runId
        and r.captureState in ('COMPLETE', 'PARTIAL', 'SUMMARY')
        and b.sourceToolCallId = :sourceToolCallId
      order by r.createdAt asc, b.messageIndex asc, b.blockIndex asc
      """)
  List<EvidenceBlockEntity> findPublishedByRunIdAndSourceToolCallId(
      @Param("runId") String runId, @Param("sourceToolCallId") String sourceToolCallId);

  @Modifying
  @Query(
      """
      delete from EvidenceBlockEntity b
      where exists (
        select 1 from EvidenceRecordEntity r
        where r.recordId = b.recordId and r.revision = b.revision and r.runId = :runId
      )
      """)
  int deleteByRunId(@Param("runId") String runId);
}
