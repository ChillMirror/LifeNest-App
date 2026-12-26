import { describe, expect, it } from 'vitest';
import type { ConnectGuardState } from './connectGuard';
import {
	confirmRegistrationReplacement,
	decideRegistrationStart,
	isPendingRegistrationExpired,
	isRegistrationBanned,
	isRegistrationRowExpired,
	recordRegistrationNewCode,
	type RegistrationStartDecision,
	type RegistrationStartUnlockedDecision,
	type RegistrationState,
} from './registrationGuard';
import { addDays, addHours, addMinutes } from './utcTimestamp';

const BASE_TIME = 20260601120000;

function makeState(overrides: Partial<RegistrationState> = {}): RegistrationState {
	return {
		failed_registrations: 0,
		banned_until: null,
		user_created: false,
		pending_username: null,
		pending_code_hash: null,
		pending_step: null,
		pending_created_at: null,
		pending_code_message_id: null,
		updated_at: BASE_TIME,
		ended_at: null,
		...overrides,
	};
}

// decideRegistrationStart returns a union: narrow it when the test expects no /connect lockout.
function notLocked(decision: RegistrationStartDecision): RegistrationStartUnlockedDecision {
	if (decision.event === 'connect_locked') {
		throw new Error('Expected a decision that is not a /connect lockout');
	}
	return decision;
}

function makeConnectGuard(overrides: Partial<ConnectGuardState> = {}): ConnectGuardState {
	return {
		attempts: 0,
		stage: 1,
		locked_until: addMinutes(BASE_TIME, 30),
		updated_at: BASE_TIME,
		...overrides,
	};
}

describe('registration predicates', () => {
	it('never expires a row with user_created = true', () => {
		const state = makeState({ user_created: true, updated_at: BASE_TIME });
		expect(isRegistrationRowExpired(state, addDays(BASE_TIME, 365))).toBe(false);
	});

	it('expires an open non-created row at 15 days after updated_at', () => {
		const state = makeState({ updated_at: BASE_TIME });
		expect(isRegistrationRowExpired(state, addMinutes(addDays(BASE_TIME, 15), -1))).toBe(false);
		expect(isRegistrationRowExpired(state, addDays(BASE_TIME, 15))).toBe(true);
	});

	it('treats pending registration as valid for 24 h and expired at 24 h', () => {
		const state = makeState({ pending_step: 'confirm_code', pending_created_at: BASE_TIME });
		expect(isPendingRegistrationExpired(state, addMinutes(addHours(BASE_TIME, 24), -1))).toBe(false);
		expect(isPendingRegistrationExpired(state, addHours(BASE_TIME, 24))).toBe(true);
	});

	it('treats a ban as active only while banned_until is strictly in the future', () => {
		const banUntil = addDays(BASE_TIME, 15);
		const state = makeState({ banned_until: banUntil });
		expect(isRegistrationBanned(state, addMinutes(banUntil, -1))).toBe(true);
		expect(isRegistrationBanned(state, banUntil)).toBe(false);
	});
});

