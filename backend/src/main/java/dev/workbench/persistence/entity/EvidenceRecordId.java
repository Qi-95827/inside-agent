package dev.workbench.persistence.entity;

import java.io.Serializable;
import java.util.Objects;

/** {@code evidence_records} 复合主键。 */
public class EvidenceRecordId implements Serializable {
  private String recordId;
  private int revision;

  public EvidenceRecordId() {}

  public EvidenceRecordId(String recordId, int revision) {
    this.recordId = recordId;
    this.revision = revision;
  }

  @Override
  public boolean equals(Object o) {
    if (this == o) return true;
    if (!(o instanceof EvidenceRecordId other)) return false;
    return revision == other.revision && Objects.equals(recordId, other.recordId);
  }

  @Override
  public int hashCode() {
    return Objects.hash(recordId, revision);
  }
}
