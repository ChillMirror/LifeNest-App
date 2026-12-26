export const MESSAGES = {
	startUnregistered: [
		'Hey there 🌿 Welcome to LifeNest, your cozy little corner to check in with yourself.',
		'',
		"I'll gently remind you to log how you're feeling, and keep it all safe so you can look back whenever you like ☕",
		'',
		'To get started, pick a username and send:',
		'/register <username>',
		'',
		'It needs 8 to 24 characters: letters (a-z) and numbers only 🌙',
	].join('\n'),

	startRegistered: 'Welcome back 🌿 So nice to see you again ☕',

	freeTextUnregistered: [
		"Hmm, I don't think we've met yet 🌱",
		"To get cozy, send /register <username> and I'll set you up. Or send /start if you'd like the quick tour again ✨",
	].join('\n'),

	freeTextIdle: ["I'm not sure what to do with that one yet 🌿", "Soon you'll be able to log your mood right here ☕"].join('\n'),

	error: ['Oops, something went wrong on my side 🌧️', 'Please try again in a moment ☕'].join('\n'),

	// M1
	usernameInvalid: [
		"Hmm, that username won't fit in the nest 🌱",
		'Pick one with 8 to 24 characters, letters (a-z) and numbers only, then send:',
		'/register <username> 🌿',
	].join('\n'),

	// M2
	usernameTaken: ['Oh, that nest is already taken 🪺', 'Try another username and send:', '/register <username> 🌿'].join('\n'),

	// M3
	confirmUsername: (username: string) =>
		[`You picked: ${username} 🌿`, "Choose it with care: you won't be able to change it yourself later ☕", '', 'Shall we keep it?'].join('\n'),

	// M4
	registrationCancelled: ['No worries, nothing was saved 🍃', "Whenever you're ready, send:", '/register <username> 🌿'].join('\n'),

	// M5
	recoveryCode: (username: string, code: string) =>
		[
			"Here's your key to the nest 🔑",
			'',
			`Username: ${username}`,
			`Code: ${code}`,
			'',
			`Keep it somewhere safe: you'll need both to get your account back on another Telegram. Once you tap "I saved it", this message disappears ☕`,
		].join('\n'),

	// M6
	saveCodeReminder: [
		'One little step first 🌱',
		'Save your code, then tap "I saved it" on the message above.',
		'',
		"If the button won't work, send /newcode and I'll give you a fresh one 🔑",
	].join('\n'),

	// M7
	chooseAlert: ['Saved, lovely ☕', 'One last thing: if someone tries to get into your account and fails, when should I warn you?'].join('\n'),

	// M8
	registrationDone: ["You're all set 🌿 Your nest is ready!", '', "Soon you'll be able to log your mood right here ☕"].join('\n'),

	// M9
	registrationInProgress: ["You're already halfway there 🌱", "Let's finish this one first, here's where we were 👇"].join('\n'),

	// M10
	alreadyHaveAccount: ['Hold on 🌿 You already have a nest here.', '', 'Do you really want to create a new account?'].join('\n'),

	// M11
	confirmBanAccount: (maskedUsername: string) =>
		['Last check ⚠️', `Your account ${maskedUsername} will be banned for good. There's no undo, even if you don't finish the new signup 🍂`].join(
			'\n',
		),

	// M12
	nothingChanged: ['Phew, nothing changed 🍃', 'Your nest is right where you left it ☕'].join('\n'),

	// M13
	connectLocked: (remaining: string, date: string, timezone: string) =>
		["Let's take a little break 🌙", `Too many wrong tries. You can try again in ${remaining}, on ${date} (${timezone}) 🌿`].join('\n'),

	// M14
	registrationBanned: (remaining: string, date: string, timezone: string) =>
		['This nest needs a long rest 🍂', `Too many new codes. You can try again in ${remaining}, on ${date} (${timezone}) 🌿`].join('\n'),

	// M15
	registrationExpired: ['Your last signup took a little nap and expired 🍃', "Let's start fresh!"].join('\n'),
} as const;

export const BUTTONS = {
	keepUsername: '✅ Keep it',
	cancel: '✖️ Cancel',
	copyCode: '📋 Copy code',
	savedCode: '✅ I saved it',
	alertEveryTry: '🔔 Every wrong try',
	alertOnLock: '🔒 Only when it locks',
	continue: '➡️ Continue',
	banAccount: '⚠️ Yes, ban it',
} as const;
