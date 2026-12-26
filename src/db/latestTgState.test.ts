import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decideRegistrationStart, recordRegistrationNewCode } from '../lib/registrationGuard';
import { addDays, addHours, addMinutes } from '../lib/utcTimestamp';
import { findOpenLatestTgStateByTgId, saveLatestTgState } from './latestTgState';

const TEST_ENV = env as Env & { TEST_MIGRATIONS: D1Migration[] };
const TG_ID = 123456789;
const T0 = 20260601120000;

async function readAllRows() {
	const { results } = await env.DB.prepare('SELECT * FROM latest_tg_state ORDER BY created_at, id').all();
	return results;
}

beforeAll(async () => {
	await applyD1Migrations(env.DB, TEST_ENV.TEST_MIGRATIONS);
});

beforeEach(async () => {
	await env.DB.prepare('DELETE FROM latest_tg_state').run();
});

describe('latest_tg_state D1 access', () => {
	it('returns null without writing when no open row exists', async () => {
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toBeNull();
		expect(await readAllRows()).toHaveLength(0);

		await env.DB.prepare(
			`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
			VALUES (?, ?, 1, NULL, 0, NULL, NULL, NULL, NULL, ?, ?, ?)`,
		)
			.bind('closed-1', TG_ID, T0, T0, addHours(T0, 1))
			.run();

		const before = await readAllRows();
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toBeNull();
		expect(await readAllRows()).toEqual(before);
	});

	it('creates an open row and reads it back', async () => {
		const decision = decideRegistrationStart(null, T0);
		const created = await saveLatestTgState(env.DB, TG_ID, null, decision, T0);

		expect(created).not.toBeNull();
		const loaded = await findOpenLatestTgStateByTgId(env.DB, TG_ID);

		expect(loaded).toEqual({
			id: created?.id,
			tg_id: TG_ID,
			failed_registrations: 0,
			banned_until: null,
			user_created: false,
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			pending_code_message_id: null,
			created_at: T0,
			updated_at: T0,
			ended_at: null,
		});
		expect(await readAllRows()).toHaveLength(1);
	});

	it('updates the current open row in place without creating a second row', async () => {
		const initial = await saveLatestTgState(env.DB, TG_ID, null, decideRegistrationStart(null, T0), T0);
		expect(initial).not.toBeNull();

		const t1 = addMinutes(T0, 5);
		const withPending = await saveLatestTgState(
			env.DB,
			TG_ID,
			initial,
			{
				state: {
					...initial!,
					pending_username: 'alice1234',
					pending_code_hash: 'hash-1',
					pending_step: 'confirm_code',
					pending_created_at: t1,
					pending_code_message_id: 77,
					updated_at: t1,
				},
				shouldWrite: true,
			},
			t1,
		);
		expect(withPending).not.toBeNull();

		const t2 = addMinutes(T0, 10);
		const afterNewCode = await saveLatestTgState(env.DB, TG_ID, withPending, recordRegistrationNewCode(withPending!, t2), t2);
		const rows = await readAllRows();

		expect(rows).toHaveLength(1);
		expect(afterNewCode).toEqual({
			id: initial!.id,
			tg_id: TG_ID,
			failed_registrations: 1,
			banned_until: null,
			user_created: false,
			pending_username: 'alice1234',
			pending_code_hash: 'hash-1',
			pending_step: 'confirm_code',
			pending_created_at: t1,
			pending_code_message_id: 77,
			created_at: T0,
			updated_at: t2,
			ended_at: null,
		});
	});

	it('does not write when shouldWrite is false, leaving the table and updated_at identical', async () => {
		const cases = [
			{
				label: 'already_registered',
				row: {
					id: 'case-registered',
					user_created: 1,
					failed_registrations: 0,
					banned_until: null,
					pending_step: null,
					pending_created_at: null,
				},
				run: (current: NonNullable<Awaited<ReturnType<typeof findOpenLatestTgStateByTgId>>>, now: number) =>
					decideRegistrationStart(current, now),
			},
			{
				label: 'banned',
				row: {
					id: 'case-banned',
					user_created: 0,
					failed_registrations: 3,
					banned_until: addDays(T0, 15),
					pending_step: null,
					pending_created_at: null,
				},
				run: (current: NonNullable<Awaited<ReturnType<typeof findOpenLatestTgStateByTgId>>>, now: number) =>
					decideRegistrationStart(current, now),
			},
			{
				label: 'resume_pending',
				row: {
					id: 'case-pending',
					user_created: 0,
					failed_registrations: 1,
					banned_until: null,
					pending_step: 'confirm_code',
					pending_created_at: T0,
				},
				run: (current: NonNullable<Awaited<ReturnType<typeof findOpenLatestTgStateByTgId>>>, now: number) =>
					decideRegistrationStart(current, now),
			},
			{
				label: 'no_pending_registration',
				row: {
					id: 'case-no-pending',
					user_created: 0,
					failed_registrations: 0,
					banned_until: null,
					pending_step: null,
					pending_created_at: null,
				},
				run: (current: NonNullable<Awaited<ReturnType<typeof findOpenLatestTgStateByTgId>>>, now: number) =>
					recordRegistrationNewCode(current, now),
			},
		];

		const now = addHours(T0, 1);
		for (const testCase of cases) {
			await env.DB.prepare('DELETE FROM latest_tg_state').run();
			await env.DB.prepare(
				`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
				VALUES (?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, NULL)`,
			)
				.bind(
					testCase.row.id,
					TG_ID,
					testCase.row.failed_registrations,
					testCase.row.banned_until,
					testCase.row.user_created,
					testCase.row.pending_step,
					testCase.row.pending_created_at,
					T0,
					T0,
				)
				.run();

			const current = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
			expect(current, testCase.label).not.toBeNull();

			const before = await readAllRows();
			const decision = testCase.run(current!, now);
			expect(decision.shouldWrite, testCase.label).toBe(false);

			const result = await saveLatestTgState(env.DB, TG_ID, current, decision, now);
			expect(result, testCase.label).toEqual(current);
			expect(await readAllRows(), testCase.label).toEqual(before);
		}
	});

	it('replaces an expired row in a single batch with identical transition timestamps and a single open row', async () => {
		await env.DB.prepare(
			`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
			VALUES (?, ?, 2, NULL, 0, 'alice1234', 'oldhash', 'confirm_code', ?, ?, ?, NULL)`,
		)
			.bind('expired-row', TG_ID, T0, T0, T0)
			.run();

		const current = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(current).not.toBeNull();

		const t1 = addDays(T0, 15);
		const decision = decideRegistrationStart(current, t1);
		expect(decision.shouldWrite).toBe(true);

		const replacement = await saveLatestTgState(env.DB, TG_ID, current, decision, t1);
		expect(replacement).not.toBeNull();

		const rows = await readAllRows();
		expect(rows).toHaveLength(2);

		const oldRow = rows.find((row) => row.id === 'expired-row');
		const newRow = rows.find((row) => row.id === replacement!.id);

		expect(oldRow).toBeDefined();
		expect(newRow).toBeDefined();
		expect(oldRow?.ended_at).toBe(t1);
		expect(oldRow?.updated_at).toBe(T0);
		expect(newRow?.created_at).toBe(t1);
		expect(newRow?.updated_at).toBe(t1);
		expect(newRow?.ended_at).toBeNull();
		expect(oldRow?.ended_at).toBe(newRow?.created_at);
		expect(newRow?.failed_registrations).toBe(0);
		expect(newRow?.pending_username).toBeNull();
		expect(newRow?.pending_code_hash).toBeNull();
		expect(newRow?.pending_step).toBeNull();
		expect(newRow?.pending_created_at).toBeNull();

		const openRows = rows.filter((row) => row.ended_at === null);
		expect(openRows).toHaveLength(1);
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toEqual(replacement);
	});

	it('keeps the expired row open if inserting the replacement row fails', async () => {
		await env.DB.prepare(
			`INSERT INTO latest_tg_state (id, tg_id, failed_registrations, banned_until, user_created, pending_username, pending_code_hash, pending_step, pending_created_at, created_at, updated_at, ended_at)
			VALUES (?, ?, 2, NULL, 0, 'alice1234', 'oldhash', 'confirm_code', ?, ?, ?, NULL)`,
		)
			.bind('expired-row', TG_ID, T0, T0, T0)
			.run();

		const current = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(current).not.toBeNull();
		const before = await readAllRows();

		const t1 = addDays(T0, 15);
		const decision = decideRegistrationStart(current, t1);

		await env.DB.prepare(
			`CREATE TRIGGER fail_latest_tg_state_insert
			BEFORE INSERT ON latest_tg_state
			BEGIN
				SELECT RAISE(ABORT, 'simulated insert failure');
			END`,
		).run();

		try {
			await expect(saveLatestTgState(env.DB, TG_ID, current, decision, t1)).rejects.toThrow(/simulated insert failure/);
		} finally {
			await env.DB.prepare('DROP TRIGGER IF EXISTS fail_latest_tg_state_insert').run();
		}

		expect(await readAllRows()).toEqual(before);
		const stillOpen = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(stillOpen).toEqual(current);
		expect(stillOpen?.ended_at).toBeNull();
	});
});
