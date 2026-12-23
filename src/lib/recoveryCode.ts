import { constantTimeEqual } from './webhookSecret';

// Digits 2-9 and letters A-Z without I, L and O: 31 characters.
export const RECOVERY_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

const BLOCK_COUNT = 4;
const BLOCK_LENGTH = 4;
const CODE_CHARS = BLOCK_COUNT * BLOCK_LENGTH;

// Largest multiple of 31 that fits in a byte (8 * 31): bytes >= 248 are rejected to avoid modulo bias.
const REJECTION_LIMIT = 248;

const FORMAT_REGEX = /^[2-9A-HJKMNP-Z]{4}(?:-[2-9A-HJKMNP-Z]{4}){3}$/;

export type RandomBytesSource = (length: number) => Uint8Array;

const cryptoRandomBytes: RandomBytesSource = (length) => crypto.getRandomValues(new Uint8Array(length));

export function generateRecoveryCode(randomBytes: RandomBytesSource = cryptoRandomBytes): string {
	const chars: string[] = [];

	while (chars.length < CODE_CHARS) {
		const bytes = randomBytes(CODE_CHARS * 2);
		if (bytes.length === 0) {
			throw new Error('Random source returned no bytes');
		}
		for (const byte of bytes) {
			if (byte >= REJECTION_LIMIT) continue;
			chars.push(RECOVERY_CODE_ALPHABET[byte % RECOVERY_CODE_ALPHABET.length]);
			if (chars.length === CODE_CHARS) break;
		}
	}

	const blocks: string[] = [];
	for (let i = 0; i < CODE_CHARS; i += BLOCK_LENGTH) {
		blocks.push(chars.slice(i, i + BLOCK_LENGTH).join(''));
	}
	return blocks.join('-');
}

export function normalizeRecoveryCode(input: string): string {
	return input.toUpperCase();
}

export function isValidRecoveryCodeFormat(input: string): boolean {
	return FORMAT_REGEX.test(normalizeRecoveryCode(input));
}

export async function hashRecoveryCode(input: string): Promise<string> {
	const normalized = normalizeRecoveryCode(input);
	if (!isValidRecoveryCodeFormat(normalized)) {
		throw new Error('Invalid recovery code format: expected XXXX-XXXX-XXXX-XXXX');
	}

	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(normalized));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

// Returns false (without throwing) when the input does not have a valid format.
export async function verifyRecoveryCode(input: string, storedHash: string): Promise<boolean> {
	if (!isValidRecoveryCodeFormat(input)) {
		return false;
	}
	return constantTimeEqual(await hashRecoveryCode(input), storedHash);
}
