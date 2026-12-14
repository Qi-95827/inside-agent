package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** 单次工具调用的入参、ToolGateway 安检明细与完整结果（脱敏后存储）。 */
@Entity
@Table(name = "tool_call_traces")
public class ToolCallTraceEntity {
  @Id
  @Column(name = "tool_call_id", length = 36, nullable = false)
  private String toolCallId;

  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "input_args_json")
  private String inputArgsJson;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "gateway_checks_json")
  private String gatewayChecksJson;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "full_result")
  private String fullResult;

  @Column(name = "result_truncated", nullable = false)
  private boolean resultTruncated;

  @Column(name = "created_at", length = 40, nullable = false)
  private String createdAt;

  @Column(name = "model_call_id", length = 36)
  private String modelCallId;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "provider_tool_call_id")
  private String providerToolCallId;

  @Column(name = "request_ref", length = 64)
  private String requestRef;

  protected ToolCallTraceEntity() {}

  public ToolCallTraceEntity(
      String toolCallId,
      String runId,
      String inputArgsJson,
      String gatewayChecksJson,
      String fullResult,
      boolean resultTruncated,
      String createdAt) {
    this(
        toolCallId,
        runId,
        inputArgsJson,
        gatewayChecksJson,
        fullResult,
        resultTruncated,
        createdAt,
        null,
        null,
        null);
  }

  public ToolCallTraceEntity(
      String toolCallId,
      String runId,
      String inputArgsJson,
      String gatewayChecksJson,
      String fullResult,
      boolean resultTruncated,
      String createdAt,
      String modelCallId,
      String providerToolCallId,
      String requestRef) {
    this.toolCallId = toolCallId;
    this.runId = runId;
    this.inputArgsJson = inputArgsJson;
    this.gatewayChecksJson = gatewayChecksJson;
    this.fullResult = fullResult;
    this.resultTruncated = resultTruncated;
    this.createdAt = createdAt;
    this.modelCallId = modelCallId;
    this.providerToolCallId = providerToolCallId;
    this.requestRef = requestRef;
  }

  public String getModelCallId() {
    return modelCallId;
  }

  public String getProviderToolCallId() {
    return providerToolCallId;
  }

  public String getRequestRef() {
    return requestRef;
  }

  public String getToolCallId() {
    return toolCallId;
  }

  public String getRunId() {
    return runId;
  }

  public String getInputArgsJson() {
    return inputArgsJson;
  }

  public String getGatewayChecksJson() {
    return gatewayChecksJson;
  }

  public String getFullResult() {
    return fullResult;
  }

  public boolean isResultTruncated() {
    return resultTruncated;
  }

  public String getCreatedAt() {
    return createdAt;
  }
}
