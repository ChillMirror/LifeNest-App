export type UsernameValidationError = 'too_short' | 'too_long' | 'invalid_characters';

export type UsernameValidationResult = { ok: true; username: string } | { ok: false; reason: UsernameValidationError };

export const USERNAME_MIN_LENGTH = 8;
export const USERNAME_MAX_LENGTH = 24;

export function normalizeUsername(input: string): string {
	return input.toLowerCase();
}

export function validateUsername(input: string): UsernameValidationResult {
	const username = normalizeUsername(input);

	if (/[^a-z0-9]/.test(username)) {
		return { ok: false, reason: 'invalid_characters' };
	}
	if (username.length < USERNAME_MIN_LENGTH) {
		return { ok: false, reason: 'too_short' };
	}
	if (username.length > USERNAME_MAX_LENGTH) {
		return { ok: false, reason: 'too_long' };
	}
	return { ok: true, username };
}

// Assumes a valid username: first 3 characters, "***", last character (e.g. abc***z).
export function maskUsername(username: string): string {
	return `${username.slice(0, 3)}***${username.slice(-1)}`;
}
