import { applyD1Migrations, type D1Migration } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findOpenLatestTgStateByTgId } from '../db/latestTgState';
import { hashRecoveryCode } from '../lib/recoveryCode';
import { addDays, addHours, addMinutes } from '../lib/utcTimestamp';
import { BUTTONS, MESSAGES } from '../telegram/messages';
import {
	CALLBACK,
	handleRegistration,
	PENDING_STEP,
	type RegistrationButton,
	type RegistrationInput,
	type RegistrationIO,
} from './register';

const TEST_ENV = env as Env & { TEST_MIGRATIONS: D1Migration[] };
const TG_ID = 555000111;
const T0 = 20260601120000;
const NAME = 'alice1234';

interface SentMessage {
	id: number;
	text: string;
	buttons?: RegistrationButton[][];
}

// Runs the registration flow against the local D1 with a fake Telegram (messages are recorded, not sent).
class Harness {
	sent: SentMessage[] = [];
	deleted: number[] = [];
	now = T0;
	failDelete = false;
	private nextMessageId = 100;

	private io: RegistrationIO = {
		send: async (text, buttons) => {
			const id = this.nextMessageId++;
			this.sent.push({ id, text, buttons });
			return id;
		},
		deleteMessage: async (messageId) => {
			if (this.failDelete) {
				throw new Error('cannot delete message');
			}
			this.deleted.push(messageId);
		},
	};

	run(input: RegistrationInput): Promise<boolean> {
		return handleRegistration({ db: env.DB, tgId: TG_ID, now: this.now, io: this.io }, input);
	}
	register(arg: string | null) {
		return this.run({ kind: 'register', arg });
	}
	newcode() {
		return this.run({ kind: 'newcode' });
	}
	other() {
		return this.run({ kind: 'other' });
	}
	press(data: string, messageId: number | null = null) {
		return this.run({ kind: 'callback', data, messageId });
	}
	texts(): string[] {
		return this.sent.map((message) => message.text);
	}
	last(): SentMessage {
		return this.sent[this.sent.length - 1];
	}
	clear() {
		this.sent = [];
		this.deleted = [];
	}
}

function codeOf(message: SentMessage): string {
	const match = /Code: (\S+)/.exec(message.text);
	if (!match) {
		throw new Error('No code in message');
	}
	return match[1];
}

async function reachSaveCode(h: Harness, username = NAME) {
	await h.register(username);
	await h.press(CALLBACK.keepUsername);
	const message = h.last();
	return { code: codeOf(message), messageId: message.id };
}

async function reachChooseAlert(h: Harness, username = NAME) {
	const issued = await reachSaveCode(h, username);
	await h.press(CALLBACK.savedCode, issued.messageId);
	return issued;
}

async function insertConnectedAccount(username = 'oldname12', timezone = 'UTC') {
	await env.DB.batch([
		env.DB.prepare(
			'INSERT INTO users (id, tg_id, username, recovery_code_hash, timezone, created_at, alert_per_lockout) VALUES (?, ?, ?, ?, ?, ?, 0)',
		).bind('user-old', TG_ID, username, 'oldhash', timezone, T0),
		env.DB.prepare('INSERT INTO tg_id_history (id, tg_id, user_id, created_at) VALUES (?, ?, ?, ?)').bind('hist-old', TG_ID, 'user-old', T0),
		env.DB.prepare(
			'INSERT INTO latest_tg_state (id, tg_id, failed_registrations, user_created, created_at, updated_at) VALUES (?, ?, 0, 1, ?, ?)',
		).bind('state-old', TG_ID, T0, T0),
	]);
}

async function insertOtherUser(username: string) {
	await env.DB.prepare(
		'INSERT INTO users (id, tg_id, username, recovery_code_hash, created_at) VALUES (?, 0, ?, ?, ?)',
	)
		.bind(`other-${username}`, username, 'otherhash', T0)
		.run();
}

