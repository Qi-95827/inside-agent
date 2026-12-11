-- M3：运行期知识库向量检索授权；历史任务默认 FALSE，保持零隐式向量外呼。
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS runtime_rag_enabled BOOLEAN DEFAULT FALSE NOT NULL;
