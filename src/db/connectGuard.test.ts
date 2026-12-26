import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { checkConnectAttempt, recordConnectFailure, recordConnectSuccess } from '../lib/connectGuard';
import { addMinutes } from '../lib/utcTimestamp';
import { findConnectGuardByTgId, saveConnectGuard } from './connectGuard';

const TEST_ENV = env as Env & { TEST_MIGRATIONS: D1Migration[] };
const TG_ID = 987654321;
const T0 = 20260601120000;

async function readAllRows() {
	const { results } = await env.DB.prepare('SELECT * FROM connect_guard ORDER BY tg_id').all();
	return results;
}

beforeAll(async () => {
	await applyD1Migrations(env.DB, TEST_ENV.TEST_MIGRATIONS);
});

beforeEach(async () => {
	await env.DB.prepare('DELETE FROM connect_guard').run();
});

describe('connect_guard D1 access', () => {
	it('returns null without writing when no row exists', async () => {
		expect(await findConnectGuardByTgId(env.DB, TG_ID)).toBeNull();
		expect(await readAllRows()).toHaveLength(0);
	});

	it('creates a row and reads it back', async () => {
		const decision = recordConnectFailure(null, T0);
		expect(decision.shouldWrite).toBe(true);

		const created = await saveConnectGuard(env.DB, TG_ID, decision, T0);
		const loaded = await findConnectGuardByTgId(env.DB, TG_ID);

		expect(created).toEqual({
			tg_id: TG_ID,
			attempts: 1,
			stage: 0,
			locked_until: null,
			created_at: T0,
			updated_at: T0,
		});
		expect(loaded).toEqual(created);
		expect(await readAllRows()).toHaveLength(1);
	});

	it('updates the existing row in place without creating a second row', async () => {
		let current = await saveConnectGuard(env.DB, TG_ID, recordConnectFailure(null, T0), T0);
		let now = T0;

		for (let i = 0; i < 4; i++) {
			now = addMinutes(now, 1);
			current = await saveConnectGuard(env.DB, TG_ID, recordConnectFailure(current, now), now);
		}

		expect(current).toEqual({
			tg_id: TG_ID,
			attempts: 0,
			stage: 1,
			locked_until: addMinutes(now, 30),
			created_at: T0,
			updated_at: now,
		});
		expect(await readAllRows()).toHaveLength(1);

		const afterLockTime = addMinutes(now, 30);
		const reset = await saveConnectGuard(env.DB, TG_ID, recordConnectSuccess(current, afterLockTime), afterLockTime);
		expect(reset).toEqual({
			tg_id: TG_ID,
			attempts: 0,
			stage: 0,
			locked_until: null,
			created_at: T0,
			updated_at: afterLockTime,
		});
		expect(await readAllRows()).toHaveLength(1);
	});

	it('does not write when shouldWrite is false, leaving the table and updated_at identical', async () => {
		const lockUntil = addMinutes(T0, 30);
		await env.DB.prepare(
			'INSERT INTO connect_guard (tg_id, attempts, stage, locked_until, created_at, updated_at) VALUES (?, 0, 1, ?, ?, ?)',
		)
			.bind(TG_ID, lockUntil, T0, T0)
			.run();

		const locked = await findConnectGuardByTgId(env.DB, TG_ID);
		expect(locked).not.toBeNull();
		const beforeLocked = await readAllRows();

		const duringLock = addMinutes(T0, 10);
		expect(await saveConnectGuard(env.DB, TG_ID, checkConnectAttempt(locked, duringLock), duringLock)).toBeNull();
		expect(await saveConnectGuard(env.DB, TG_ID, recordConnectFailure(locked, duringLock), duringLock)).toBeNull();
		expect(await saveConnectGuard(env.DB, TG_ID, recordConnectSuccess(locked, duringLock), duringLock)).toBeNull();
		expect(await readAllRows()).toEqual(beforeLocked);

		await env.DB.prepare('DELETE FROM connect_guard').run();
		await env.DB.prepare(
			'INSERT INTO connect_guard (tg_id, attempts, stage, locked_until, created_at, updated_at) VALUES (?, 0, 0, NULL, ?, ?)',
		)
			.bind(TG_ID, T0, T0)
			.run();

		const clean = await findConnectGuardByTgId(env.DB, TG_ID);
		const beforeClean = await readAllRows();
		const later = addMinutes(T0, 5);
		const noChangeDecision = recordConnectSuccess(clean, later);
		expect(noChangeDecision.shouldWrite).toBe(false);
		expect(await saveConnectGuard(env.DB, TG_ID, noChangeDecision, later)).toBeNull();
		expect(await readAllRows()).toEqual(beforeClean);
	});
});
