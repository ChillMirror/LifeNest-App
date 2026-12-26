import type { PreviousAccountBanUpdate, RegistrationState } from '../lib/registrationGuard';
import type { UtcTimestamp } from '../lib/utcTimestamp';
import { bindInsertLatestTgState, type LatestTgStateRow } from './latestTgState';
import { usernameExists } from './users';

export interface CreateAccountInput {
	tgId: number;
	current: LatestTgStateRow;
	username: string;
	recoveryCodeHash: string;
	alertPerLockout: 0 | 1;
	now: UtcTimestamp;
}

// Creates the account in one db.batch(): users row, tg_id_history row, and latest_tg_state updated in place
// (user_created = 1, banned_until empty, pending_* emptied).
// Returns 'username_taken' (nothing written) when the username was taken in the meantime.
export async function createAccountFromPending(db: D1Database, input: CreateAccountInput): Promise<'created' | 'username_taken'> {
	const { tgId, current, username, recoveryCodeHash, alertPerLockout, now } = input;
	const userId = crypto.randomUUID();

	const insertUser = db
		.prepare('INSERT INTO users (id, tg_id, username, recovery_code_hash, created_at, alert_per_lockout) VALUES (?, ?, ?, ?, ?, ?)')
		.bind(userId, tgId, username, recoveryCodeHash, now, alertPerLockout);

	const insertHistory = db
		.prepare('INSERT INTO tg_id_history (id, tg_id, user_id, created_at, ended_at, ended_by) VALUES (?, ?, ?, ?, NULL, NULL)')
		.bind(crypto.randomUUID(), tgId, userId, now);

	const updateState = db
		.prepare(
			`UPDATE latest_tg_state
			SET user_created = 1, banned_until = NULL, pending_username = NULL, pending_code_hash = NULL, pending_step = NULL, pending_created_at = NULL, pending_code_message_id = NULL, updated_at = ?
			WHERE id = ? AND tg_id = ? AND ended_at IS NULL`,
		)
		.bind(now, current.id, tgId);

	try {
		await db.batch([insertUser, insertHistory, updateState]);
	} catch (error) {
		if (await usernameExists(db, username)) {
			return 'username_taken';
		}
		throw error;
	}

	return 'created';
}

export interface ReplaceAccountInput {
	tgId: number;
	current: LatestTgStateRow;
	previousUserId: string;
	previousAccount: PreviousAccountBanUpdate;
	nextState: RegistrationState;
	now: UtcTimestamp;
}

// Replaces the connected account in one db.batch(): bans the previous account (and unlinks its tg_id),
// closes its tg_id_history row, closes its latest_tg_state row, and opens the new latest_tg_state row.
export async function replaceConnectedAccount(db: D1Database, input: ReplaceAccountInput): Promise<LatestTgStateRow> {
	const { tgId, current, previousUserId, previousAccount, nextState, now } = input;
	const newStateId = crypto.randomUUID();

	const banUser = db
		.prepare('UPDATE users SET banned = ?, banned_by = ?, ban_reason = ?, banned_at = ?, tg_id = ? WHERE id = ?')
		.bind(
			previousAccount.banned,
			previousAccount.banned_by,
			previousAccount.ban_reason,
			previousAccount.banned_at,
			previousAccount.tg_id,
			previousUserId,
		);

	const closeHistory = db
		.prepare('UPDATE tg_id_history SET ended_at = ?, ended_by = ? WHERE user_id = ? AND ended_at IS NULL')
		.bind(previousAccount.history_ended_at, previousAccount.history_ended_by, previousUserId);

	const closeState = db
		.prepare('UPDATE latest_tg_state SET ended_at = ? WHERE id = ? AND tg_id = ? AND ended_at IS NULL')
		.bind(now, current.id, tgId);

	const insertState = bindInsertLatestTgState(db, newStateId, tgId, nextState, now);

	// Close the old row before inserting so the partial unique index (tg_id WHERE ended_at IS NULL) allows the insert.
	await db.batch([banUser, closeHistory, closeState, insertState]);

	return {
		...nextState,
		id: newStateId,
		tg_id: tgId,
		created_at: now,
		updated_at: now,
		ended_at: null,
	};
}
