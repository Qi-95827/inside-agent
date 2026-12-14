package dev.workbench.persistence.entity;

import java.io.Serializable;
import java.util.Objects;

/** {@code evidence_blocks} 复合主键。 */
public class EvidenceBlockId implements Serializable {
  private String recordId;
  private int revision;
  private String blockId;

  public EvidenceBlockId() {}

  public EvidenceBlockId(String recordId, int revision, String blockId) {
    this.recordId = recordId;
    this.revision = revision;
    this.blockId = blockId;
  }

  @Override
  public boolean equals(Object o) {
    if (this == o) return true;
    if (!(o instanceof EvidenceBlockId other)) return false;
    return revision == other.revision
        && Objects.equals(recordId, other.recordId)
        && Objects.equals(blockId, other.blockId);
  }

  @Override
  public int hashCode() {
    return Objects.hash(recordId, revision, blockId);
  }
}
