package dev.workbench.persistence.repository;

import dev.workbench.persistence.entity.EvidenceChunkEntity;
import dev.workbench.persistence.entity.EvidenceChunkId;
import java.util.List;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface EvidenceChunkRepository
    extends JpaRepository<EvidenceChunkEntity, EvidenceChunkId> {

  /** 仅读取分片元信息（严禁选择 content 正文），供发布连续性校验与目录核算使用。 */
  public record ChunkMeta(int partNo, long startByte, int byteCount, String checksum) {}

  @Query(
      """
      select new dev.workbench.persistence.repository.EvidenceChunkRepository$ChunkMeta(
        c.partNo, c.startByte, c.byteCount, c.checksum
      )
      from EvidenceChunkEntity c
      where c.recordId = :recordId and c.revision = :revision
      order by c.partNo asc
      """)
  List<ChunkMeta> findMetaByRecordIdAndRevision(
      @Param("recordId") String recordId, @Param("revision") int revision);

  /** 按起点索引反查包含或紧邻 {@code offset} 的前一片元数据，供分段顺读使用。 */
  @Query(
      """
      select c from EvidenceChunkEntity c
      where c.recordId = :recordId and c.revision = :revision and c.startByte <= :offset
      order by c.startByte desc
      """)
  List<EvidenceChunkEntity> findChunkCoveringOrBeforeOffset(
      @Param("recordId") String recordId,
      @Param("revision") int revision,
      @Param("offset") long offset,
      Pageable pageable);

  /** 从指定 {@code startPartNo} 起顺读后续分片。 */
  @Query(
      """
      select c from EvidenceChunkEntity c
      where c.recordId = :recordId and c.revision = :revision and c.partNo >= :startPartNo
      order by c.partNo asc
      """)
  List<EvidenceChunkEntity> findChunksFromPart(
      @Param("recordId") String recordId,
      @Param("revision") int revision,
      @Param("startPartNo") int startPartNo,
      Pageable pageable);

  @Modifying
  @Query(
      """
      delete from EvidenceChunkEntity c
      where c.recordId = :recordId and c.revision = :revision
      """)
  int deleteByRecordIdAndRevision(
      @Param("recordId") String recordId, @Param("revision") int revision);

  @Modifying
  @Query(
      """
      delete from EvidenceChunkEntity c
      where exists (
        select 1 from EvidenceRecordEntity r
        where r.recordId = c.recordId and r.revision = c.revision and r.runId = :runId
      )
      """)
  int deleteByRunId(@Param("runId") String runId);
}
