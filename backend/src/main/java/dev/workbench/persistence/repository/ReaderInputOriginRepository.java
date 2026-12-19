package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.ReaderInputOriginEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;

public interface ReaderInputOriginRepository extends JpaRepository<ReaderInputOriginEntity, String> {
  List<ReaderInputOriginEntity> findByRunIdOrderByOriginKeyAsc(String runId);
}