describe('decideRegistrationStart', () => {
	it('(a) starts fresh with zeroed counters when there is no row', () => {
		const decision = decideRegistrationStart(null, BASE_TIME);
		expect(decision).toEqual({
			state: makeState({ updated_at: BASE_TIME }),
			shouldWrite: true,
			event: 'start_fresh',
		});
	});

	it('(a) starts fresh when the previous row is ended (even if user_created or banned_until was set)', () => {
		const ended = makeState({
			failed_registrations: 2,
			banned_until: addDays(BASE_TIME, 10),
			user_created: true,
			ended_at: addHours(BASE_TIME, -1),
		});
		const decision = notLocked(decideRegistrationStart(ended, BASE_TIME));
		expect(decision.event).toBe('start_fresh');
		expect(decision.shouldWrite).toBe(true);
		expect(decision.state.failed_registrations).toBe(0);
		expect(decision.state.banned_until).toBeNull();
		expect(decision.state.user_created).toBe(false);
		expect(decision.state.ended_at).toBeNull();
	});

	it('(a) starts fresh when an open non-created row is expired (>= 15 days since updated_at)', () => {
		const expiredRow = makeState({
			failed_registrations: 2,
			pending_username: 'alice1234',
			pending_code_hash: 'hash',
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
			updated_at: BASE_TIME,
		});
		const now = addDays(BASE_TIME, 15);
		const decision = decideRegistrationStart(expiredRow, now);
		expect(decision.event).toBe('start_fresh');
		expect(decision.shouldWrite).toBe(true);
		expect(decision.state).toEqual(makeState({ updated_at: now }));
	});

	it('(b) asks for confirmation without writing when user_created = true, even after 15+ days', () => {
		const created = makeState({
			user_created: true,
			banned_until: addDays(BASE_TIME, 100), // (b) must take priority over (c)
			updated_at: BASE_TIME,
		});
		const now = addDays(BASE_TIME, 30);
		const decision = decideRegistrationStart(created, now);
		expect(decision.event).toBe('confirmation_required');
		expect(decision.shouldWrite).toBe(false);
		expect(decision.state).toBe(created);
	});

	it('(c) rejects without writing when banned (banned_until in the future), even if pending expired', () => {
		const banned = makeState({
			failed_registrations: 3,
			banned_until: addDays(BASE_TIME, 15),
			pending_step: 'confirm_code',
			pending_created_at: addHours(BASE_TIME, -48), // (c) must take priority over (d)
			updated_at: BASE_TIME,
		});
		const now = addDays(BASE_TIME, 1);
		const decision = decideRegistrationStart(banned, now);
		expect(decision.event).toBe('banned');
		expect(decision.shouldWrite).toBe(false);
		expect(decision.state).toBe(banned);
	});

	it('(d) clears an expired pending registration (> 24 h) without touching failed_registrations', () => {
		const expiredPending = makeState({
			failed_registrations: 2,
			pending_username: 'alice1234',
			pending_code_hash: 'somehash',
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
			updated_at: BASE_TIME,
		});
		const now = addHours(BASE_TIME, 24);
		const decision = notLocked(decideRegistrationStart(expiredPending, now));
		expect(decision.event).toBe('restart_after_pending_expiry');
		expect(decision.shouldWrite).toBe(true);
		expect(decision.state).toEqual({
			...expiredPending,
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			updated_at: now,
		});
		expect(decision.state.failed_registrations).toBe(2);
	});

	it('(e) resumes an active pending registration without writing or incrementing failed_registrations', () => {
		const activePending = makeState({
			failed_registrations: 1,
			pending_username: 'alice1234',
			pending_code_hash: 'somehash',
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
			updated_at: BASE_TIME,
		});
		const now = addHours(BASE_TIME, 23);
		const decision = notLocked(decideRegistrationStart(activePending, now));
		expect(decision.event).toBe('resume_pending');
		expect(decision.shouldWrite).toBe(false);
		expect(decision.state).toBe(activePending);
		expect(decision.state.failed_registrations).toBe(1);
	});

	it('allows a new registration after a 15-day ban expires', () => {
		const banUntil = addDays(BASE_TIME, 15);
		const banned = makeState({
			failed_registrations: 3,
			banned_until: banUntil,
			updated_at: BASE_TIME,
		});
		const decision = notLocked(decideRegistrationStart(banned, banUntil));
		expect(decision.event).toBe('start_fresh');
		expect(decision.shouldWrite).toBe(true);
		expect(decision.state.failed_registrations).toBe(0);
		expect(decision.state.banned_until).toBeNull();
	});

	it('refuses /register without writing while a /connect lockout is active, regardless of registration state', () => {
		const lockedUntil = addHours(BASE_TIME, 6);
		const guard = makeConnectGuard({ stage: 2, locked_until: lockedUntil });
		const now = addMinutes(BASE_TIME, 10);

		const noRow = decideRegistrationStart(null, now, guard);
		expect(noRow).toEqual({
			state: null,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil: lockedUntil,
		});

		const created = makeState({ user_created: true, updated_at: BASE_TIME });
		expect(decideRegistrationStart(created, now, guard)).toEqual({
			state: created,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil: lockedUntil,
		});

		const pending = makeState({
			pending_username: 'alice1234',
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
		});
		expect(decideRegistrationStart(pending, now, guard)).toEqual({
			state: pending,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil: lockedUntil,
		});
	});

	it('resumes normal /register behavior once the /connect lockout has ended', () => {
		const lockedUntil = addMinutes(BASE_TIME, 30);
		const guard = makeConnectGuard({ stage: 1, locked_until: lockedUntil });

		expect(decideRegistrationStart(null, lockedUntil, guard)).toEqual({
			state: makeState({ updated_at: lockedUntil }),
			shouldWrite: true,
			event: 'start_fresh',
		});

		const created = makeState({ user_created: true, updated_at: BASE_TIME });
		expect(decideRegistrationStart(created, lockedUntil, guard)).toEqual({
			state: created,
			shouldWrite: false,
			event: 'confirmation_required',
		});
	});

	it('returns the later date when both a /connect lockout and a registration ban are active', () => {
		const now = addMinutes(BASE_TIME, 10);

		// Registration ban ends after /connect lockout
		const lockEarlier = addHours(BASE_TIME, 6);
		const banLater = addDays(BASE_TIME, 15);
		const bannedLonger = makeState({ failed_registrations: 3, banned_until: banLater });
		expect(decideRegistrationStart(bannedLonger, now, makeConnectGuard({ stage: 2, locked_until: lockEarlier }))).toEqual({
			state: bannedLonger,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil: banLater,
		});

		// /connect lockout ends after registration ban
		const banEarlier = addHours(BASE_TIME, 2);
		const lockLater = addHours(BASE_TIME, 24);
		const bannedShorter = makeState({ failed_registrations: 3, banned_until: banEarlier });
		expect(decideRegistrationStart(bannedShorter, now, makeConnectGuard({ stage: 4, locked_until: lockLater }))).toEqual({
			state: bannedShorter,
			shouldWrite: false,
			event: 'connect_locked',
			blockedUntil: lockLater,
		});
	});
});