async function snapshot() {
	const tables: Record<string, unknown[]> = {};
	for (const table of ['users', 'tg_id_history', 'latest_tg_state', 'connect_guard']) {
		tables[table] = (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results;
	}
	return tables;
}

async function allRows(table: string) {
	return (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1`).all<Record<string, unknown>>()).results;
}

beforeAll(async () => {
	await applyD1Migrations(env.DB, TEST_ENV.TEST_MIGRATIONS);
});

beforeEach(async () => {
	for (const table of ['users', 'tg_id_history', 'latest_tg_state', 'connect_guard']) {
		await env.DB.prepare(`DELETE FROM ${table}`).run();
	}
});

describe('/register <username>', () => {
	it('answers M1 without writing when the username is missing or not valid', async () => {
		const h = new Harness();
		const before = await snapshot();

		for (const arg of [null, 'short', 'has space1234', 'bad!name12', 'a'.repeat(25)]) {
			expect(await h.register(arg)).toBe(true);
		}

		expect(h.texts()).toEqual(Array(5).fill(MESSAGES.usernameInvalid));
		expect(await snapshot()).toEqual(before);
	});

	it('answers M2 without writing when the username is already in users', async () => {
		await insertOtherUser(NAME);
		const h = new Harness();
		const before = await snapshot();

		await h.register('ALICE1234');

		expect(h.texts()).toEqual([MESSAGES.usernameTaken]);
		expect(await snapshot()).toEqual(before);
	});

	it('answers M3 with Keep it / Cancel and opens a pending registration at confirm_username', async () => {
		const h = new Harness();

		await h.register('Alice1234');

		expect(h.texts()).toEqual([MESSAGES.confirmUsername(NAME)]);
		expect(h.last().buttons).toEqual([
			[
				{ text: BUTTONS.keepUsername, callbackData: CALLBACK.keepUsername },
				{ text: BUTTONS.cancel, callbackData: CALLBACK.cancelPending },
			],
		]);
		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row).toMatchObject({
			pending_username: NAME,
			pending_step: PENDING_STEP.confirmUsername,
			pending_created_at: T0,
			pending_code_hash: null,
			pending_code_message_id: null,
			failed_registrations: 0,
			user_created: false,
		});
		expect(await allRows('users')).toHaveLength(0);
	});
});

describe('confirm_username step', () => {
	it('Cancel clears the pending registration and answers M4', async () => {
		const h = new Harness();
		await h.register(NAME);
		h.clear();

		await h.press(CALLBACK.cancelPending);

		expect(h.texts()).toEqual([MESSAGES.registrationCancelled]);
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toMatchObject({
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			pending_code_message_id: null,
			user_created: false,
		});
		expect(await allRows('users')).toHaveLength(0);
	});

	it('Keep it generates the code, stores only its hash and the message id, and answers M5', async () => {
		const h = new Harness();
		await h.register(NAME);
		h.clear();

		await h.press(CALLBACK.keepUsername);

		const message = h.last();
		const code = codeOf(message);
		expect(message.text).toBe(MESSAGES.recoveryCode(NAME, code));
		expect(message.buttons).toEqual([
			[
				{ text: BUTTONS.copyCode, copyText: code },
				{ text: BUTTONS.savedCode, callbackData: CALLBACK.savedCode },
			],
		]);

		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row?.pending_step).toBe(PENDING_STEP.saveCode);
		expect(row?.pending_code_hash).toBe(await hashRecoveryCode(code));
		expect(row?.pending_code_message_id).toBe(message.id);
		expect(JSON.stringify(await allRows('latest_tg_state'))).not.toContain(code);
		expect(await allRows('users')).toHaveLength(0);
	});

	it('answers M3 to any other message and to /newcode, without counting a failure', async () => {
		const h = new Harness();
		await h.register(NAME);
		h.clear();
		const before = await snapshot();

		expect(await h.other()).toBe(true);
		expect(await h.newcode()).toBe(true);

		expect(h.texts()).toEqual([MESSAGES.confirmUsername(NAME), MESSAGES.confirmUsername(NAME)]);
		expect(await snapshot()).toEqual(before);
	});

	it('answers M9 then M3 to /register', async () => {
		const h = new Harness();
		await h.register(NAME);
		h.clear();

		await h.register('another1234');

		expect(h.texts()).toEqual([MESSAGES.registrationInProgress, MESSAGES.confirmUsername(NAME)]);
		expect((await findOpenLatestTgStateByTgId(env.DB, TG_ID))?.pending_username).toBe(NAME);
	});
});

describe('save_code step', () => {
	it('answers M6 to any other message', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		h.clear();
		const before = await snapshot();

		await h.other();

		expect(h.texts()).toEqual([MESSAGES.saveCodeReminder]);
		expect(await snapshot()).toEqual(before);
	});

	it('answers M9 then M6 to /register', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		h.clear();

		await h.register('another1234');

		expect(h.texts()).toEqual([MESSAGES.registrationInProgress, MESSAGES.saveCodeReminder]);
	});

	it('I saved it deletes the code message, moves to choose_alert and answers M7', async () => {
		const h = new Harness();
		const { messageId } = await reachSaveCode(h);
		h.clear();

		await h.press(CALLBACK.savedCode, messageId);

		expect(h.deleted).toEqual([messageId]);
		expect(h.texts()).toEqual([MESSAGES.chooseAlert]);
		expect(h.last().buttons).toEqual([
			[
				{ text: BUTTONS.alertEveryTry, callbackData: CALLBACK.alertEveryTry },
				{ text: BUTTONS.alertOnLock, callbackData: CALLBACK.alertOnLock },
			],
		]);
		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row?.pending_step).toBe(PENDING_STEP.chooseAlert);
		expect(row?.pending_code_message_id).toBeNull();
		expect(row?.pending_code_hash).not.toBeNull();
	});

	it('continues when the code message cannot be deleted, and its button does nothing afterwards', async () => {
		const h = new Harness();
		const { messageId } = await reachSaveCode(h);
		h.clear();
		h.failDelete = true;

		await h.press(CALLBACK.savedCode, messageId);
		expect(h.texts()).toEqual([MESSAGES.chooseAlert]);
		expect((await findOpenLatestTgStateByTgId(env.DB, TG_ID))?.pending_step).toBe(PENDING_STEP.chooseAlert);

		h.clear();
		await h.press(CALLBACK.savedCode, messageId);
		expect(h.texts()).toEqual([MESSAGES.chooseAlert]);
		expect(await allRows('users')).toHaveLength(0);
	});

	it('ignores the button of an old code message and repeats M6', async () => {
		const h = new Harness();
		const first = await reachSaveCode(h);
		await h.newcode();
		const second = h.last();
		h.clear();
		const before = await snapshot();

		await h.press(CALLBACK.savedCode, first.messageId);

		expect(h.texts()).toEqual([MESSAGES.saveCodeReminder]);
		expect(h.deleted).toEqual([]);
		expect(await snapshot()).toEqual(before);

		h.clear();
		await h.press(CALLBACK.savedCode, second.id);
		expect(h.texts()).toEqual([MESSAGES.chooseAlert]);
	});

	it('ignores buttons of an old step and repeats M6', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		h.clear();
		const before = await snapshot();

		for (const data of [CALLBACK.keepUsername, CALLBACK.cancelPending, CALLBACK.alertEveryTry, CALLBACK.alertOnLock]) {
			await h.press(data, 999);
		}

		expect(h.texts()).toEqual(Array(4).fill(MESSAGES.saveCodeReminder));
		expect(await snapshot()).toEqual(before);
	});

	it('/newcode counts a failure, sends a new code (M5) and deletes the old code message', async () => {
		const h = new Harness();
		const first = await reachSaveCode(h);
		const firstHash = (await findOpenLatestTgStateByTgId(env.DB, TG_ID))?.pending_code_hash;
		h.clear();

		await h.newcode();

		const message = h.last();
		expect(message.text).toBe(MESSAGES.recoveryCode(NAME, codeOf(message)));
		expect(codeOf(message)).not.toBe(first.code);
		expect(h.deleted).toEqual([first.messageId]);
		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row).toMatchObject({
			failed_registrations: 1,
			pending_step: PENDING_STEP.saveCode,
			pending_code_message_id: message.id,
			banned_until: null,
		});
		expect(row?.pending_code_hash).toBe(await hashRecoveryCode(codeOf(message)));
		expect(row?.pending_code_hash).not.toBe(firstHash);
	});

	it('/newcode still sends the new code when the old message cannot be deleted', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		h.clear();
		h.failDelete = true;

		await h.newcode();

		expect(h.last().text).toContain('Here\'s your key to the nest');
		expect((await findOpenLatestTgStateByTgId(env.DB, TG_ID))?.pending_code_message_id).toBe(h.last().id);
	});

	it('the 3rd /newcode answers M14, bans the registration for 15 days and clears the pending registration', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		await h.newcode();
		await h.newcode();
		h.clear();

		await h.newcode();

		expect(h.texts()).toEqual([MESSAGES.registrationBanned('15 d', '16 Jun 2026 at 12:00', 'UTC')]);
		expect(h.last().buttons).toBeUndefined();
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toMatchObject({
			failed_registrations: 3,
			banned_until: addDays(T0, 15),
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			pending_code_message_id: null,
		});
	});
});

describe('choose_alert step', () => {
	it('answers M7 to any other message', async () => {
		const h = new Harness();
		await reachChooseAlert(h);
		h.clear();
		const before = await snapshot();

		await h.other();

		expect(h.texts()).toEqual([MESSAGES.chooseAlert]);
		expect(await snapshot()).toEqual(before);
	});

	it('answers M9 then M7 to /register', async () => {
		const h = new Harness();
		await reachChooseAlert(h);
		h.clear();

		await h.register('another1234');

		expect(h.texts()).toEqual([MESSAGES.registrationInProgress, MESSAGES.chooseAlert]);
	});

	it('/newcode sends a new code (M5), counts no failure and goes back to save_code', async () => {
		const h = new Harness();
		const first = await reachChooseAlert(h);
		h.clear();

		await h.newcode();

		const message = h.last();
		expect(message.text).toBe(MESSAGES.recoveryCode(NAME, codeOf(message)));
		expect(codeOf(message)).not.toBe(first.code);
		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row).toMatchObject({
			failed_registrations: 0,
			pending_step: PENDING_STEP.saveCode,
			pending_code_message_id: message.id,
		});
		expect(row?.pending_code_hash).toBe(await hashRecoveryCode(codeOf(message)));

		// The new code message is the one whose button now counts.
		h.clear();
		await h.press(CALLBACK.savedCode, first.messageId);
		expect(h.texts()).toEqual([MESSAGES.saveCodeReminder]);
	});

	it('/newcode retries to delete an old code message that could not be deleted before', async () => {
		const h = new Harness();
		const { messageId } = await reachSaveCode(h);
		h.failDelete = true;
		await h.press(CALLBACK.savedCode, messageId);
		h.failDelete = false;
		h.clear();

		await h.newcode();

		expect(h.deleted).toEqual([messageId]);
	});

	it.each([
		['every wrong try', CALLBACK.alertEveryTry, 0],
		['only when it locks', CALLBACK.alertOnLock, 1],
	])('choosing "%s" creates the account and answers M8', async (_label, data, expectedAlert) => {
		const h = new Harness();
		const { code } = await reachChooseAlert(h);
		h.clear();
		h.now = addMinutes(T0, 3);

		await h.press(data);

		expect(h.texts()).toEqual([MESSAGES.registrationDone]);

		const users = await allRows('users');
		expect(users).toHaveLength(1);
		expect(users[0]).toMatchObject({
			tg_id: TG_ID,
			username: NAME,
			recovery_code_hash: await hashRecoveryCode(code),
			alert_per_lockout: expectedAlert,
			banned: 0,
			created_at: h.now,
		});

		const history = await allRows('tg_id_history');
		expect(history).toHaveLength(1);
		expect(history[0]).toMatchObject({ tg_id: TG_ID, user_id: users[0].id, created_at: h.now, ended_at: null, ended_by: null });

		const states = await allRows('latest_tg_state');
		expect(states).toHaveLength(1);
		expect(states[0]).toMatchObject({
			user_created: 1,
			banned_until: null,
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			pending_code_message_id: null,
			ended_at: null,
		});
	});

	it('ignores buttons of an old step and repeats M7', async () => {
		const h = new Harness();
		const { messageId } = await reachChooseAlert(h);
		h.clear();
		const before = await snapshot();

		await h.press(CALLBACK.keepUsername);
		await h.press(CALLBACK.cancelPending);
		await h.press(CALLBACK.savedCode, messageId);

		expect(h.texts()).toEqual(Array(3).fill(MESSAGES.chooseAlert));
		expect(await snapshot()).toEqual(before);
	});

	it('ignores an alert button pressed at another step', async () => {
		const h = new Harness();
		await h.register(NAME);
		h.clear();
		const before = await snapshot();

		await h.press(CALLBACK.alertEveryTry);

		expect(h.texts()).toEqual([MESSAGES.confirmUsername(NAME)]);
		expect(await snapshot()).toEqual(before);
	});

	it('answers M2 and clears the pending registration when the username was taken in the meantime', async () => {
		const h = new Harness();
		await reachChooseAlert(h);
		await insertOtherUser(NAME);
		h.clear();

		await h.press(CALLBACK.alertOnLock);

		expect(h.texts()).toEqual([MESSAGES.usernameTaken]);
		expect(await allRows('users')).toHaveLength(1);
		expect(await allRows('tg_id_history')).toHaveLength(0);
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toMatchObject({
			user_created: false,
			pending_username: null,
			pending_code_hash: null,
			pending_step: null,
			pending_created_at: null,
			pending_code_message_id: null,
		});
	});

	it('creates the account in a single batch: nothing is written when one statement fails', async () => {
		const h = new Harness();
		await reachChooseAlert(h);
		const before = await snapshot();

		await env.DB.prepare(
			`CREATE TRIGGER fail_history_insert BEFORE INSERT ON tg_id_history BEGIN SELECT RAISE(ABORT, 'simulated history failure'); END`,
		).run();
		try {
			await expect(h.press(CALLBACK.alertEveryTry)).rejects.toThrow(/simulated history failure/);
		} finally {
			await env.DB.prepare('DROP TRIGGER IF EXISTS fail_history_insert').run();
		}

		expect(await snapshot()).toEqual(before);
	});
});

describe('pending registration expiry', () => {
	it('a new /register <username> after 24 h answers M15 then M3 and restarts, keeping failed_registrations', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		await env.DB.prepare('UPDATE latest_tg_state SET failed_registrations = 1').run();
		const rowId = (await findOpenLatestTgStateByTgId(env.DB, TG_ID))?.id;
		h.clear();
		h.now = addHours(T0, 25);

		await h.register('bobby12345');

		expect(h.texts()).toEqual([MESSAGES.registrationExpired, MESSAGES.confirmUsername('bobby12345')]);
		const row = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(row).toMatchObject({
			id: rowId,
			failed_registrations: 1,
			pending_username: 'bobby12345',
			pending_step: PENDING_STEP.confirmUsername,
			pending_created_at: h.now,
			pending_code_hash: null,
			pending_code_message_id: null,
		});
	});

	it('answers M1 without writing when the username of the new /register is not valid', async () => {
		const h = new Harness();
		await reachSaveCode(h);
		h.clear();
		h.now = addHours(T0, 25);
		const before = await snapshot();

		await h.register('x');

		expect(h.texts()).toEqual([MESSAGES.usernameInvalid]);
		expect(await snapshot()).toEqual(before);
	});

	it('does not consume other messages, /newcode or buttons once the pending registration expired', async () => {
		const h = new Harness();
		const { messageId } = await reachSaveCode(h);
		h.clear();
		h.now = addHours(T0, 25);
		const before = await snapshot();

		expect(await h.other()).toBe(false);
		expect(await h.newcode()).toBe(false);
		expect(await h.press(CALLBACK.savedCode, messageId)).toBe(true);

		expect(h.sent).toEqual([]);
		expect(await snapshot()).toEqual(before);
	});
});

describe('outside a registration', () => {
	it('does not consume other messages, /newcode or buttons that are not registration buttons', async () => {
		const h = new Harness();
		const before = await snapshot();

		expect(await h.other()).toBe(false);
		expect(await h.newcode()).toBe(false);
		expect(await h.press('something:else')).toBe(false);

		expect(h.sent).toEqual([]);
		expect(await snapshot()).toEqual(before);
	});

	it('ignores registration buttons when there is no registration in progress', async () => {
		const h = new Harness();
		const before = await snapshot();

		for (const data of [CALLBACK.keepUsername, CALLBACK.savedCode, CALLBACK.alertOnLock, `${CALLBACK.banPrefix}${NAME}`]) {
			expect(await h.press(data, 1)).toBe(true);
		}

		expect(h.sent).toEqual([]);
		expect(await snapshot()).toEqual(before);
	});

	it('leaves /newcode and other messages of a connected user to the normal routing', async () => {
		await insertConnectedAccount();
		const h = new Harness();

		expect(await h.other()).toBe(false);
		expect(await h.newcode()).toBe(false);
	});
});

describe('connected account running /register', () => {
	it('checks the username first: M1, M2 (even for its own username), then M10, with no write', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		const before = await snapshot();

		await h.register(null);
		await h.register('x');
		await h.register('oldname12');
		await h.register(NAME);

		expect(h.texts()).toEqual([MESSAGES.usernameInvalid, MESSAGES.usernameInvalid, MESSAGES.usernameTaken, MESSAGES.alreadyHaveAccount]);
		expect(h.last().buttons).toEqual([
			[
				{ text: BUTTONS.continue, callbackData: `${CALLBACK.continuePrefix}${NAME}` },
				{ text: BUTTONS.cancel, callbackData: CALLBACK.abortReplacement },
			],
		]);
		expect(await snapshot()).toEqual(before);
	});

	it('Continue answers M11 with the masked username, with no write', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		const before = await snapshot();

		await h.press(`${CALLBACK.continuePrefix}${NAME}`);

		expect(h.texts()).toEqual([MESSAGES.confirmBanAccount('old***2')]);
		expect(h.last().buttons).toEqual([
			[
				{ text: BUTTONS.banAccount, callbackData: `${CALLBACK.banPrefix}${NAME}` },
				{ text: BUTTONS.cancel, callbackData: CALLBACK.abortReplacement },
			],
		]);
		expect(await snapshot()).toEqual(before);
	});

	it('Cancel at either warning answers M12, with no write', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		const before = await snapshot();

		await h.press(CALLBACK.abortReplacement);
		await h.press(CALLBACK.abortReplacement);

		expect(h.texts()).toEqual([MESSAGES.nothingChanged, MESSAGES.nothingChanged]);
		expect(await snapshot()).toEqual(before);
	});

	it('Yes, ban it replaces the account in one batch, then answers M3 with the requested username', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		h.now = addDays(T0, 2);

		await h.press(`${CALLBACK.banPrefix}${NAME}`);

		expect(h.texts()).toEqual([MESSAGES.confirmUsername(NAME)]);

		const users = await allRows('users');
		expect(users).toHaveLength(1);
		expect(users[0]).toMatchObject({
			id: 'user-old',
			tg_id: 0,
			banned: 1,
			banned_by: 'S',
			ban_reason: 'registered a new account',
			banned_at: h.now,
		});
		expect(await allRows('tg_id_history')).toEqual([
			expect.objectContaining({ id: 'hist-old', user_id: 'user-old', ended_at: h.now, ended_by: 'R' }),
		]);

		const states = await allRows('latest_tg_state');
		expect(states).toHaveLength(2);
		expect(states.find((row) => row.id === 'state-old')).toMatchObject({ user_created: 1, ended_at: h.now });
		const open = await findOpenLatestTgStateByTgId(env.DB, TG_ID);
		expect(open).toMatchObject({
			user_created: false,
			failed_registrations: 0,
			banned_until: null,
			pending_username: NAME,
			pending_step: PENDING_STEP.confirmUsername,
			pending_created_at: h.now,
			created_at: h.now,
		});
		expect(open?.id).not.toBe('state-old');
	});

	it('writes nothing when one statement of the replacement batch fails', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		const before = await snapshot();

		await env.DB.prepare(
			`CREATE TRIGGER fail_state_insert BEFORE INSERT ON latest_tg_state BEGIN SELECT RAISE(ABORT, 'simulated state failure'); END`,
		).run();
		try {
			await expect(h.press(`${CALLBACK.banPrefix}${NAME}`)).rejects.toThrow(/simulated state failure/);
		} finally {
			await env.DB.prepare('DROP TRIGGER IF EXISTS fail_state_insert').run();
		}

		expect(await snapshot()).toEqual(before);
	});

	it('answers M2 without banning when the username was taken since the first check', async () => {
		await insertConnectedAccount();
		await insertOtherUser(NAME);
		const h = new Harness();
		const before = await snapshot();

		await h.press(`${CALLBACK.banPrefix}${NAME}`);

		expect(h.texts()).toEqual([MESSAGES.usernameTaken]);
		expect(await snapshot()).toEqual(before);
	});

	it('ignores a stale Yes, ban it once the account is no longer connected', async () => {
		const h = new Harness();
		const before = await snapshot();

		await h.press(`${CALLBACK.banPrefix}${NAME}`);

		expect(h.sent).toEqual([]);
		expect(await snapshot()).toEqual(before);
	});

	it('goes through the whole new signup after the replacement', async () => {
		await insertConnectedAccount();
		const h = new Harness();
		await h.press(`${CALLBACK.banPrefix}${NAME}`);
		await h.press(CALLBACK.keepUsername);
		const code = h.last();
		await h.press(CALLBACK.savedCode, code.id);

		await h.press(CALLBACK.alertOnLock);

		expect(h.last().text).toBe(MESSAGES.registrationDone);
		const users = await allRows('users');
		expect(users.map((user) => [user.username, user.tg_id, user.banned])).toEqual(
			expect.arrayContaining([
				['oldname12', 0, 1],
				[NAME, TG_ID, 0],
			]),
		);
		expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toMatchObject({ user_created: true, pending_step: null });
	});
});

describe('blocks (/connect lockout and registration ban)', () => {
	const inputs: [string, (h: Harness) => Promise<boolean>][] = [
		['/register', (h) => h.register(NAME)],
		['/register without username', (h) => h.register(null)],
		['/newcode', (h) => h.newcode()],
		['other message', (h) => h.other()],
		['registration button', (h) => h.press(CALLBACK.keepUsername, 5)],
		['replacement button', (h) => h.press(`${CALLBACK.banPrefix}${NAME}`)],
		['unknown button', (h) => h.press('something:else')],
	];

	it.each(inputs)('answers M13 to a %s during a /connect lockout, with no write', async (_label, act) => {
		await insertConnectedAccount();
		await env.DB.prepare('INSERT INTO connect_guard (tg_id, attempts, stage, locked_until, created_at, updated_at) VALUES (?, 0, 1, ?, ?, ?)')
			.bind(TG_ID, addMinutes(T0, 30), T0, T0)
			.run();
		const h = new Harness();
		h.now = addMinutes(T0, 10);
		const before = await snapshot();

		expect(await act(h)).toBe(true);

		expect(h.texts()).toEqual([MESSAGES.connectLocked('20 min', '1 Jun 2026 at 12:30', 'UTC')]);
		expect(await snapshot()).toEqual(before);
	});

	it('shows the lockout end in the time zone of the user', async () => {
		await insertConnectedAccount('oldname12', 'Asia/Beirut');
		await env.DB.prepare('INSERT INTO connect_guard (tg_id, attempts, stage, locked_until, created_at, updated_at) VALUES (?, 0, 2, ?, ?, ?)')
			.bind(TG_ID, addMinutes(addHours(T0, 5), 20), T0, T0)
			.run();
		const h = new Harness();

		await h.other();

		expect(h.texts()).toEqual([MESSAGES.connectLocked('5 h 20 min', '1 Jun 2026 at 20:20', 'Asia/Beirut')]);
	});

	describe('registration ban', () => {
		async function bannedHarness() {
			const h = new Harness();
			await reachSaveCode(h);
			await h.newcode();
			await h.newcode();
			await h.newcode();
			h.clear();
			h.now = addHours(T0, 1);
			return h;
		}

		it.each(inputs)('answers M14 to a %s, with no write', async (_label, act) => {
			const h = await bannedHarness();
			const before = await snapshot();

			expect(await act(h)).toBe(true);

			expect(h.texts()).toEqual([MESSAGES.registrationBanned('14 d 23 h', '16 Jun 2026 at 12:00', 'UTC')]);
			expect(await snapshot()).toEqual(before);
		});

		it('lets the user register again once the ban is over', async () => {
			const h = await bannedHarness();
			h.now = addDays(T0, 15);

			await h.register(NAME);

			expect(h.texts()).toEqual([MESSAGES.confirmUsername(NAME)]);
			expect(await findOpenLatestTgStateByTgId(env.DB, TG_ID)).toMatchObject({
				failed_registrations: 0,
				banned_until: null,
				pending_step: PENDING_STEP.confirmUsername,
			});
		});
	});
});
