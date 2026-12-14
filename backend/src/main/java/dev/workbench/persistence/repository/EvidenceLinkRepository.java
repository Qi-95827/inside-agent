package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.EvidenceLinkEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EvidenceLinkRepository extends JpaRepository<EvidenceLinkEntity, String> {

  boolean existsByEdgeKey(String edgeKey);

  List<EvidenceLinkEntity> findByRunId(String runId);

  List<EvidenceLinkEntity> findByRunIdAndFromRecordIdAndFromRevision(
      String runId, String fromRecordId, int fromRevision);

  List<EvidenceLinkEntity> findByRunIdAndToRecordIdAndToRevision(
      String runId, String toRecordId, int toRevision);

  @Modifying
  @Query("delete from EvidenceLinkEntity l where l.runId = :runId")
  int deleteByRunId(@Param("runId") String runId);
}
