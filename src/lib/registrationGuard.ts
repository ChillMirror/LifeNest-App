import { addDays, addHours, type UtcTimestamp } from './utcTimestamp';

export const PENDING_REGISTRATION_TTL_HOURS = 24;
export const REGISTRATION_ROW_EXPIRY_DAYS = 15;
export const REGISTRATION_BAN_DAYS = 15;
export const MAX_FAILED_REGISTRATIONS = 3;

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
	| 'already_registered'
	| 'banned'
	| 'restart_after_pending_expiry'
	| 'resume_pending';

export interface RegistrationStartDecision {
	state: RegistrationState;
	shouldWrite: boolean;
	event: RegistrationStartEvent;
}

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
// a. no row, ended row, or expired open row -> start fresh with zeroed counters
// b. account already created -> inform user, do not write
// c. banned (banned_until in the future) -> reject, do not write
// d. pending registration older than 24 h -> clear pending fields (keeping failed_registrations) and restart
// e. otherwise -> resume active pending registration (do not write), or start if no pending step is active
export function decideRegistrationStart(state: RegistrationState | null, now: UtcTimestamp): RegistrationStartDecision {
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
			event: 'already_registered',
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
