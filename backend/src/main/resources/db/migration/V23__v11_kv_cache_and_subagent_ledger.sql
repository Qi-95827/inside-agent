-- M4 V11：模型厂商缓存/本地前缀诊断列、H1 审批规则集摘要与只读 Subagent 双账本。
-- 所有新增分析列均可空，历史行保持 NULL；不改动既有迁移与既有业务列。
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_hit_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_miss_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS vendor_cache_write_tokens INT;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS cache_billing_source VARCHAR(32);
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS prefix_sha256 VARCHAR(64);
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS local_prefix_hit_ratio DOUBLE PRECISION;
ALTER TABLE model_invocations ADD COLUMN IF NOT EXISTS prefix_break_block_index INT;

-- 与审批决定同事务持久化当前 H1 规则集摘要，供工作线程按 approvalId 恢复后复验。
ALTER TABLE tool_approval_requests ADD COLUMN IF NOT EXISTS hook_rule_set_sha256 VARCHAR(64);

CREATE TABLE IF NOT EXISTS subagent_ledger_entries (
  id VARCHAR(36) PRIMARY KEY,
  run_id VARCHAR(36) NOT NULL,
  parent_node_id VARCHAR(36) NOT NULL,
  subagent_call_id VARCHAR(36) NOT NULL,
  purpose VARCHAR(255) NOT NULL,
  depth INT NOT NULL,
  tool_calls INT NOT NULL DEFAULT 0,
  parent_saved_tokens_est INT,
  subagent_input_tokens INT,
  subagent_output_tokens INT,
  subagent_cost_micros BIGINT,
  status VARCHAR(32) NOT NULL,
  created_at VARCHAR(40) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subagent_ledger_run
  ON subagent_ledger_entries(run_id, parent_node_id);
