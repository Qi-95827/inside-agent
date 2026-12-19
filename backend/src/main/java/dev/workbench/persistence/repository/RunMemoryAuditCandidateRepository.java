package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.RunMemoryAuditCandidateEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface RunMemoryAuditCandidateRepository
    extends JpaRepository<RunMemoryAuditCandidateEntity, String> {
  List<RunMemoryAuditCandidateEntity> findByRunIdOrderByTotalScoreDescIdAsc(String runId);

  boolean existsByRunId(String runId);
}
