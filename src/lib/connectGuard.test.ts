import { describe, expect, it } from 'vitest';
import {
	checkConnectAttempt,
	isConnectGuardForgotten,
	isConnectLocked,
	recordConnectFailure,
	recordConnectSuccess,
	type ConnectGuardState,
} from './connectGuard';
import { addDays, addHours, addMinutes, type UtcTimestamp } from './utcTimestamp';

const BASE_TIME = 20260601120000;

function failTimes(initial: ConnectGuardState | null, count: number, startTime: UtcTimestamp) {
	let state = initial;
	let time = startTime;
	let lastDecision = recordConnectFailure(state, time);
	state = lastDecision.state;

	for (let i = 1; i < count; i++) {
		time = addMinutes(time, 1);
		lastDecision = recordConnectFailure(state, time);
		state = lastDecision.state;
	}

	return { lastDecision, time };
}

describe('connectGuard escalation ladder (5 -> 3 -> 2 -> 2) and wrap-around to stage 0', () => {
	it('escalates through stages 1 (30m), 2 (6h), 3 (18h), 4 (24h), then restarts from stage 0', () => {
		// Stage 0 -> 1: 4 attempts recorded, 5th triggers 30 min lockout
		let state: ConnectGuardState | null = null;
		let now = BASE_TIME;

		for (let i = 1; i <= 4; i++) {
			const res = recordConnectFailure(state, now);
			expect(res.event).toBe('attempt_recorded');
			expect(res.shouldWrite).toBe(true);
			expect(res.state).toEqual({ attempts: i, stage: 0, locked_until: null, updated_at: now });
			state = res.state;
			now = addMinutes(now, 1);
		}

		const lock1 = recordConnectFailure(state, now);
		expect(lock1.event).toBe('lockout_applied');
		expect(lock1.shouldWrite).toBe(true);
		expect(lock1.state).toEqual({
			attempts: 0,
			stage: 1,
			locked_until: addMinutes(now, 30),
			updated_at: now,
		});

		// During stage 1 lockout: refused without writing
		const duringLock1 = recordConnectFailure(lock1.state, addMinutes(now, 29));
		expect(duringLock1.event).toBe('locked');
		expect(duringLock1.shouldWrite).toBe(false);
		expect(duringLock1.state).toBe(lock1.state);

		// Stage 1 -> 2: after 30 min, 2 attempts recorded, 3rd triggers 6 h lockout
		now = addMinutes(now, 30);
		const stage2 = failTimes(lock1.state, 3, now);
		expect(stage2.lastDecision.event).toBe('lockout_applied');
		expect(stage2.lastDecision.shouldWrite).toBe(true);
		expect(stage2.lastDecision.state).toEqual({
			attempts: 0,
			stage: 2,
			locked_until: addHours(stage2.time, 6),
			updated_at: stage2.time,
		});

		// Stage 2 -> 3: after 6 h, 1 attempt recorded, 2nd triggers 18 h lockout
		now = addHours(stage2.time, 6);
		const stage3 = failTimes(stage2.lastDecision.state, 2, now);
		expect(stage3.lastDecision.event).toBe('lockout_applied');
		expect(stage3.lastDecision.shouldWrite).toBe(true);
		expect(stage3.lastDecision.state).toEqual({
			attempts: 0,
			stage: 3,
			locked_until: addHours(stage3.time, 18),
			updated_at: stage3.time,
		});

		// Stage 3 -> 4: after 18 h, 1 attempt recorded, 2nd triggers 24 h lockout
		now = addHours(stage3.time, 18);
		const stage4 = failTimes(stage3.lastDecision.state, 2, now);
		expect(stage4.lastDecision.event).toBe('lockout_applied');
		expect(stage4.lastDecision.shouldWrite).toBe(true);
		expect(stage4.lastDecision.state).toEqual({
			attempts: 0,
			stage: 4,
			locked_until: addHours(stage4.time, 24),
			updated_at: stage4.time,
		});

		// During stage 4 lockout: refused without writing
		const duringLock4 = recordConnectFailure(stage4.lastDecision.state, addHours(stage4.time, 23));
		expect(duringLock4.event).toBe('locked');
		expect(duringLock4.shouldWrite).toBe(false);
		expect(duringLock4.state).toBe(stage4.lastDecision.state);

		// After stage 4 lockout ends: restarts from stage 0 with attempts 0 -> 1st failure sets stage 0, attempts 1
		const afterLock4Time = addHours(stage4.time, 24);
		const restarted = recordConnectFailure(stage4.lastDecision.state, afterLock4Time);
		expect(restarted.event).toBe('attempt_recorded');
		expect(restarted.shouldWrite).toBe(true);
		expect(restarted.state).toEqual({
			attempts: 1,
			stage: 0,
			locked_until: null,
			updated_at: afterLock4Time,
		});

		// 4 more failures trigger stage 1 again (5 total from stage 0)
		const relock = failTimes(restarted.state, 4, addMinutes(afterLock4Time, 1));
		expect(relock.lastDecision.event).toBe('lockout_applied');
		expect(relock.lastDecision.state.stage).toBe(1);
		expect(relock.lastDecision.state.locked_until).toBe(addMinutes(relock.time, 30));
	});
});

