import { isRegistrationRowExpired, type RegistrationState } from '../lib/registrationGuard';
import type { UtcTimestamp } from '../lib/utcTimestamp';

export interface LatestTgStateRow extends RegistrationState {
	id: string;
	tg_id: number;
	created_at: UtcTimestamp;
}

export interface RegistrationWriteDecision {
	state: RegistrationState | null;
	shouldWrite: boolean;
}

interface LatestTgStateDbRow {
	id: string;
	tg_id: number;
	failed_registrations: number;
	banned_until: number | null;
	user_created: number;
	pending_username: string | null;
	pending_code_hash: string | null;
	pending_step: string | null;
	pending_created_at: number | null;
	pending_code_message_id: number | null;
	created_at: number;
	updated_at: number;
	ended_at: number | null;
}

function mapDbRow(row: LatestTgStateDbRow): LatestTgStateRow {
	return {
		id: row.id,
		tg_id: row.tg_id,
		failed_registrations: row.failed_registrations,
		banned_until: row.banned_until,
		user_created: row.user_created === 1,
		pending_username: row.pending_username,
		pending_code_hash: row.pending_code_hash,
		pending_step: row.pending_step,
		pending_created_at: row.pending_created_at,
		pending_code_message_id: row.pending_code_message_id,
		created_at: row.created_at,
		updated_at: row.updated_at,
		ended_at: row.ended_at,
	};
}

export const INSERT_LATEST_TG_STATE_SQL = `INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, pending_code_message_id, created_at, updated_at, ended_at)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

export function bindInsertLatestTgState(
	db: D1Database,
	id: string,
	tgId: number,
	state: RegistrationState,
	now: UtcTimestamp,
): D1PreparedStatement {
	return db
		.prepare(INSERT_LATEST_TG_STATE_SQL)
		.bind(
			id,
			tgId,
			state.failed_registrations,
			state.banned_until,
			state.user_created ? 1 : 0,
			state.pending_username,
			state.pending_code_hash,
			state.pending_step,
			state.pending_created_at,
			state.pending_code_message_id,
			now,
			now,
			state.ended_at,
		);
}

export async function findOpenLatestTgStateByTgId(db: D1Database, tgId: number): Promise<LatestTgStateRow | null> {
	const row = await db
		.prepare(
			`SELECT id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, pending_code_message_id, created_at, updated_at, ended_at
			FROM latest_tg_state
			WHERE tg_id = ? AND ended_at IS NULL`,
		)
		.bind(tgId)
		.first<LatestTgStateDbRow>();

	return row ? mapDbRow(row) : null;
}

export async function replaceExpiredLatestTgState(
	db: D1Database,
	tgId: number,
	expiredRowId: string,
	nextState: RegistrationState,
	now: UtcTimestamp,
): Promise<LatestTgStateRow> {
	const newId = crypto.randomUUID();

	const closeStmt = db
		.prepare('UPDATE latest_tg_state SET ended_at = ? WHERE id = ? AND tg_id = ? AND ended_at IS NULL')
		.bind(now, expiredRowId, tgId);

	const insertStmt = bindInsertLatestTgState(db, newId, tgId, nextState, now);

	// Close the expired row first so the partial unique index (tg_id WHERE ended_at IS NULL) allows the insert.
	await db.batch([closeStmt, insertStmt]);

	return {
		...nextState,
		id: newId,
		tg_id: tgId,
		created_at: now,
		updated_at: now,
		ended_at: null,
	};
}

export async function saveLatestTgState(
	db: D1Database,
	tgId: number,
	current: LatestTgStateRow | null,
	decision: RegistrationWriteDecision,
	now: UtcTimestamp,
): Promise<LatestTgStateRow | null> {
	if (!decision.shouldWrite) {
		return current;
	}

	const next = decision.state;
	if (next === null) {
		throw new Error('Cannot write latest_tg_state with null state when shouldWrite is true');
	}

	if (current === null || current.ended_at !== null) {
		const id = crypto.randomUUID();
		await bindInsertLatestTgState(db, id, tgId, next, now).run();

		return {
			...next,
			id,
			tg_id: tgId,
			created_at: now,
			updated_at: now,
		};
	}

	if (isRegistrationRowExpired(current, now)) {
		return replaceExpiredLatestTgState(db, tgId, current.id, next, now);
	}

	await db
		.prepare(
			`UPDATE latest_tg_state
			SET failed_registrations = ?, banned_until = ?, user_created = ?, pending_username = ?, pending_code_hash = ?, pending_step = ?, pending_created_at = ?, pending_code_message_id = ?, updated_at = ?, ended_at = ?
			WHERE id = ? AND tg_id = ? AND ended_at IS NULL`,
		)
		.bind(
			next.failed_registrations,
			next.banned_until,
			next.user_created ? 1 : 0,
			next.pending_username,
			next.pending_code_hash,
			next.pending_step,
			next.pending_created_at,
			next.pending_code_message_id,
			now,
			next.ended_at,
			current.id,
			tgId,
		)
		.run();

	return {
		...next,
		id: current.id,
		tg_id: tgId,
		created_at: current.created_at,
		updated_at: now,
	};
}
