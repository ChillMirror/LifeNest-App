import { createAccountFromPending, replaceConnectedAccount } from '../db/accounts';
import { findConnectGuardByTgId } from '../db/connectGuard';
import { findOpenLatestTgStateByTgId, saveLatestTgState, type LatestTgStateRow } from '../db/latestTgState';
import { findUserAccountByTgId, usernameExists, type UserAccountRow } from '../db/users';
import { describeBlockEnd } from '../lib/blockTime';
import {
	clearPendingRegistration,
	confirmRegistrationReplacement,
	decideRegistrationStart,
	recordRegistrationNewCode,
	type RegistrationStartUnlockedDecision,
	type RegistrationState,
} from '../lib/registrationGuard';
import { generateRecoveryCode, hashRecoveryCode } from '../lib/recoveryCode';
import { maskUsername, validateUsername } from '../lib/username';
import type { UtcTimestamp } from '../lib/utcTimestamp';
import { BUTTONS, MESSAGES } from '../telegram/messages';

export const PENDING_STEP = {
	confirmUsername: 'confirm_username',
	saveCode: 'save_code',
	chooseAlert: 'choose_alert',
} as const;

export const CALLBACK = {
	keepUsername: 'reg:keep',
	cancelPending: 'reg:cancel',
	savedCode: 'reg:saved',
	alertEveryTry: 'reg:alert:0',
	alertOnLock: 'reg:alert:1',
	continuePrefix: 'reg:continue:',
	banPrefix: 'reg:ban:',
	abortReplacement: 'reg:abort',
} as const;

export type RegistrationButton = { text: string; callbackData: string } | { text: string; copyText: string };

// Telegram side effects, injected so the flow can run (and be tested) without the Telegram API.
export interface RegistrationIO {
	// Sends a message and returns its Telegram message id.
	send(text: string, buttons?: RegistrationButton[][]): Promise<number>;
	deleteMessage(messageId: number): Promise<void>;
}

export type RegistrationInput =
	| { kind: 'register'; arg: string | null }
	| { kind: 'newcode' }
	| { kind: 'callback'; data: string; messageId: number | null }
	| { kind: 'other' };

export interface RegistrationDeps {
	db: D1Database;
	tgId: number;
	now: UtcTimestamp;
	io: RegistrationIO;
}

interface FlowContext extends RegistrationDeps {
	state: LatestTgStateRow | null;
	account: UserAccountRow | null;
	decision: RegistrationStartUnlockedDecision;
}

const CONNECTED_CALLBACKS = (data: string): boolean =>
	data === CALLBACK.abortReplacement || data.startsWith(CALLBACK.continuePrefix) || data.startsWith(CALLBACK.banPrefix);

function confirmUsernameButtons(): RegistrationButton[][] {
	return [
		[
			{ text: BUTTONS.keepUsername, callbackData: CALLBACK.keepUsername },
			{ text: BUTTONS.cancel, callbackData: CALLBACK.cancelPending },
		],
	];
}

function codeButtons(code: string): RegistrationButton[][] {
	return [
		[
			{ text: BUTTONS.copyCode, copyText: code },
			{ text: BUTTONS.savedCode, callbackData: CALLBACK.savedCode },
		],
	];
}

function alertButtons(): RegistrationButton[][] {
	return [
		[
			{ text: BUTTONS.alertEveryTry, callbackData: CALLBACK.alertEveryTry },
			{ text: BUTTONS.alertOnLock, callbackData: CALLBACK.alertOnLock },
		],
	];
}

async function safeDeleteMessage(io: RegistrationIO, messageId: number): Promise<boolean> {
	try {
		await io.deleteMessage(messageId);
		return true;
	} catch {
		console.warn('Could not delete a recovery code message');
		return false;
	}
}

async function saveState(c: FlowContext, next: RegistrationState): Promise<void> {
	await saveLatestTgState(c.db, c.tgId, c.state, { state: next, shouldWrite: true }, c.now);
}

function requirePending(c: FlowContext): LatestTgStateRow {
	if (c.state === null) {
		throw new Error('Expected an open latest_tg_state row for a pending registration');
	}
	return c.state;
}

async function sendBlockMessage(
	c: Pick<FlowContext, 'io' | 'now'>,
	kind: 'connect_locked' | 'banned',
	until: UtcTimestamp,
	timezone: string | null,
): Promise<void> {
	const { remaining, date, timezone: zone } = describeBlockEnd(until, c.now, timezone);
	const text = kind === 'connect_locked' ? MESSAGES.connectLocked(remaining, date, zone) : MESSAGES.registrationBanned(remaining, date, zone);
	await c.io.send(text);
}

