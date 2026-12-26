import { isConnectLocked, type ConnectGuardState } from './connectGuard';
import { addDays, addHours, type UtcTimestamp } from './utcTimestamp';

export const PENDING_REGISTRATION_TTL_HOURS = 24;
export const REGISTRATION_ROW_EXPIRY_DAYS = 15;
export const REGISTRATION_BAN_DAYS = 15;
export const MAX_FAILED_REGISTRATIONS = 3;
export const ACCOUNT_REPLACED_BANNED_BY = 'S' as const;
export const ACCOUNT_REPLACED_BAN_REASON = 'registered a new account' as const;
export const ACCOUNT_REPLACED_HISTORY_ENDED_BY = 'R' as const;

// Subset of latest_tg_state columns used by registration guard rules.
export interface RegistrationState {
	failed_registrations: number;
	banned_until: UtcTimestamp | null;
	user_created: boolean;
	pending_username: string | null;
	pending_code_hash: string | null;
	pending_step: string | null;
	pending_created_at: UtcTimestamp | null;
	updated_at: UtcTimestamp;
	ended_at: UtcTimestamp | null;
}

export type RegistrationStartEvent =
	| 'start_fresh'
	| 'confirmation_required'
	| 'banned'
	| 'connect_locked'
	| 'restart_after_pending_expiry'
	| 'resume_pending';

export interface RegistrationStartDecision {
	state: RegistrationState;
	shouldWrite: boolean;
	event: RegistrationStartEvent;
	blockedUntil?: UtcTimestamp;
}

export interface RegistrationStartLockedDecision {
	state: RegistrationState | null;
	shouldWrite: false;
	event: 'connect_locked';
	blockedUntil: UtcTimestamp;
}

export interface PreviousAccountBanUpdate {
	banned: 1;
	banned_by: typeof ACCOUNT_REPLACED_BANNED_BY;
	ban_reason: typeof ACCOUNT_REPLACED_BAN_REASON;
	banned_at: UtcTimestamp;
	tg_id: 0;
	history_ended_by: typeof ACCOUNT_REPLACED_HISTORY_ENDED_BY;
	history_ended_at: UtcTimestamp;
}

export type ConfirmRegistrationReplaceEvent = 'replace_account' | 'connect_locked' | 'not_registered';

export type ConfirmRegistrationReplaceDecision =
	| {
			event: 'replace_account';
			shouldWrite: true;
			replaceRow: true;
			state: RegistrationState;
			previousAccount: PreviousAccountBanUpdate;
	  }
	| {
			event: 'connect_locked';
			shouldWrite: false;
			replaceRow: false;
			state: RegistrationState | null;
			blockedUntil: UtcTimestamp;
	  }
	| {
			event: 'not_registered';
			shouldWrite: false;
			replaceRow: false;
			state: RegistrationState | null;
	  };

export type RegistrationNewCodeEvent =
	| 'banned'
	| 'no_pending_registration'
	| 'pending_expired'
	| 'failed_registration_recorded'
	| 'ban_applied';

export interface RegistrationNewCodeDecision {
	state: RegistrationState;
	shouldWrite: boolean;
	event: RegistrationNewCodeEvent;
}

function createFreshRegistrationState(now: UtcTimestamp): RegistrationState {
	return {
		failed_registrations: 0,
		banned_until: null,
		user_created: false,
		pending_username: null,
		pending_code_hash: null,
		pending_step: null,
		pending_created_at: null,
		updated_at: now,
		ended_at: null,
	};
}

function hasPendingRegistration(state: RegistrationState): boolean {
	return state.pending_step !== null || state.pending_created_at !== null;
}

function getActiveConnectLockoutUntil(
	state: RegistrationState | null,
	now: UtcTimestamp,
	connectGuard: ConnectGuardState | null,
): UtcTimestamp | null {
	if (!isConnectLocked(connectGuard, now) || connectGuard === null || connectGuard.locked_until === null) {
		return null;
	}

	if (state !== null && state.ended_at === null && !state.user_created && isRegistrationBanned(state, now) && state.banned_until !== null) {
		return state.banned_until > connectGuard.locked_until ? state.banned_until : connectGuard.locked_until;
	}

	return connectGuard.locked_until;
}

export function isRegistrationBanned(state: RegistrationState | null, now: UtcTimestamp): boolean {
	return state !== null && state.banned_until !== null && state.banned_until > now;
}

export function isRegistrationRowExpired(state: RegistrationState, now: UtcTimestamp): boolean {
	if (state.user_created || state.ended_at !== null) {
		return false;
	}
	return now >= addDays(state.updated_at, REGISTRATION_ROW_EXPIRY_DAYS);
}

export function isPendingRegistrationExpired(state: RegistrationState, now: UtcTimestamp): boolean {
	if (state.pending_created_at === null) {
		return false;
	}
	return now >= addHours(state.pending_created_at, PENDING_REGISTRATION_TTL_HOURS);
}

