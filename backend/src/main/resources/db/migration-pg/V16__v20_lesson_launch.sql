CREATE TABLE IF NOT EXISTS lesson_launch (
  launch_id VARCHAR(36) PRIMARY KEY,
  owner_id VARCHAR(64) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  request_digest VARCHAR(64) NOT NULL,
  template_id VARCHAR(64) NOT NULL,
  template_version VARCHAR(32) NOT NULL,
  connection_id VARCHAR(36) NOT NULL,
  policy_digest VARCHAR(64) NOT NULL,
  max_rounds INT,
  max_tools INT,
  max_seconds INT,
  max_cost_micros BIGINT,
  locale VARCHAR(24) NOT NULL,
  workspace_id VARCHAR(36),
  run_id VARCHAR(36),
  status VARCHAR(32) NOT NULL,
  version INT NOT NULL DEFAULT 0,
  lease_until VARCHAR(40),
  failure_code VARCHAR(64),
  created_at VARCHAR(40) NOT NULL,
  updated_at VARCHAR(40) NOT NULL,
  CONSTRAINT uq_lesson_launch_owner_key UNIQUE (owner_id, idempotency_key),
  CONSTRAINT uq_lesson_launch_run UNIQUE (run_id)
);

CREATE INDEX IF NOT EXISTS idx_lesson_launch_status_lease
  ON lesson_launch(status, lease_until);
CREATE INDEX IF NOT EXISTS idx_lesson_launch_owner_created
  ON lesson_launch(owner_id, created_at, launch_id);