async function sendStepQuestion(c: FlowContext, state: RegistrationState): Promise<void> {
	switch (state.pending_step) {
		case PENDING_STEP.confirmUsername:
			if (state.pending_username === null) {
				throw new Error('pending_username is missing at confirm_username');
			}
			await c.io.send(MESSAGES.confirmUsername(state.pending_username), confirmUsernameButtons());
			return;
		case PENDING_STEP.saveCode:
			await c.io.send(MESSAGES.saveCodeReminder);
			return;
		case PENDING_STEP.chooseAlert:
			await c.io.send(MESSAGES.chooseAlert, alertButtons());
			return;
		default:
			throw new Error(`Unknown pending_step: ${state.pending_step}`);
	}
}

// Opens a pending registration at confirm_username and asks for confirmation (M3).
async function startPending(c: FlowContext, username: string): Promise<void> {
	await saveState(c, {
		...c.decision.state,
		pending_username: username,
		pending_code_hash: null,
		pending_step: PENDING_STEP.confirmUsername,
		pending_created_at: c.now,
		pending_code_message_id: null,
		updated_at: c.now,
	});
	await c.io.send(MESSAGES.confirmUsername(username), confirmUsernameButtons());
}

// Sends a fresh code (M5), stores only its hash and the message id, goes to save_code,
// then deletes the previous code message (if any). A failed deletion is ignored.
async function issueNewCode(c: FlowContext, base: RegistrationState): Promise<void> {
	const previousMessageId = requirePending(c).pending_code_message_id;
	if (base.pending_username === null) {
		throw new Error('pending_username is missing when issuing a recovery code');
	}

	const code = generateRecoveryCode();
	const hash = await hashRecoveryCode(code);
	const messageId = await c.io.send(MESSAGES.recoveryCode(base.pending_username, code), codeButtons(code));

	await saveState(c, {
		...base,
		pending_step: PENDING_STEP.saveCode,
		pending_code_hash: hash,
		pending_code_message_id: messageId,
		updated_at: c.now,
	});

	if (previousMessageId !== null) {
		await safeDeleteMessage(c.io, previousMessageId);
	}
}

async function handleRegisterCommand(c: FlowContext, arg: string | null): Promise<void> {
	if (c.decision.event === 'resume_pending') {
		await c.io.send(MESSAGES.registrationInProgress);
		await sendStepQuestion(c, requirePending(c));
		return;
	}

	const validation = arg === null ? null : validateUsername(arg);
	if (validation === null || !validation.ok) {
		await c.io.send(MESSAGES.usernameInvalid);
		return;
	}

	if (await usernameExists(c.db, validation.username)) {
		await c.io.send(MESSAGES.usernameTaken);
		return;
	}

	if (c.decision.event === 'confirmation_required') {
		await c.io.send(MESSAGES.alreadyHaveAccount, [
			[
				{ text: BUTTONS.continue, callbackData: `${CALLBACK.continuePrefix}${validation.username}` },
				{ text: BUTTONS.cancel, callbackData: CALLBACK.abortReplacement },
			],
		]);
		return;
	}

	if (c.decision.event === 'restart_after_pending_expiry') {
		await c.io.send(MESSAGES.registrationExpired);
	}
	await startPending(c, validation.username);
}

async function handleNewCode(c: FlowContext): Promise<void> {
	const state = requirePending(c);

	switch (state.pending_step) {
		case PENDING_STEP.confirmUsername:
			await sendStepQuestion(c, state);
			return;
		case PENDING_STEP.chooseAlert:
			await issueNewCode(c, state);
			return;
		case PENDING_STEP.saveCode: {
			const recorded = recordRegistrationNewCode(state, c.now);
			if (recorded.event === 'ban_applied') {
				await saveState(c, recorded.state);
				await sendBlockMessage(c, 'banned', recorded.state.banned_until ?? c.now, c.account?.timezone ?? null);
				return;
			}
			if (recorded.event === 'failed_registration_recorded') {
				await issueNewCode(c, recorded.state);
				return;
			}
			throw new Error(`Unexpected /newcode event: ${recorded.event}`);
		}
		default:
			throw new Error(`Unknown pending_step: ${state.pending_step}`);
	}
}

async function createAccount(c: FlowContext, state: LatestTgStateRow, alertPerLockout: 0 | 1): Promise<void> {
	if (state.pending_username === null || state.pending_code_hash === null) {
		throw new Error('Pending registration is incomplete at choose_alert');
	}

	const result = await createAccountFromPending(c.db, {
		tgId: c.tgId,
		current: state,
		username: state.pending_username,
		recoveryCodeHash: state.pending_code_hash,
		alertPerLockout,
		now: c.now,
	});

	if (result === 'username_taken') {
		await saveState(c, clearPendingRegistration(state, c.now));
		await c.io.send(MESSAGES.usernameTaken);
		return;
	}

	await c.io.send(MESSAGES.registrationDone);
}

