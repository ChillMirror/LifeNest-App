-- Migration number: 0005 	 2026-12-26T17:27:00.000Z
DROP TABLE IF EXISTS connect_guard;
DROP TABLE IF EXISTS latest_tg_state;
DROP TABLE IF EXISTS reminders;
DROP TABLE IF EXISTS moods;
DROP TABLE IF EXISTS tg_id_history;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  tg_id INTEGER NOT NULL UNIQUE,
  username TEXT NOT NULL UNIQUE CHECK (length(username) BETWEEN 8 AND 24 AND username NOT GLOB '*[^a-z0-9]*'),
  recovery_code_hash TEXT NOT NULL,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  state TEXT,
  created_at INTEGER NOT NULL,
  alert_per_lockout INTEGER CHECK (alert_per_lockout IN (0, 1))
);

CREATE TABLE tg_id_history (
  id TEXT PRIMARY KEY,
  tg_id INTEGER NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE INDEX idx_tg_id_history_user ON tg_id_history(user_id);

CREATE TABLE moods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  cause TEXT,
  description TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_moods_user_date ON moods(user_id, created_at);

CREATE TABLE reminders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  local_time TEXT NOT NULL,
  fire_time INTEGER NOT NULL,
  last_sent_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_reminders_fire_time ON reminders(fire_time);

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
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_at INTEGER
);
CREATE UNIQUE INDEX idx_latest_tg_state_tg_id_open ON latest_tg_state(tg_id) WHERE ended_at IS NULL;
CREATE INDEX idx_latest_tg_state_tg_id_created_at ON latest_tg_state(tg_id, created_at);

CREATE TABLE connect_guard (
  tg_id INTEGER PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  stage INTEGER NOT NULL DEFAULT 0 CHECK (stage BETWEEN 0 AND 4),
  locked_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
