package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "tool_invocations")
public class ToolInvocationEntity extends InvocationEntity {
  @Column(name = "agent_id", length = 36, nullable = false)
  private String agentId;

  @Column(name = "tool_name", length = 80, nullable = false)
  private String toolName;

  @Column(name = "result", length = 2000)
  private String result;

  @Column(name = "error_message", length = 1000)
  private String errorMessage;

  @Column(name = "duration_ms")
  private Long durationMs;

  @Column(name = "tool_version")
  private Integer toolVersion;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "resource_version")
  private String resourceVersion;

  @Column(name = "model_call_id", length = 36)
  private String modelCallId;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "provider_tool_call_id")
  private String providerToolCallId;

  @Column(name = "request_ref", length = 64)
  private String requestRef;

  protected ToolInvocationEntity() {}

  public ToolInvocationEntity(
      String id, String runId, String time, String agentId, String toolName, Integer toolVersion) {
    this(id, runId, time, agentId, toolName, toolVersion, null, null, null);
  }

  public ToolInvocationEntity(
      String id,
      String runId,
      String time,
      String agentId,
      String toolName,
      Integer toolVersion,
      String modelCallId,
      String providerToolCallId,
      String requestRef) {
    super(id, runId, time);
    this.agentId = agentId;
    this.toolName = toolName;
    this.toolVersion = toolVersion;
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
}
