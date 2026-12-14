-- A1 V24：工具调用两表追加可空关联身份列，支撑 Q -> T -> B 反查链路。
-- 所有新增列均可空，禁止对 provider_tool_call_id 建全局唯一约束；保留 id 与 tool_call_id 原主键。

ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS model_call_id VARCHAR(36);
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS provider_tool_call_id TEXT;
ALTER TABLE tool_invocations ADD COLUMN IF NOT EXISTS request_ref VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_tool_invocations_model_req
  ON tool_invocations(model_call_id, request_ref);
CREATE INDEX IF NOT EXISTS idx_tool_invocations_request_ref
  ON tool_invocations(request_ref);

ALTER TABLE tool_call_traces ADD COLUMN IF NOT EXISTS model_call_id VARCHAR(36);
ALTER TABLE tool_call_traces ADD COLUMN IF NOT EXISTS provider_tool_call_id TEXT;
ALTER TABLE tool_call_traces ADD COLUMN IF NOT EXISTS request_ref VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_tool_call_traces_model_req
  ON tool_call_traces(model_call_id, request_ref);
CREATE INDEX IF NOT EXISTS idx_tool_call_traces_request_ref
  ON tool_call_traces(request_ref);
