-- A1 V15（PostgreSQL）：InsideAgent 2.0 证据台账、结构块、UTF-8 分片、确定性因果边与阅读水位表。
-- 与 H2 V25 保持完全等价结构；正文使用 TEXT 而非 OID/@Lob。

CREATE TABLE IF NOT EXISTS evidence_records (
  record_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL,
  run_id VARCHAR(36) NOT NULL,
  plan_version_id VARCHAR(36),
  node_id VARCHAR(36),
  attempt_id VARCHAR(36),
  agent_id VARCHAR(36),
  branch_id VARCHAR(64),
  source_kind VARCHAR(40) NOT NULL,
  source_id VARCHAR(64) NOT NULL,
  dispatch_ordinal INT NOT NULL,
  direction VARCHAR(40) NOT NULL,
  capture_state VARCHAR(40) NOT NULL,
  format VARCHAR(40) NOT NULL,
  representation VARCHAR(40) NOT NULL,
  mask_version VARCHAR(40) NOT NULL,
  stored_bytes BIGINT NOT NULL,
  original_bytes BIGINT,
  gap_code VARCHAR(40),
  created_at VARCHAR(40) NOT NULL,
  PRIMARY KEY (record_id, revision),
  CONSTRAINT uq_evidence_records_source
    UNIQUE (run_id, source_kind, source_id, dispatch_ordinal, direction, revision)
);

CREATE INDEX IF NOT EXISTS idx_evidence_records_run_source
  ON evidence_records(run_id, source_kind, source_id);
CREATE INDEX IF NOT EXISTS idx_evidence_records_state_created
  ON evidence_records(capture_state, created_at);

CREATE TABLE IF NOT EXISTS evidence_blocks (
  record_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL,
  block_id VARCHAR(64) NOT NULL,
  message_index INT NOT NULL,
  block_index INT NOT NULL,
  role VARCHAR(40),
  block_kind VARCHAR(40) NOT NULL,
  request_ref VARCHAR(64),
  provider_tool_call_id TEXT,
  source_tool_call_id VARCHAR(64),
  digest VARCHAR(64),
  start_byte BIGINT,
  end_byte BIGINT,
  coverage VARCHAR(40) NOT NULL,
  PRIMARY KEY (record_id, revision, block_id),
  CONSTRAINT uq_evidence_blocks_pos
    UNIQUE (record_id, revision, message_index, block_index),
  CONSTRAINT fk_evidence_blocks_record
    FOREIGN KEY (record_id, revision) REFERENCES evidence_records(record_id, revision)
);

CREATE INDEX IF NOT EXISTS idx_evidence_blocks_src_tool
  ON evidence_blocks(source_tool_call_id, record_id, revision);
CREATE INDEX IF NOT EXISTS idx_evidence_blocks_req_ref
  ON evidence_blocks(request_ref, record_id, revision);

CREATE TABLE IF NOT EXISTS evidence_chunks (
  record_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL,
  part_no INT NOT NULL,
  start_byte BIGINT NOT NULL,
  byte_count INT NOT NULL,
  content TEXT NOT NULL,
  checksum VARCHAR(64) NOT NULL,
  PRIMARY KEY (record_id, revision, part_no),
  CONSTRAINT uq_evidence_chunks_start
    UNIQUE (record_id, revision, start_byte),
  CONSTRAINT fk_evidence_chunks_record
    FOREIGN KEY (record_id, revision) REFERENCES evidence_records(record_id, revision)
);

CREATE TABLE IF NOT EXISTS evidence_links (
  link_id VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(36) NOT NULL,
  from_record_id VARCHAR(64) NOT NULL,
  from_revision INT NOT NULL,
  from_block_id VARCHAR(64),
  to_record_id VARCHAR(64) NOT NULL,
  to_revision INT NOT NULL,
  to_block_id VARCHAR(64),
  kind VARCHAR(40) NOT NULL,
  basis_ref VARCHAR(256) NOT NULL,
  rule_version VARCHAR(40) NOT NULL,
  edge_key VARCHAR(128) NOT NULL,
  CONSTRAINT uq_evidence_links_edge_key UNIQUE (edge_key),
  CONSTRAINT fk_evidence_links_from
    FOREIGN KEY (from_record_id, from_revision) REFERENCES evidence_records(record_id, revision),
  CONSTRAINT fk_evidence_links_to
    FOREIGN KEY (to_record_id, to_revision) REFERENCES evidence_records(record_id, revision)
);

CREATE INDEX IF NOT EXISTS idx_evidence_links_from
  ON evidence_links(from_record_id, from_revision, from_block_id, kind);
CREATE INDEX IF NOT EXISTS idx_evidence_links_to
  ON evidence_links(to_record_id, to_revision, to_block_id, kind);
CREATE INDEX IF NOT EXISTS idx_evidence_links_run
  ON evidence_links(run_id);

CREATE TABLE IF NOT EXISTS reader_heads (
  run_id VARCHAR(36) PRIMARY KEY,
  evidence_version BIGINT NOT NULL CHECK (evidence_version >= 0),
  reserved_bytes BIGINT NOT NULL CHECK (reserved_bytes >= 0),
  published_bytes BIGINT NOT NULL CHECK (published_bytes >= 0),
  structure_bytes BIGINT NOT NULL CHECK (structure_bytes >= 0),
  updated_at VARCHAR(40) NOT NULL
);