async function handlePendingCallback(c: FlowContext, data: string, messageId: number | null): Promise<void> {
	const state = requirePending(c);
	const step = state.pending_step;

	if (step === PENDING_STEP.confirmUsername && data === CALLBACK.keepUsername) {
		await issueNewCode(c, state);
		return;
	}

	if (step === PENDING_STEP.confirmUsername && data === CALLBACK.cancelPending) {
		await saveState(c, clearPendingRegistration(state, c.now));
		await c.io.send(MESSAGES.registrationCancelled);
		return;
	}

	// Only the button of the current code message counts: older code messages are ignored.
	if (step === PENDING_STEP.saveCode && data === CALLBACK.savedCode && messageId !== null && messageId === state.pending_code_message_id) {
		const deleted = await safeDeleteMessage(c.io, messageId);
		await saveState(c, {
			...state,
			pending_step: PENDING_STEP.chooseAlert,
			pending_code_message_id: deleted ? null : state.pending_code_message_id,
			updated_at: c.now,
		});
		await c.io.send(MESSAGES.chooseAlert, alertButtons());
		return;
	}

	if (step === PENDING_STEP.chooseAlert && (data === CALLBACK.alertEveryTry || data === CALLBACK.alertOnLock)) {
		await createAccount(c, state, data === CALLBACK.alertEveryTry ? 0 : 1);
		return;
	}

	// Button of an old message (old code, old step): change nothing and repeat the current question.
	await sendStepQuestion(c, state);
}

async function handleConnectedCallback(c: FlowContext, data: string): Promise<void> {
	if (data === CALLBACK.abortReplacement) {
		await c.io.send(MESSAGES.nothingChanged);
		return;
	}

	if (c.account === null) {
		return;
	}

	if (data.startsWith(CALLBACK.continuePrefix)) {
		const validation = validateUsername(data.slice(CALLBACK.continuePrefix.length));
		if (!validation.ok) {
			return;
		}
		await c.io.send(MESSAGES.confirmBanAccount(maskUsername(c.account.username)), [
			[
				{ text: BUTTONS.banAccount, callbackData: `${CALLBACK.banPrefix}${validation.username}` },
				{ text: BUTTONS.cancel, callbackData: CALLBACK.abortReplacement },
			],
		]);
		return;
	}

	const validation = validateUsername(data.slice(CALLBACK.banPrefix.length));
	if (!validation.ok || c.state === null) {
		return;
	}

	if (await usernameExists(c.db, validation.username)) {
		await c.io.send(MESSAGES.usernameTaken);
		return;
	}

	const replacement = confirmRegistrationReplacement(c.state, c.now, null);
	if (replacement.event !== 'replace_account') {
		return;
	}

	await replaceConnectedAccount(c.db, {
		tgId: c.tgId,
		current: c.state,
		previousUserId: c.account.id,
		previousAccount: replacement.previousAccount,
		nextState: {
			...replacement.state,
			pending_username: validation.username,
			pending_step: PENDING_STEP.confirmUsername,
			pending_created_at: c.now,
		},
		now: c.now,
	});
	await c.io.send(MESSAGES.confirmUsername(validation.username), confirmUsernameButtons());
}

// Handles one update of the /register flow. Returns true when the update was consumed
// (an answer was sent or deliberately ignored), false when the normal bot routing should continue.
export async function handleRegistration(deps: RegistrationDeps, input: RegistrationInput): Promise<boolean> {
	const { db, tgId, now, io } = deps;

	const [state, guard, account] = await Promise.all([
		findOpenLatestTgStateByTgId(db, tgId),
		findConnectGuardByTgId(db, tgId),
		findUserAccountByTgId(db, tgId),
	]);

	const decision = decideRegistrationStart(state, now, guard);
	const timezone = account?.timezone ?? null;

	// Blocks (/connect lockout M13, registration ban M14) answer everything and write nothing.
	if (decision.event === 'connect_locked') {
		await sendBlockMessage({ io, now }, 'connect_locked', decision.blockedUntil, timezone);
		return true;
	}
	if (decision.event === 'banned') {
		await sendBlockMessage({ io, now }, 'banned', decision.state.banned_until ?? now, timezone);
		return true;
	}

	const c: FlowContext = { db, tgId, now, io, state, account, decision };
	const inProgress = decision.event === 'resume_pending';

	switch (input.kind) {
		case 'register':
			await handleRegisterCommand(c, input.arg);
			return true;

		case 'newcode':
			if (!inProgress) {
				return false;
			}
			await handleNewCode(c);
			return true;

		case 'other':
			if (!inProgress) {
				return false;
			}
			await sendStepQuestion(c, requirePending(c));
			return true;

		case 'callback':
			if (!input.data.startsWith('reg:')) {
				return false;
			}
			if (CONNECTED_CALLBACKS(input.data)) {
				if (decision.event === 'confirmation_required') {
					await handleConnectedCallback(c, input.data);
				} else if (inProgress) {
					await sendStepQuestion(c, requirePending(c));
				}
				return true;
			}
			if (inProgress) {
				await handlePendingCallback(c, input.data, input.messageId);
			}
			return true;
	}
}