// Decides how to handle /register in strict priority order:
// 0. active /connect lockout -> reject with latest block date (lockout or active registration ban), do not write
// a. no row, ended row, or expired open row -> start fresh with zeroed counters
// b. account already created -> ask for confirmation before replacing the account, do not write
// c. banned (banned_until in the future) -> reject, do not write
// d. pending registration older than 24 h -> clear pending fields (keeping failed_registrations) and restart
// e. otherwise -> resume active pending registration (do not write), or start if no pending step is active
export function decideRegistrationStart(
	state: RegistrationState | null,
	now: UtcTimestamp,
	connectGuard?: null | undefined,
): RegistrationStartDecision;
export function decideRegistrationStart(
	state: RegistrationState,
	now: UtcTimestamp,
	connectGuard?: ConnectGuardState | null,
): RegistrationStartDecision;
export function decideRegistrationStart(
	state: RegistrationState | null,
	now: UtcTimestamp,
	connectGuard: ConnectGuardState | null,
): RegistrationStartDecision | RegistrationStartLockedDecision;
export function decideRegistrationStart(
	state: RegistrationState | null,
	now: UtcTimestamp,
	connectGuard: ConnectGuardState | null = null,
): RegistrationStartDecision | RegistrationStartLockedDecision {
	const blockedUntil = getActiveConnectLockoutUntil(state, now, connectGuard);
	if (blockedUntil !== null) {
		return {
			state,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil,
		};
	}

	if (state === null || state.ended_at !== null || isRegistrationRowExpired(state, now)) {
		return {
			state: createFreshRegistrationState(now),
			shouldWrite: true,
			event: 'start_fresh',
		};
	}

	if (state.user_created) {
		return {
			state,
			shouldWrite: false,
			event: 'confirmation_required',
		};
	}

	if (isRegistrationBanned(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'banned',
		};
	}

	if (hasPendingRegistration(state) && isPendingRegistrationExpired(state, now)) {
		return {
			state: {
				...state,
				pending_username: null,
				pending_code_hash: null,
				pending_step: null,
				pending_created_at: null,
				updated_at: now,
			},
			shouldWrite: true,
			event: 'restart_after_pending_expiry',
		};
	}

	if (hasPendingRegistration(state)) {
		return {
			state,
			shouldWrite: false,
			event: 'resume_pending',
		};
	}

	return {
		state: {
			...state,
			updated_at: now,
		},
		shouldWrite: true,
		event: 'start_fresh',
	};
}

// Applies the second confirmation when a connected user runs /register to replace their account.
// Refuses without writing while a /connect lockout is active or when there is no connected account row.
export function confirmRegistrationReplacement(
	state: RegistrationState | null,
	now: UtcTimestamp,
	connectGuard: ConnectGuardState | null = null,
): ConfirmRegistrationReplaceDecision {
	const blockedUntil = getActiveConnectLockoutUntil(state, now, connectGuard);
	if (blockedUntil !== null) {
		return {
			event: 'connect_locked',
			shouldWrite: false,
			replaceRow: false,
			state,
			blockedUntil,
		};
	}

	if (state === null || state.ended_at !== null || !state.user_created) {
		return {
			event: 'not_registered',
			shouldWrite: false,
			replaceRow: false,
			state,
		};
	}

	return {
		event: 'replace_account',
		shouldWrite: true,
		replaceRow: true,
		state: createFreshRegistrationState(now),
		previousAccount: {
			banned: 1,
			banned_by: ACCOUNT_REPLACED_BANNED_BY,
			ban_reason: ACCOUNT_REPLACED_BAN_REASON,
			banned_at: now,
			tg_id: 0,
			history_ended_by: ACCOUNT_REPLACED_HISTORY_ENDED_BY,
			history_ended_at: now,
		},
	};
}

// Applies /newcode during a pending registration (before "I saved it").
// Increments failed_registrations; on the 3rd failure, abandons the pending registration
// and applies a 15-day ban.
export function recordRegistrationNewCode(state: RegistrationState, now: UtcTimestamp): RegistrationNewCodeDecision {
	if (isRegistrationBanned(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'banned',
		};
	}

	if (state.user_created || state.ended_at !== null || isRegistrationRowExpired(state, now) || !hasPendingRegistration(state)) {
		return {
			state,
			shouldWrite: false,
			event: 'no_pending_registration',
		};
	}

	if (isPendingRegistrationExpired(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'pending_expired',
		};
	}

	const nextFailed = state.failed_registrations + 1;

	if (nextFailed >= MAX_FAILED_REGISTRATIONS) {
		return {
			state: {
				...state,
				failed_registrations: nextFailed,
				banned_until: addDays(now, REGISTRATION_BAN_DAYS),
				pending_username: null,
				pending_code_hash: null,
				pending_step: null,
				pending_created_at: null,
				updated_at: now,
			},
			shouldWrite: true,
			event: 'ban_applied',
		};
	}

	return {
		state: {
			...state,
			failed_registrations: nextFailed,
			updated_at: now,
		},
		shouldWrite: true,
		event: 'failed_registration_recorded',
	};
}