describe('connectGuard 15-day forget rule', () => {
	it('treats counters as zero once updated_at is 15 days old or more', () => {
		const state: ConnectGuardState = {
			attempts: 1,
			stage: 3,
			locked_until: null,
			updated_at: BASE_TIME,
		};

		// Just before 15 days: still at stage 3, so 1 failure triggers stage 4 lockout
		const beforeForget = addMinutes(addDays(BASE_TIME, 15), -1);
		expect(isConnectGuardForgotten(state, beforeForget)).toBe(false);
		const stillStage3 = recordConnectFailure(state, beforeForget);
		expect(stillStage3.event).toBe('lockout_applied');
		expect(stillStage3.state.stage).toBe(4);

		// At exactly 15 days: forgotten -> treated as stage 0, attempts 0 -> 1st failure records stage 0, attempts 1
		const atForget = addDays(BASE_TIME, 15);
		expect(isConnectGuardForgotten(state, atForget)).toBe(true);
		const forgotten = recordConnectFailure(state, atForget);
		expect(forgotten.event).toBe('attempt_recorded');
		expect(forgotten.shouldWrite).toBe(true);
		expect(forgotten.state).toEqual({
			attempts: 1,
			stage: 0,
			locked_until: null,
			updated_at: atForget,
		});
	});
});

describe('checkConnectAttempt and recordConnectSuccess', () => {
	it('checks lockout status without ever writing', () => {
		const lockedState: ConnectGuardState = {
			attempts: 0,
			stage: 1,
			locked_until: addMinutes(BASE_TIME, 30),
			updated_at: BASE_TIME,
		};

		expect(isConnectLocked(null, BASE_TIME)).toBe(false);
		expect(checkConnectAttempt(null, BASE_TIME)).toEqual({ state: null, shouldWrite: false, event: 'allowed' });
		expect(checkConnectAttempt(lockedState, addMinutes(BASE_TIME, 10))).toEqual({
			state: lockedState,
			shouldWrite: false,
			event: 'locked',
		});
		expect(checkConnectAttempt(lockedState, addMinutes(BASE_TIME, 30))).toEqual({
			state: lockedState,
			shouldWrite: false,
			event: 'allowed',
		});
	});

	it('refuses a successful /connect during an active lockout without writing', () => {
		const lockedState: ConnectGuardState = {
			attempts: 0,
			stage: 2,
			locked_until: addHours(BASE_TIME, 6),
			updated_at: BASE_TIME,
		};
		const decision = recordConnectSuccess(lockedState, addHours(BASE_TIME, 2));
		expect(decision).toEqual({
			state: lockedState,
			shouldWrite: false,
			event: 'locked',
		});
	});

	it('resets counters to zero on a successful /connect when counters are non-zero', () => {
		const dirtyState: ConnectGuardState = {
			attempts: 2,
			stage: 1,
			locked_until: addMinutes(BASE_TIME, -5),
			updated_at: addHours(BASE_TIME, -1),
		};
		const decision = recordConnectSuccess(dirtyState, BASE_TIME);
		expect(decision).toEqual({
			state: {
				attempts: 0,
				stage: 0,
				locked_until: null,
				updated_at: BASE_TIME,
			},
			shouldWrite: true,
			event: 'reset',
		});
	});

	it('does not write on a successful /connect when there is no row or counters are already clean', () => {
		expect(recordConnectSuccess(null, BASE_TIME)).toEqual({
			state: null,
			shouldWrite: false,
			event: 'no_change',
		});

		const cleanState: ConnectGuardState = {
			attempts: 0,
			stage: 0,
			locked_until: null,
			updated_at: addHours(BASE_TIME, -1),
		};
		expect(recordConnectSuccess(cleanState, BASE_TIME)).toEqual({
			state: cleanState,
			shouldWrite: false,
			event: 'no_change',
		});
	});
});
