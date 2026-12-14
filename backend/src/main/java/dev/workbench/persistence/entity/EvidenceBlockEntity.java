package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

/** A1 V25：证据记录内的结构化消息/载荷块元信息。 */
@Entity
@Table(name = "evidence_blocks")
@IdClass(EvidenceBlockId.class)
public class EvidenceBlockEntity {
  @Id
  @Column(name = "record_id", length = 64, nullable = false)
  private String recordId;

  @Id
  @Column(name = "revision", nullable = false)
  private int revision;

  @Id
  @Column(name = "block_id", length = 64, nullable = false)
  private String blockId;

  @Column(name = "message_index", nullable = false)
  private int messageIndex;

  @Column(name = "block_index", nullable = false)
  private int blockIndex;

  @Column(name = "role", length = 40)
  private String role;

  @Column(name = "block_kind", length = 40, nullable = false)
  private String blockKind;

  @Column(name = "request_ref", length = 64)
  private String requestRef;

  @JdbcTypeCode(SqlTypes.LONGVARCHAR)
  @Column(name = "provider_tool_call_id")
  private String providerToolCallId;

  @Column(name = "source_tool_call_id", length = 64)
  private String sourceToolCallId;

  @Column(name = "digest", length = 64)
  private String digest;

  @Column(name = "start_byte")
  private Long startByte;

  @Column(name = "end_byte")
  private Long endByte;

  @Column(name = "coverage", length = 40, nullable = false)
  private String coverage;

  protected EvidenceBlockEntity() {}

  public EvidenceBlockEntity(
      String recordId,
      int revision,
      String blockId,
      int messageIndex,
      int blockIndex,
      String role,
      String blockKind,
      String requestRef,
      String providerToolCallId,
      String sourceToolCallId,
      String digest,
      Long startByte,
      Long endByte,
      String coverage) {
    this.recordId = recordId;
    this.revision = revision;
    this.blockId = blockId;
    this.messageIndex = messageIndex;
    this.blockIndex = blockIndex;
    this.role = role;
    this.blockKind = blockKind;
    this.requestRef = requestRef;
    this.providerToolCallId = providerToolCallId;
    this.sourceToolCallId = sourceToolCallId;
    this.digest = digest;
    this.startByte = startByte;
    this.endByte = endByte;
    this.coverage = coverage;
  }

  public String getRecordId() {
    return recordId;
  }

  public int getRevision() {
    return revision;
  }

  public String getBlockId() {
    return blockId;
  }

  public int getMessageIndex() {
    return messageIndex;
  }

  public int getBlockIndex() {
    return blockIndex;
  }

  public String getRole() {
    return role;
  }

  public String getBlockKind() {
    return blockKind;
  }

  public String getRequestRef() {
    return requestRef;
  }

  public String getProviderToolCallId() {
    return providerToolCallId;
  }

  public String getSourceToolCallId() {
    return sourceToolCallId;
  }

  public String getDigest() {
    return digest;
  }

  public Long getStartByte() {
    return startByte;
  }

  public Long getEndByte() {
    return endByte;
  }

  public String getCoverage() {
    return coverage;
  }
}
