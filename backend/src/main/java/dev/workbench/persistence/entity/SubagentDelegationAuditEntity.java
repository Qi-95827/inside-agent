package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * InsideAgent 2.2 S09 子任务授权、输入输出摘要与父采纳状态审计记录。
 *
 * <p>仅保存脱敏有界摘要与结构化工具白名单，严禁使用 JPA LOB 注解或大文本列。
 */
@Entity
@Table(name = "subagent_delegation_audits")
public class SubagentDelegationAuditEntity {
  @Id
  @Column(name = "id", length = 64, nullable = false)
  private String id;

  @Column(name = "run_id", length = 64, nullable = false)
  private String runId;

  @Column(name = "subagent_ledger_id", length = 64)
  private String subagentLedgerId;

  @Column(name = "subagent_call_id", length = 128, nullable = false)
  private String subagentCallId;

  @Column(name = "parent_node_id", length = 128)
  private String parentNodeId;

  @Column(name = "granted_tools_json", length = 1024)
  private String grantedToolsJson;

  @Column(name = "input_excerpt", length = 512)
  private String inputExcerpt;

  @Column(name = "output_excerpt", length = 512)
  private String outputExcerpt;

  @Column(name = "parent_adoption_status", length = 32, nullable = false)
  private String parentAdoptionStatus;

  @Column(name = "parent_adoption_ref", length = 256)
  private String parentAdoptionRef;

  @Column(name = "recorded_at", length = 64, nullable = false)
  private String recordedAt;

  protected SubagentDelegationAuditEntity() {}

  public SubagentDelegationAuditEntity(
      String id,
      String runId,
      String subagentLedgerId,
      String subagentCallId,
      String parentNodeId,
      String grantedToolsJson,
      String inputExcerpt,
      String outputExcerpt,
      String parentAdoptionStatus,
      String parentAdoptionRef,
      String recordedAt) {
    this.id = id;
    this.runId = runId;
    this.subagentLedgerId = subagentLedgerId;
    this.subagentCallId = subagentCallId;
    this.parentNodeId = parentNodeId;
    this.grantedToolsJson = grantedToolsJson;
    this.inputExcerpt = inputExcerpt;
    this.outputExcerpt = outputExcerpt;
    this.parentAdoptionStatus = parentAdoptionStatus;
    this.parentAdoptionRef = parentAdoptionRef;
    this.recordedAt = recordedAt;
  }

  public String getId() {
    return id;
  }

  public String getRunId() {
    return runId;
  }

  public String getSubagentLedgerId() {
    return subagentLedgerId;
  }

  public String getSubagentCallId() {
    return subagentCallId;
  }

  public String getParentNodeId() {
    return parentNodeId;
  }

  public String getGrantedToolsJson() {
    return grantedToolsJson;
  }

  public String getInputExcerpt() {
    return inputExcerpt;
  }

  public String getOutputExcerpt() {
    return outputExcerpt;
  }

  public String getParentAdoptionStatus() {
    return parentAdoptionStatus;
  }

  public String getParentAdoptionRef() {
    return parentAdoptionRef;
  }

  public String getRecordedAt() {
    return recordedAt;
  }
}