describe('confirmRegistrationReplacement', () => {
	it('returns fresh state, row replacement flag, and previous account ban instructions after second confirmation', () => {
		const created = makeState({
			failed_registrations: 2,
			user_created: true,
			updated_at: BASE_TIME,
		});
		const now = addDays(BASE_TIME, 2);

		expect(confirmRegistrationReplacement(created, now)).toEqual({
			event: 'replace_account',
			shouldWrite: true,
			replaceRow: true,
			state: makeState({
				failed_registrations: 0,
				banned_until: null,
				user_created: false,
				updated_at: now,
				ended_at: null,
			}),
			previousAccount: {
				banned: 1,
				banned_by: 'S',
				ban_reason: 'registered a new account',
				banned_at: now,
				tg_id: 0,
				history_ended_by: 'R',
				history_ended_at: now,
			},
		});
	});

	it('refuses the second confirmation without writing while a /connect lockout is active', () => {
		const created = makeState({ user_created: true, updated_at: BASE_TIME });
		const lockedUntil = addHours(BASE_TIME, 18);
		const guard = makeConnectGuard({ stage: 3, locked_until: lockedUntil });
		const now = addMinutes(BASE_TIME, 15);

		expect(confirmRegistrationReplacement(created, now, guard)).toEqual({
			event: 'connect_locked',
			shouldWrite: false,
			replaceRow: false,
			state: created,
			blockedUntil: lockedUntil,
		});
	});

	it('does not write when there is no open connected account row', () => {
		expect(confirmRegistrationReplacement(null, BASE_TIME)).toEqual({
			event: 'not_registered',
			shouldWrite: false,
			replaceRow: false,
			state: null,
		});

		const notCreated = makeState({ user_created: false, updated_at: BASE_TIME });
		expect(confirmRegistrationReplacement(notCreated, BASE_TIME)).toEqual({
			event: 'not_registered',
			shouldWrite: false,
			replaceRow: false,
			state: notCreated,
		});
	});
});

