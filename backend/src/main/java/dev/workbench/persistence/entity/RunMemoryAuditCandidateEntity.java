package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * InsideAgent 2.2 S07 记忆检索候选/淘汰只读审计记录。
 *
 * <p>仅保存脱敏后 ≤240 码点摘要与打分归类，严禁使用 {@code @Lob} 或大文本列。
 */
@Entity
@Table(name = "run_memory_audit_candidates")
public class RunMemoryAuditCandidateEntity {
  @Id
  @Column(name = "id", length = 64, nullable = false)
  private String id;

  @Column(name = "run_id", length = 64, nullable = false)
  private String runId;

  @Column(name = "agent_id", length = 128)
  private String agentId;

  @Column(name = "memory_id", length = 64, nullable = false)
  private String memoryId;

  @Column(name = "memory_version", nullable = false)
  private int memoryVersion;

  @Column(name = "memory_type", length = 32)
  private String memoryType;

  @Column(name = "disposition", length = 32, nullable = false)
  private String disposition;

  @Column(name = "total_score", nullable = false)
  private double totalScore;

  @Column(name = "reason_code", length = 128)
  private String reasonCode;

  @Column(name = "content_excerpt", length = 512)
  private String contentExcerpt;

  @Column(name = "recorded_at", length = 64, nullable = false)
  private String recordedAt;

  protected RunMemoryAuditCandidateEntity() {}

  public RunMemoryAuditCandidateEntity(
      String id,
      String runId,
      String agentId,
      String memoryId,
      int memoryVersion,
      String memoryType,
      String disposition,
      double totalScore,
      String reasonCode,
      String contentExcerpt,
      String recordedAt) {
    this.id = id;
    this.runId = runId;
    this.agentId = agentId;
    this.memoryId = memoryId;
    this.memoryVersion = memoryVersion;
    this.memoryType = memoryType;
    this.disposition = disposition;
    this.totalScore = totalScore;
    this.reasonCode = reasonCode;
    this.contentExcerpt = contentExcerpt;
    this.recordedAt = recordedAt;
  }

  public String getId() {
    return id;
  }

  public String getRunId() {
    return runId;
  }

  public String getAgentId() {
    return agentId;
  }

  public String getMemoryId() {
    return memoryId;
  }

  public int getMemoryVersion() {
    return memoryVersion;
  }

  public String getMemoryType() {
    return memoryType;
  }

  public String getDisposition() {
    return disposition;
  }

  public double getTotalScore() {
    return totalScore;
  }

  public String getReasonCode() {
    return reasonCode;
  }

  public String getContentExcerpt() {
    return contentExcerpt;
  }

  public String getRecordedAt() {
    return recordedAt;
  }
}
