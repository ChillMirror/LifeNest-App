import { addDays, addHours, addMinutes, type UtcTimestamp } from './utcTimestamp';

export type ConnectGuardStage = 0 | 1 | 2 | 3 | 4;

export const CONNECT_GUARD_FORGET_DAYS = 15;

// Failed attempts allowed from stage 0, 1, 2, 3 before triggering the next lockout.
export const CONNECT_ATTEMPT_THRESHOLDS: Record<0 | 1 | 2 | 3, number> = {
	0: 5,
	1: 3,
	2: 2,
	3: 2,
};

// Subset of connect_guard columns used by /connect guard rules.
export interface ConnectGuardState {
	attempts: number;
	stage: ConnectGuardStage;
	locked_until: UtcTimestamp | null;
	updated_at: UtcTimestamp;
}

export type ConnectCheckEvent = 'allowed' | 'locked';

export interface ConnectCheckDecision {
	state: ConnectGuardState | null;
	shouldWrite: false;
	event: ConnectCheckEvent;
}

export type ConnectFailureEvent = 'locked' | 'attempt_recorded' | 'lockout_applied';

export interface ConnectFailureDecision {
	state: ConnectGuardState;
	shouldWrite: boolean;
	event: ConnectFailureEvent;
}

export type ConnectSuccessEvent = 'locked' | 'reset' | 'no_change';

export interface ConnectSuccessDecision {
	state: ConnectGuardState | null;
	shouldWrite: boolean;
	event: ConnectSuccessEvent;
}

function computeLockoutUntil(now: UtcTimestamp, stage: 1 | 2 | 3 | 4): UtcTimestamp {
	switch (stage) {
		case 1:
			return addMinutes(now, 30);
		case 2:
			return addHours(now, 6);
		case 3:
			return addHours(now, 18);
		case 4:
			return addHours(now, 24);
	}
}

export function isConnectLocked(state: ConnectGuardState | null, now: UtcTimestamp): boolean {
	return state !== null && state.locked_until !== null && state.locked_until > now;
}

export function isConnectGuardForgotten(state: ConnectGuardState, now: UtcTimestamp): boolean {
	return now >= addDays(state.updated_at, CONNECT_GUARD_FORGET_DAYS);
}

export function checkConnectAttempt(state: ConnectGuardState | null, now: UtcTimestamp): ConnectCheckDecision {
	if (isConnectLocked(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'locked',
		};
	}

	return {
		state,
		shouldWrite: false,
		event: 'allowed',
	};
}

// Records a failed /connect attempt and applies escalating lockouts:
// 5 attempts -> 30 min (stage 1), 3 -> 6 h (stage 2), 2 -> 18 h (stage 3), 2 -> 24 h (stage 4).
// After stage 4 lockout ends, or after 15 days without updates, counters reset to stage 0 / attempts 0.
export function recordConnectFailure(state: ConnectGuardState | null, now: UtcTimestamp): ConnectFailureDecision {
	if (state !== null && isConnectLocked(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'locked',
		};
	}

	let effectiveStage: 0 | 1 | 2 | 3;
	let effectiveAttempts: number;

	if (state === null || isConnectGuardForgotten(state, now) || state.stage === 4) {
		effectiveStage = 0;
		effectiveAttempts = 0;
	} else {
		effectiveStage = state.stage;
		effectiveAttempts = state.attempts;
	}

	const nextAttempts = effectiveAttempts + 1;
	const threshold = CONNECT_ATTEMPT_THRESHOLDS[effectiveStage];

	if (nextAttempts >= threshold) {
		const nextStage = (effectiveStage + 1) as 1 | 2 | 3 | 4;
		return {
			state: {
				attempts: 0,
				stage: nextStage,
				locked_until: computeLockoutUntil(now, nextStage),
				updated_at: now,
			},
			shouldWrite: true,
			event: 'lockout_applied',
		};
	}

	return {
		state: {
			attempts: nextAttempts,
			stage: effectiveStage,
			locked_until: null,
			updated_at: now,
		},
		shouldWrite: true,
		event: 'attempt_recorded',
	};
}

// Resets /connect guard counters to zero after a successful /connect.
// Refuses without writing if a lockout is still active.
export function recordConnectSuccess(state: ConnectGuardState | null, now: UtcTimestamp): ConnectSuccessDecision {
	if (state !== null && isConnectLocked(state, now)) {
		return {
			state,
			shouldWrite: false,
			event: 'locked',
		};
	}

	if (state === null || (state.attempts === 0 && state.stage === 0 && state.locked_until === null)) {
		return {
			state,
			shouldWrite: false,
			event: 'no_change',
		};
	}

	return {
		state: {
			attempts: 0,
			stage: 0,
			locked_until: null,
			updated_at: now,
		},
		shouldWrite: true,
		event: 'reset',
	};
}
