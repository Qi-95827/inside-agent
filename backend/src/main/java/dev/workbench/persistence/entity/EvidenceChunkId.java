package dev.workbench.persistence.entity;

import java.io.Serializable;
import java.util.Objects;

/** {@code evidence_chunks} 复合主键。 */
public class EvidenceChunkId implements Serializable {
  private String recordId;
  private int revision;
  private int partNo;

  public EvidenceChunkId() {}

  public EvidenceChunkId(String recordId, int revision, int partNo) {
    this.recordId = recordId;
    this.revision = revision;
    this.partNo = partNo;
  }

  @Override
  public boolean equals(Object o) {
    if (this == o) return true;
    if (!(o instanceof EvidenceChunkId other)) return false;
    return revision == other.revision
        && partNo == other.partNo
        && Objects.equals(recordId, other.recordId);
  }

  @Override
  public int hashCode() {
    return Objects.hash(recordId, revision, partNo);
  }
}
