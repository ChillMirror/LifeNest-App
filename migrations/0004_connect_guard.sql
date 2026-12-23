-- Migration number: 0004 	 2026-12-23T15:46:46.000Z
CREATE TABLE connect_guard (
  tg_id INTEGER PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 4),
  locked_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

ALTER TABLE latest_tg_state DROP COLUMN connect_attempts;
ALTER TABLE latest_tg_state DROP COLUMN connect_stage;
ALTER TABLE latest_tg_state DROP COLUMN connect_locked_until;
