package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** A1 V25：证据记录按 UTF-8 码点边界切分后的正文分片（使用受控 TEXT 列，避免映射为 PostgreSQL OID）。 */
@Entity
@Table(name = "evidence_chunks")
@IdClass(EvidenceChunkId.class)
public class EvidenceChunkEntity {
  @Id
  @Column(name = "record_id", length = 64, nullable = false)
  private String recordId;

  @Id
  @Column(name = "revision", nullable = false)
  private int revision;

  @Id
  @Column(name = "part_no", nullable = false)
  private int partNo;

  @Column(name = "start_byte", nullable = false)
  private long startByte;

  @Column(name = "byte_count", nullable = false)
  private int byteCount;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "content", nullable = false)
  private String content;

  @Column(name = "checksum", length = 64, nullable = false)
  private String checksum;

  protected EvidenceChunkEntity() {}

  public EvidenceChunkEntity(
      String recordId,
      int revision,
      int partNo,
      long startByte,
      int byteCount,
      String content,
      String checksum) {
    this.recordId = recordId;
    this.revision = revision;
    this.partNo = partNo;
    this.startByte = startByte;
    this.byteCount = byteCount;
    this.content = content;
    this.checksum = checksum;
  }

  public String getRecordId() {
    return recordId;
  }

  public int getRevision() {
    return revision;
  }

  public int getPartNo() {
    return partNo;
  }

  public long getStartByte() {
    return startByte;
  }

  public int getByteCount() {
    return byteCount;
  }

  public String getContent() {
    return content;
  }

  public String getChecksum() {
    return checksum;
  }
}
