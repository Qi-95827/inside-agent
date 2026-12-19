package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.ModelCallPayloadEntity;
import dev.workbench.persistence.repository.view.ModelCallContextMetadata;
import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface ModelCallPayloadRepository extends JpaRepository<ModelCallPayloadEntity, String> {
  List<ModelCallPayloadEntity> findByRunId(String runId);

  /** 单节点下推：只取指定运行内、指定调用 ID 的载荷，绝不连带同运行其他节点的 64KB 级正文。 */
  List<ModelCallPayloadEntity> findByRunIdAndModelCallIdIn(
      String runId, Collection<String> modelCallIds);

  /** 教学 S06 轻量投影：只读取压缩层级与分段预算 JSON 三列，绝不读取请求/响应正文大列。 */
  @Query(
      "SELECT new dev.workbench.persistence.repository.view.ModelCallContextMetadata("
          + "p.modelCallId, p.compactionTier, p.contextBreakdownJson) "
          + "FROM ModelCallPayloadEntity p WHERE p.runId = :runId")
  List<ModelCallContextMetadata> findContextMetadataByRunId(@Param("runId") String runId);
}
