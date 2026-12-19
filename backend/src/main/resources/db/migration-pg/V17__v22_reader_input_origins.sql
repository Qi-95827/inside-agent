-- InsideAgent 2.2 B 批来源元数据：仅存受控映射，不存正文，不改历史证据表。
CREATE TABLE reader_input_origins (
  origin_key VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(36) NOT NULL,
  record_id VARCHAR(64) NOT NULL,
  revision INT NOT NULL CHECK (revision > 0),
  block_id VARCHAR(64) NOT NULL,
  receiver_attempt_id VARCHAR(36) NOT NULL,
  dependency_node_id VARCHAR(36) NOT NULL,
  source_kind VARCHAR(24) NOT NULL,
  source_node_id VARCHAR(36) NOT NULL,
  source_execution_id VARCHAR(36) NOT NULL,
  input_ordinal INT NOT NULL CHECK (input_ordinal >= 0),
  field_kind VARCHAR(24) NOT NULL,
  receipt_key VARCHAR(128),
  relation_kind VARCHAR(24) NOT NULL,
  schema_version INT NOT NULL,
  CONSTRAINT fk_rio_target_block
    FOREIGN KEY (record_id, revision, block_id)
    REFERENCES evidence_blocks(record_id, revision, block_id) ON DELETE CASCADE
);
CREATE INDEX idx_rio_target
  ON reader_input_origins(run_id, record_id, revision, block_id);
CREATE INDEX idx_rio_receiver
  ON reader_input_origins(run_id, receiver_attempt_id, dependency_node_id);
