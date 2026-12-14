package dev.workbench.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** A1 V25：已验证因果或派生边（禁止凭时间接近建立边）。 */
@Entity
@Table(name = "evidence_links")
public class EvidenceLinkEntity {
  @Id
  @Column(name = "link_id", length = 64, nullable = false)
  private String linkId;

  @Column(name = "run_id", length = 36, nullable = false)
  private String runId;

  @Column(name = "from_record_id", length = 64, nullable = false)
  private String fromRecordId;

  @Column(name = "from_revision", nullable = false)
  private int fromRevision;

  @Column(name = "from_block_id", length = 64)
  private String fromBlockId;

  @Column(name = "to_record_id", length = 64, nullable = false)
  private String toRecordId;

  @Column(name = "to_revision", nullable = false)
  private int toRevision;

  @Column(name = "to_block_id", length = 64)
  private String toBlockId;

  @Column(name = "kind", length = 40, nullable = false)
  private String kind;

  @Column(name = "basis_ref", length = 256, nullable = false)
  private String basisRef;

  @Column(name = "rule_version", length = 40, nullable = false)
  private String ruleVersion;

  @Column(name = "edge_key", length = 128, nullable = false, unique = true)
  private String edgeKey;

  protected EvidenceLinkEntity() {}

  public EvidenceLinkEntity(
      String linkId,
      String runId,
      String fromRecordId,
      int fromRevision,
      String fromBlockId,
      String toRecordId,
      int toRevision,
      String toBlockId,
      String kind,
      String basisRef,
      String ruleVersion,
      String edgeKey) {
    this.linkId = linkId;
    this.runId = runId;
    this.fromRecordId = fromRecordId;
    this.fromRevision = fromRevision;
    this.fromBlockId = fromBlockId;
    this.toRecordId = toRecordId;
    this.toRevision = toRevision;
    this.toBlockId = toBlockId;
    this.kind = kind;
    this.basisRef = basisRef;
    this.ruleVersion = ruleVersion;
    this.edgeKey = edgeKey;
  }

  public String getLinkId() {
    return linkId;
  }

  public String getRunId() {
    return runId;
  }

  public String getFromRecordId() {
    return fromRecordId;
  }

  public int getFromRevision() {
    return fromRevision;
  }

  public String getFromBlockId() {
    return fromBlockId;
  }

  public String getToRecordId() {
    return toRecordId;
  }

  public int getToRevision() {
    return toRevision;
  }

  public String getToBlockId() {
    return toBlockId;
  }

  public String getKind() {
    return kind;
  }

  public String getBasisRef() {
    return basisRef;
  }

  public String getRuleVersion() {
    return ruleVersion;
  }

  public String getEdgeKey() {
    return edgeKey;
  }
}
