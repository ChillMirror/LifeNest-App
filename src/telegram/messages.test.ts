import { describe, expect, it } from 'vitest';
import { MESSAGES } from './messages';

describe('registration messages (exact texts)', () => {
	it('M1 and M2 keep <username> as written', () => {
		expect(MESSAGES.usernameInvalid).toBe(
			"Hmm, that username won't fit in the nest 🌱\nPick one with 8 to 24 characters, letters (a-z) and numbers only, then send:\n/register <username> 🌿",
		);
		expect(MESSAGES.usernameTaken).toBe('Oh, that nest is already taken 🪺\nTry another username and send:\n/register <username> 🌿');
	});

	it('M3', () => {
		expect(MESSAGES.confirmUsername('alice1234')).toBe(
			"You picked: alice1234 🌿\nChoose it with care: you won't be able to change it yourself later ☕\n\nShall we keep it?",
		);
	});

	it('M4 keeps <username> as written', () => {
		expect(MESSAGES.registrationCancelled).toBe("No worries, nothing was saved 🍃\nWhenever you're ready, send:\n/register <username> 🌿");
	});

	it('M5', () => {
		expect(MESSAGES.recoveryCode('alice1234', 'ABCD-EFGH-JKMN-PQRS')).toBe(
			'Here\'s your key to the nest 🔑\n\nUsername: alice1234\nCode: ABCD-EFGH-JKMN-PQRS\n\nKeep it somewhere safe: you\'ll need both to get your account back on another Telegram. Once you tap "I saved it", this message disappears ☕',
		);
	});

	it('M6 to M9', () => {
		expect(MESSAGES.saveCodeReminder).toBe(
			'One little step first 🌱\nSave your code, then tap "I saved it" on the message above.\n\nIf the button won\'t work, send /newcode and I\'ll give you a fresh one 🔑',
		);
		expect(MESSAGES.chooseAlert).toBe(
			'Saved, lovely ☕\nOne last thing: if someone tries to get into your account and fails, when should I warn you?',
		);
		expect(MESSAGES.registrationDone).toBe("You're all set 🌿 Your nest is ready!\n\nSoon you'll be able to log your mood right here ☕");
		expect(MESSAGES.registrationInProgress).toBe("You're already halfway there 🌱\nLet's finish this one first, here's where we were 👇");
	});

	it('M10 to M12', () => {
		expect(MESSAGES.alreadyHaveAccount).toBe('Hold on 🌿 You already have a nest here.\n\nDo you really want to create a new account?');
		expect(MESSAGES.confirmBanAccount('abc***z')).toBe(
			"Last check ⚠️\nYour account abc***z will be banned for good. There's no undo, even if you don't finish the new signup 🍂",
		);
		expect(MESSAGES.nothingChanged).toBe('Phew, nothing changed 🍃\nYour nest is right where you left it ☕');
	});

	it('M13 to M15', () => {
		expect(MESSAGES.connectLocked('5 h 20 min', '27 Dec 2026 at 14:30', 'UTC')).toBe(
			"Let's take a little break 🌙\nToo many wrong tries. You can try again in 5 h 20 min, on 27 Dec 2026 at 14:30 (UTC) 🌿",
		);
		expect(MESSAGES.registrationBanned('14 d 3 h', '10 Jan 2027 at 15:00', 'Asia/Beirut')).toBe(
			'This nest needs a long rest 🍂\nToo many new codes. You can try again in 14 d 3 h, on 10 Jan 2027 at 15:00 (Asia/Beirut) 🌿',
		);
		expect(MESSAGES.registrationExpired).toBe("Your last signup took a little nap and expired 🍃\nLet's start fresh!");
	});
});
