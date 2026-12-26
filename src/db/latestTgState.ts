import { isRegistrationRowExpired, type RegistrationState } from '../lib/registrationGuard';
import type { UtcTimestamp } from '../lib/utcTimestamp';

export interface LatestTgStateRow extends RegistrationState {
	id: string;
	tg_id: number;
	created_at: UtcTimestamp;
}

export interface RegistrationWriteDecision {
	state: RegistrationState;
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
		created_at: row.created_at,
		updated_at: row.updated_at,
		ended_at: row.ended_at,
	};
}

export async function findOpenLatestTgStateByTgId(db: D1Database, tgId: number): Promise<LatestTgStateRow | null> {
	const row = await db
		.prepare(
			`SELECT id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at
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

	const insertStmt = db
		.prepare(
			`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
		)
		.bind(
			newId,
			tgId,
			nextState.failed_registrations,
			nextState.banned_until,
			nextState.user_created ? 1 : 0,
			nextState.pending_username,
			nextState.pending_code_hash,
			nextState.pending_step,
			nextState.pending_created_at,
			now,
			now,
		);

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

	if (current === null || current.ended_at !== null) {
		const id = crypto.randomUUID();
		await db
			.prepare(
				`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
				VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			)
			.bind(
				id,
				tgId,
				next.failed_registrations,
				next.banned_until,
				next.user_created ? 1 : 0,
				next.pending_username,
				next.pending_code_hash,
				next.pending_step,
				next.pending_created_at,
				now,
				now,
				next.ended_at,
			)
			.run();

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
			SET failed_registrations = ?, banned_until = ?, user_created = ?, pending_username = ?, pending_code_hash = ?, pending_step = ?, pending_created_at = ?, updated_at = ?, ended_at = ?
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
