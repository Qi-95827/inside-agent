package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.ReaderHeadEntity;
import jakarta.persistence.LockModeType;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ReaderHeadRepository extends JpaRepository<ReaderHeadEntity, String> {

  @Lock(LockModeType.PESSIMISTIC_WRITE)
  @Query("select h from ReaderHeadEntity h where h.runId = :runId")
  Optional<ReaderHeadEntity> findForUpdate(@Param("runId") String runId);

  @Modifying
  @Query("delete from ReaderHeadEntity h where h.runId = :runId")
  int deleteByRunId(@Param("runId") String runId);
}
