-- InsideAgent 2.2：机制级只读审计事实表（S07 记忆召回候选/淘汰 + S09 子任务授权与摘要审计）。
-- 所有文本摘要字段均为有界 VARCHAR（经脱敏与 UTF-8 码点截断），严禁使用 LOB/TEXT 大对象。

CREATE TABLE run_memory_audit_candidates (
  id VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(64) NOT NULL,
  agent_id VARCHAR(128),
  memory_id VARCHAR(64) NOT NULL,
  memory_version INT NOT NULL,
  memory_type VARCHAR(32),
  disposition VARCHAR(32) NOT NULL,
  total_score DOUBLE PRECISION NOT NULL,
  reason_code VARCHAR(128),
  content_excerpt VARCHAR(512),
  recorded_at VARCHAR(64) NOT NULL
);

CREATE INDEX idx_run_mem_audit_run
  ON run_memory_audit_candidates (run_id, disposition, total_score DESC);

CREATE TABLE subagent_delegation_audits (
  id VARCHAR(64) PRIMARY KEY,
  run_id VARCHAR(64) NOT NULL,
  subagent_ledger_id VARCHAR(64),
  subagent_call_id VARCHAR(128) NOT NULL,
  parent_node_id VARCHAR(128),
  granted_tools_json VARCHAR(1024),
  input_excerpt VARCHAR(512),
  output_excerpt VARCHAR(512),
  parent_adoption_status VARCHAR(32) NOT NULL,
  parent_adoption_ref VARCHAR(256),
  recorded_at VARCHAR(64) NOT NULL
);

CREATE INDEX idx_subagent_audit_run
  ON subagent_delegation_audits (run_id, subagent_call_id);
