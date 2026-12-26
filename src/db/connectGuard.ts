import type { ConnectGuardStage, ConnectGuardState } from '../lib/connectGuard';
import type { UtcTimestamp } from '../lib/utcTimestamp';

export interface ConnectGuardRow extends ConnectGuardState {
	tg_id: number;
	created_at: UtcTimestamp;
}

export interface ConnectGuardWriteDecision {
	state: ConnectGuardState | null;
	shouldWrite: boolean;
}

interface ConnectGuardDbRow {
	tg_id: number;
	attempts: number;
	stage: number;
	locked_until: number | null;
	created_at: number;
	updated_at: number;
}

function mapDbRow(row: ConnectGuardDbRow): ConnectGuardRow {
	return {
		tg_id: row.tg_id,
		attempts: row.attempts,
		stage: row.stage as ConnectGuardStage,
		locked_until: row.locked_until,
		created_at: row.created_at,
		updated_at: row.updated_at,
	};
}

export async function findConnectGuardByTgId(db: D1Database, tgId: number): Promise<ConnectGuardRow | null> {
	const row = await db
		.prepare('SELECT tg_id, attempts, stage, locked_until, created_at, updated_at FROM connect_guard WHERE tg_id = ?')
		.bind(tgId)
		.first<ConnectGuardDbRow>();

	return row ? mapDbRow(row) : null;
}

export async function saveConnectGuard(
	db: D1Database,
	tgId: number,
	decision: ConnectGuardWriteDecision,
	now: UtcTimestamp,
): Promise<ConnectGuardRow | null> {
	if (!decision.shouldWrite) {
		return null;
	}

	if (decision.state === null) {
		throw new Error('Cannot write connect_guard with null state when shouldWrite is true');
	}

	const row = await db
		.prepare(
			`INSERT INTO connect_guard (tg_id, attempts, stage, locked_until, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(tg_id) DO UPDATE SET
				attempts = excluded.attempts,
				stage = excluded.stage,
				locked_until = excluded.locked_until,
				updated_at = excluded.updated_at
			RETURNING tg_id, attempts, stage, locked_until, created_at, updated_at`,
		)
		.bind(tgId, decision.state.attempts, decision.state.stage, decision.state.locked_until, now, now)
		.first<ConnectGuardDbRow>();

	if (!row) {
		throw new Error('Failed to persist connect_guard row');
	}

	return mapDbRow(row);
}
