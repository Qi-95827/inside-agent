package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

/** A1 V25：单条获准留存证据记录（不含大文本正文，正文存 {@code evidence_chunks}）。 */
@Entity
@Table(name = "evidence_records")
@IdClass(EvidenceRecordId.class)
public class EvidenceRecordEntity {
  @Id
  @Column(name = "record_id", length = 64, nullable = false)
  private String recordId;

  @Id
  @Column(name = "revision", nullable = false)
  private int revision;

  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @Column(name = "plan_version_id", length = 36)
  private String planVersionId;

  @Column(name = "node_id", length = 36)
  private String nodeId;

  @Column(name = "attempt_id", length = 36)
  private String attemptId;

  @Column(name = "agent_id", length = 36)
  private String agentId;

  @Column(name = "branch_id", length = 64)
  private String branchId;

  @Column(name = "source_kind", length = 40, nullable = false)
  private String sourceKind;

  @Column(name = "source_id", length = 64, nullable = false)
  private String sourceId;

  @Column(name = "dispatch_ordinal", nullable = false)
  private int dispatchOrdinal;

  @Column(name = "direction", length = 40, nullable = false)
  private String direction;

  @Column(name = "capture_state", length = 40, nullable = false)
  private String captureState;

  @Column(name = "format", length = 40, nullable = false)
  private String format;

  @Column(name = "representation", length = 40, nullable = false)
  private String representation;

  @Column(name = "mask_version", length = 40, nullable = false)
  private String maskVersion;

  @Column(name = "stored_bytes", nullable = false)
  private long storedBytes;

  @Column(name = "original_bytes")
  private Long originalBytes;

  @Column(name = "gap_code", length = 40)
  private String gapCode;

  @Column(name = "created_at", length = 40, nullable = false)
  private String createdAt;

  protected EvidenceRecordEntity() {}

  public EvidenceRecordEntity(
      String recordId,
      int revision,
      String runId,
      String planVersionId,
      String nodeId,
      String attemptId,
      String agentId,
      String branchId,
      String sourceKind,
      String sourceId,
      int dispatchOrdinal,
      String direction,
      String captureState,
      String format,
      String representation,
      String maskVersion,
      long storedBytes,
      Long originalBytes,
      String gapCode,
      String createdAt) {
    this.recordId = recordId;
    this.revision = revision;
    this.runId = runId;
    this.planVersionId = planVersionId;
    this.nodeId = nodeId;
    this.attemptId = attemptId;
    this.agentId = agentId;
    this.branchId = branchId;
    this.sourceKind = sourceKind;
    this.sourceId = sourceId;
    this.dispatchOrdinal = dispatchOrdinal;
    this.direction = direction;
    this.captureState = captureState;
    this.format = format;
    this.representation = representation;
    this.maskVersion = maskVersion;
    this.storedBytes = storedBytes;
    this.originalBytes = originalBytes;
    this.gapCode = gapCode;
    this.createdAt = createdAt;
  }

  public String getRecordId() {
    return recordId;
  }

  public int getRevision() {
    return revision;
  }

  public String getRunId() {
    return runId;
  }

  public String getPlanVersionId() {
    return planVersionId;
  }

  public String getNodeId() {
    return nodeId;
  }

  public String getAttemptId() {
    return attemptId;
  }

  public String getAgentId() {
    return agentId;
  }

  public String getBranchId() {
    return branchId;
  }

  public String getSourceKind() {
    return sourceKind;
  }

  public String getSourceId() {
    return sourceId;
  }

  public int getDispatchOrdinal() {
    return dispatchOrdinal;
  }

  public String getDirection() {
    return direction;
  }

  public String getCaptureState() {
    return captureState;
  }

  public String getFormat() {
    return format;
  }

  public String getRepresentation() {
    return representation;
  }

  public String getMaskVersion() {
    return maskVersion;
  }

  public long getStoredBytes() {
    return storedBytes;
  }

  public Long getOriginalBytes() {
    return originalBytes;
  }

  public String getGapCode() {
    return gapCode;
  }

  public String getCreatedAt() {
    return createdAt;
  }
}
