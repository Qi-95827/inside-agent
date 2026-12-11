package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** M4 只读子分队双账本：主窗估算减负与子分队真实 Token/费用并列留痕。 */
@Entity
@Table(name = "subagent_ledger_entries")
public class SubagentLedgerEntity {
  @Id
  @Column(name = "id", length = 36, nullable = false)
  private String id;

  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @Column(name = "parent_node_id", length = 36, nullable = false)
  private String parentNodeId;

  @Column(name = "subagent_call_id", length = 36, nullable = false)
  private String subagentCallId;

  @Column(name = "purpose", length = 255, nullable = false)
  private String purpose;

  @Column(name = "depth", nullable = false)
  private int depth;

  @Column(name = "tool_calls", nullable = false)
  private int toolCalls;

  @Column(name = "parent_saved_tokens_est")
  private Integer parentSavedTokensEst;

  @Column(name = "subagent_input_tokens")
  private Integer subagentInputTokens;

  @Column(name = "subagent_output_tokens")
  private Integer subagentOutputTokens;

  @Column(name = "subagent_cost_micros")
  private Long subagentCostMicros;

  @Column(name = "status", length = 32, nullable = false)
  private String status;

  @Column(name = "created_at", length = 40, nullable = false)
  private String createdAt;

  protected SubagentLedgerEntity() {}

  public SubagentLedgerEntity(
      String id,
      String runId,
      String parentNodeId,
      String subagentCallId,
      String purpose,
      int depth,
      int toolCalls,
      Integer parentSavedTokensEst,
      Integer subagentInputTokens,
      Integer subagentOutputTokens,
      Long subagentCostMicros,
      String status,
      String createdAt) {
    this.id = id;
    this.runId = runId;
    this.parentNodeId = parentNodeId;
    this.subagentCallId = subagentCallId;
    this.purpose = purpose;
    this.depth = depth;
    this.toolCalls = toolCalls;
    this.parentSavedTokensEst = parentSavedTokensEst;
    this.subagentInputTokens = subagentInputTokens;
    this.subagentOutputTokens = subagentOutputTokens;
    this.subagentCostMicros = subagentCostMicros;
    this.status = status;
    this.createdAt = createdAt;
  }

  /**
   * 迟到结算回补：只原地更新用量与真实费用，绝不覆盖已落库终态 status/createdAt。
   *
   * <p>由 {@code SubagentLedgerStore.reconcileUsage} 在事务内调用；同一 ledgerId 永不新增行。
   */
  public void reconcileUsage(
      int toolCalls,
      Integer parentSavedTokensEst,
      Integer subagentInputTokens,
      Integer subagentOutputTokens,
      Long subagentCostMicros) {
    this.toolCalls = toolCalls;
    this.parentSavedTokensEst = parentSavedTokensEst;
    this.subagentInputTokens = subagentInputTokens;
    this.subagentOutputTokens = subagentOutputTokens;
    this.subagentCostMicros = subagentCostMicros;
  }

  public String getId() {
    return id;
  }

  public String getRunId() {
    return runId;
  }

  public String getParentNodeId() {
    return parentNodeId;
  }

  public String getSubagentCallId() {
    return subagentCallId;
  }

  public String getPurpose() {
    return purpose;
  }

  public int getDepth() {
    return depth;
  }

  public int getToolCalls() {
    return toolCalls;
  }

  public Integer getParentSavedTokensEst() {
    return parentSavedTokensEst;
  }

  public Integer getSubagentInputTokens() {
    return subagentInputTokens;
  }

  public Integer getSubagentOutputTokens() {
    return subagentOutputTokens;
  }

  public Long getSubagentCostMicros() {
    return subagentCostMicros;
  }

  public String getStatus() {
    return status;
  }

  public String getCreatedAt() {
    return createdAt;
  }
}
