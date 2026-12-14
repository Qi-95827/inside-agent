package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** A1 V25：单次运行的新证据阅读水位与有界配额控制头。 */
@Entity
@Table(name = "reader_heads")
public class ReaderHeadEntity {
  @Id
  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @Column(name = "evidence_version", nullable = false)
  private long evidenceVersion;

  @Column(name = "reserved_bytes", nullable = false)
  private long reservedBytes;

  @Column(name = "published_bytes", nullable = false)
  private long publishedBytes;

  @Column(name = "structure_bytes", nullable = false)
  private long structureBytes;

  @Column(name = "updated_at", length = 40, nullable = false)
  private String updatedAt;

  protected ReaderHeadEntity() {}

  public ReaderHeadEntity(
      String runId,
      long evidenceVersion,
      long reservedBytes,
      long publishedBytes,
      long structureBytes,
      String updatedAt) {
    this.runId = runId;
    this.evidenceVersion = evidenceVersion;
    this.reservedBytes = reservedBytes;
    this.publishedBytes = publishedBytes;
    this.structureBytes = structureBytes;
    this.updatedAt = updatedAt;
  }

  public String getRunId() {
    return runId;
  }

  public long getEvidenceVersion() {
    return evidenceVersion;
  }

  public long getReservedBytes() {
    return reservedBytes;
  }

  public long getPublishedBytes() {
    return publishedBytes;
  }

  public long getStructureBytes() {
    return structureBytes;
  }

  public String getUpdatedAt() {
    return updatedAt;
  }

  public void reserve(long contentDelta, long structureDelta, String now) {
    if (contentDelta < 0 || structureDelta < 0)
      throw new IllegalArgumentException("预留增量不能为负。");
    this.reservedBytes += contentDelta;
    this.structureBytes += structureDelta;
    this.updatedAt = now;
  }

  public void publish(long reservedReleased, long publishedDelta, String now) {
    if (reservedReleased < 0 || publishedDelta < 0)
      throw new IllegalArgumentException("发布结转量不能为负。");
    this.reservedBytes = Math.max(0L, this.reservedBytes - reservedReleased);
    this.publishedBytes += publishedDelta;
    this.evidenceVersion += 1L;
    this.updatedAt = now;
  }

  public void releaseAbandonedReservation(long reservedReleased, String now) {
    if (reservedReleased < 0) throw new IllegalArgumentException("回收预留不能为负。");
    this.reservedBytes = Math.max(0L, this.reservedBytes - reservedReleased);
    this.updatedAt = now;
  }

  public void bumpVersion(String now) {
    this.evidenceVersion += 1L;
    this.updatedAt = now;
  }
}
