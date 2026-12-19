package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.SubagentDelegationAuditEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SubagentDelegationAuditRepository
    extends JpaRepository<SubagentDelegationAuditEntity, String> {
  List<SubagentDelegationAuditEntity> findByRunIdOrderByRecordedAtAscIdAsc(String runId);
}
