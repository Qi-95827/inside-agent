package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** A2 首课与教学启动幂等状态机账本（V26 / V16）。 */
@Entity
@Table(name = "lesson_launch")
public class LessonLaunchEntity {
  @Id
  @Column(name = "launch_id", length = 36, nullable = false)
  private String launchId;

  @Column(name = "owner_id", length = 64, nullable = false)
  private String ownerId;

  @Column(name = "idempotency_key", length = 128, nullable = false)
  private String idempotencyKey;

  @Column(name = "request_digest", length = 64, nullable = false)
  private String requestDigest;

  @Column(name = "template_id", length = 64, nullable = false)
  private String templateId;

  @Column(name = "template_version", length = 32, nullable = false)
  private String templateVersion;

  @Column(name = "connection_id", length = 36, nullable = false)
  private String connectionId;

  @Column(name = "policy_digest", length = 64, nullable = false)
  private String policyDigest;

  @Column(name = "max_rounds")
  private Integer maxRounds;

  @Column(name = "max_tools")
  private Integer maxTools;

  @Column(name = "max_seconds")
  private Integer maxSeconds;

  @Column(name = "max_cost_micros")
  private Long maxCostMicros;

  @Column(name = "locale", length = 24, nullable = false)
  private String locale;

  @Column(name = "workspace_id", length = 36)
  private String workspaceId;

  @Column(name = "run_id", length = 36)
  private String runId;

  @Column(name = "status", length = 32, nullable = false)
  private String status;

  @Column(name = "version", nullable = false)
  private int version;

  @Column(name = "lease_until", length = 40)
  private String leaseUntil;

  @Column(name = "failure_code", length = 64)
  private String failureCode;

  @Column(name = "created_at", length = 40, nullable = false)
  private String createdAt;

  @Column(name = "updated_at", length = 40, nullable = false)
  private String updatedAt;

  protected LessonLaunchEntity() {}

  public LessonLaunchEntity(
      String launchId,
      String ownerId,
      String idempotencyKey,
      String requestDigest,
      String templateId,
      String templateVersion,
      String connectionId,
      String policyDigest,
      Integer maxRounds,
      Integer maxTools,
      Integer maxSeconds,
      Long maxCostMicros,
      String locale,
      String workspaceId,
      String runId,
      String status,
      int version,
      String leaseUntil,
      String failureCode,
      String createdAt,
      String updatedAt) {
    this.launchId = launchId;
    this.ownerId = ownerId;
    this.idempotencyKey = idempotencyKey;
    this.requestDigest = requestDigest;
    this.templateId = templateId;
    this.templateVersion = templateVersion;
    this.connectionId = connectionId;
    this.policyDigest = policyDigest;
    this.maxRounds = maxRounds;
    this.maxTools = maxTools;
    this.maxSeconds = maxSeconds;
    this.maxCostMicros = maxCostMicros;
    this.locale = locale;
    this.workspaceId = workspaceId;
    this.runId = runId;
    this.status = status;
    this.version = version;
    this.leaseUntil = leaseUntil;
    this.failureCode = failureCode;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;
  }

  public String getLaunchId() {
    return launchId;
  }

  public String getOwnerId() {
    return ownerId;
  }

  public String getIdempotencyKey() {
    return idempotencyKey;
  }

  public String getRequestDigest() {
    return requestDigest;
  }

  public String getTemplateId() {
    return templateId;
  }

  public String getTemplateVersion() {
    return templateVersion;
  }

  public String getConnectionId() {
    return connectionId;
  }

  public String getPolicyDigest() {
    return policyDigest;
  }

  public Integer getMaxRounds() {
    return maxRounds;
  }

  public Integer getMaxTools() {
    return maxTools;
  }

  public Integer getMaxSeconds() {
    return maxSeconds;
  }

  public Long getMaxCostMicros() {
    return maxCostMicros;
  }

  public String getLocale() {
    return locale;
  }

  public String getWorkspaceId() {
    return workspaceId;
  }

  public String getRunId() {
    return runId;
  }

  public String getStatus() {
    return status;
  }

  public int getVersion() {
    return version;
  }

  public String getLeaseUntil() {
    return leaseUntil;
  }

  public String getFailureCode() {
    return failureCode;
  }

  public String getCreatedAt() {
    return createdAt;
  }

  public String getUpdatedAt() {
    return updatedAt;
  }
}