describe('recordRegistrationNewCode', () => {
	it('increments failed_registrations on 1st and 2nd /newcode and bans on the 3rd', () => {
		const initial = makeState({
			pending_username: 'alice1234',
			pending_code_hash: 'hash1',
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
			updated_at: BASE_TIME,
		});

		const t1 = addMinutes(BASE_TIME, 5);
		const first = recordRegistrationNewCode(initial, t1);
		expect(first.event).toBe('failed_registration_recorded');
		expect(first.shouldWrite).toBe(true);
		expect(first.state.failed_registrations).toBe(1);
		expect(first.state.banned_until).toBeNull();
		expect(first.state.pending_step).toBe('confirm_code');

		const t2 = addMinutes(BASE_TIME, 10);
		const second = recordRegistrationNewCode(first.state, t2);
		expect(second.event).toBe('failed_registration_recorded');
		expect(second.shouldWrite).toBe(true);
		expect(second.state.failed_registrations).toBe(2);
		expect(second.state.banned_until).toBeNull();

		const t3 = addMinutes(BASE_TIME, 15);
		const third = recordRegistrationNewCode(second.state, t3);
		expect(third.event).toBe('ban_applied');
		expect(third.shouldWrite).toBe(true);
		expect(third.state.failed_registrations).toBe(3);
		expect(third.state.banned_until).toBe(addDays(t3, 15));
		expect(third.state.pending_username).toBeNull();
		expect(third.state.pending_code_hash).toBeNull();
		expect(third.state.pending_step).toBeNull();
		expect(third.state.pending_created_at).toBeNull();
		expect(third.state.updated_at).toBe(t3);
	});

	it('writes nothing when the user is already banned', () => {
		const banned = makeState({
			failed_registrations: 3,
			banned_until: addDays(BASE_TIME, 15),
			updated_at: BASE_TIME,
		});
		const decision = recordRegistrationNewCode(banned, addDays(BASE_TIME, 2));
		expect(decision.event).toBe('banned');
		expect(decision.shouldWrite).toBe(false);
		expect(decision.state).toBe(banned);
	});

	it('writes nothing when there is no active pending registration or it expired', () => {
		const noPending = makeState();
		expect(recordRegistrationNewCode(noPending, BASE_TIME)).toEqual({
			state: noPending,
			shouldWrite: false,
			event: 'no_pending_registration',
		});

		const expiredPending = makeState({
			pending_step: 'confirm_code',
			pending_created_at: BASE_TIME,
			updated_at: BASE_TIME,
		});
		expect(recordRegistrationNewCode(expiredPending, addHours(BASE_TIME, 24))).toEqual({
			state: expiredPending,
			shouldWrite: false,
			event: 'pending_expired',
		});
	});
});

describe('pending_code_message_id', () => {
	const withCode = {
		pending_username: 'alice1234',
		pending_code_hash: 'hash1',
		pending_step: 'save_code',
		pending_created_at: BASE_TIME,
		pending_code_message_id: 42,
	};

	it('is emptied with the other pending fields when the pending registration expires', () => {
		const decision = notLocked(decideRegistrationStart(makeState(withCode), addHours(BASE_TIME, 24)));
		expect(decision.event).toBe('restart_after_pending_expiry');
		expect(decision.state.pending_code_message_id).toBeNull();
	});

	it('is emptied with the other pending fields when the 3rd /newcode applies the ban', () => {
		const decision = recordRegistrationNewCode(makeState({ ...withCode, failed_registrations: 2 }), addMinutes(BASE_TIME, 5));
		expect(decision.event).toBe('ban_applied');
		expect(decision.state.pending_code_message_id).toBeNull();
	});

	it('is kept by a recorded /newcode failure and starts empty after an account replacement', () => {
		const recorded = recordRegistrationNewCode(makeState(withCode), addMinutes(BASE_TIME, 5));
		expect(recorded.state.pending_code_message_id).toBe(42);

		const replaced = confirmRegistrationReplacement(makeState({ user_created: true }), BASE_TIME);
		expect(replaced.state?.pending_code_message_id).toBeNull();
	});
});
