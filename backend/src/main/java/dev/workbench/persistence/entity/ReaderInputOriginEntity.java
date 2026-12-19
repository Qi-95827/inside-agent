package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * InsideAgent 2.2 B 批：受信输入来源映射的只读元数据行。
 *
 * <p>只保存定位键和来源身份，不保存正文；生命周期由 evidence_blocks 外键级联清理。只有 {@code teaching.capture-origins=true}
 * 时，Scheduler 构造的来由提示才会经 ControlledModel 在接收尝试的 真实 USER 输入块上定位并由 EvidenceLedgerService
 * 落库；旧运行和关闭开关的运行没有这些行， 读取侧必须把「未采集/未绑定」与「确有来源」分开说明。
 */
@Entity
@Table(name = "reader_input_origins")
public class ReaderInputOriginEntity {
  @Id
  @Column(name = "origin_key", length = 64, nullable = false)
  private String originKey;

  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @Column(name = "record_id", length = 64, nullable = false)
  private String recordId;

  @Column(name = "revision", nullable = false)
  private int revision;

  @Column(name = "block_id", length = 64, nullable = false)
  private String blockId;

  @Column(name = "receiver_attempt_id", length = 36, nullable = false)
  private String receiverAttemptId;

  @Column(name = "dependency_node_id", length = 36, nullable = false)
  private String dependencyNodeId;

  @Column(name = "source_kind", length = 24, nullable = false)
  private String sourceKind;

  @Column(name = "source_node_id", length = 36, nullable = false)
  private String sourceNodeId;

  @Column(name = "source_execution_id", length = 36, nullable = false)
  private String sourceExecutionId;

  @Column(name = "input_ordinal", nullable = false)
  private int inputOrdinal;

  @Column(name = "field_kind", length = 24, nullable = false)
  private String fieldKind;

  @Column(name = "receipt_key", length = 128)
  private String receiptKey;

  @Column(name = "relation_kind", length = 24, nullable = false)
  private String relationKind;

  @Column(name = "schema_version", nullable = false)
  private int schemaVersion;

  protected ReaderInputOriginEntity() {}

  public ReaderInputOriginEntity(
      String originKey,
      String runId,
      String recordId,
      int revision,
      String blockId,
      String receiverAttemptId,
      String dependencyNodeId,
      String sourceKind,
      String sourceNodeId,
      String sourceExecutionId,
      int inputOrdinal,
      String fieldKind,
      String receiptKey,
      String relationKind,
      int schemaVersion) {
    this.originKey = originKey;
    this.runId = runId;
    this.recordId = recordId;
    this.revision = revision;
    this.blockId = blockId;
    this.receiverAttemptId = receiverAttemptId;
    this.dependencyNodeId = dependencyNodeId;
    this.sourceKind = sourceKind;
    this.sourceNodeId = sourceNodeId;
    this.sourceExecutionId = sourceExecutionId;
    this.inputOrdinal = inputOrdinal;
    this.fieldKind = fieldKind;
    this.receiptKey = receiptKey;
    this.relationKind = relationKind;
    this.schemaVersion = schemaVersion;
  }

  public String getOriginKey() {
    return originKey;
  }

  public String getRunId() {
    return runId;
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

  public String getReceiverAttemptId() {
    return receiverAttemptId;
  }

  public String getDependencyNodeId() {
    return dependencyNodeId;
  }

  public String getSourceKind() {
    return sourceKind;
  }

  public String getSourceNodeId() {
    return sourceNodeId;
  }

  public String getSourceExecutionId() {
    return sourceExecutionId;
  }

  public int getInputOrdinal() {
    return inputOrdinal;
  }

  public String getFieldKind() {
    return fieldKind;
  }

  public String getReceiptKey() {
    return receiptKey;
  }

  public String getRelationKind() {
    return relationKind;
  }

  public int getSchemaVersion() {
    return schemaVersion;
  }
}
