-- Migration number: 0006 	2026-12-26T19:00:00.000Z
ALTER TABLE latest_tg_state ADD COLUMN pending_code_message_id INTEGER;
