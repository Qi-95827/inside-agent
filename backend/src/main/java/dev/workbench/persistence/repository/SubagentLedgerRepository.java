package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.SubagentLedgerEntity;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

/** 只读子分队账本的归属查询；调用方必须先经 ownership.requireRun 校验。 */
public interface SubagentLedgerRepository extends JpaRepository<SubagentLedgerEntity, String> {
  List<SubagentLedgerEntity> findByRunIdOrderByCreatedAtAsc(String runId);

  List<SubagentLedgerEntity> findByRunIdAndParentNodeIdOrderByCreatedAtAsc(
      String runId, String parentNodeId);
}
