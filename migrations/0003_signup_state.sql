-- Migration number: 0003 	 2026-12-23T12:08:40.790Z
CREATE TABLE latest_tg_state (
  id TEXT PRIMARY KEY,
  tg_id INTEGER NOT NULL,
  failed_registrations INTEGER NOT NULL DEFAULT 0 CHECK (failed_registrations >= 0),
  banned_until INTEGER,
  user_created INTEGER NOT NULL DEFAULT 0 CHECK (user_created IN (0, 1)),
  pending_username TEXT,
  pending_code_hash TEXT,
  pending_step TEXT,
  pending_created_at INTEGER,
  connect_attempts INTEGER NOT NULL DEFAULT 0,
  connect_stage INTEGER NOT NULL DEFAULT 0,
  connect_locked_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE UNIQUE INDEX idx_latest_tg_state_tg_id_open ON latest_tg_state(tg_id) WHERE ended_at IS NULL;
CREATE INDEX idx_latest_tg_state_tg_id_created_at ON latest_tg_state(tg_id, created_at);

ALTER TABLE tg_id_history ADD COLUMN ended_at INTEGER;

ALTER TABLE users ADD COLUMN alert_per_lockout INTEGER CHECK (alert_per_lockout IN (0, 1));
