import { describe, expect, it } from 'vitest';
import {
	RECOVERY_CODE_ALPHABET,
	generateRecoveryCode,
	hashRecoveryCode,
	isValidRecoveryCodeFormat,
	normalizeRecoveryCode,
	verifyRecoveryCode,
} from './recoveryCode';

const SAMPLE_CODE = 'ABCD-EFGH-JKMN-PQRS';
// SHA-256 of "ABCD-EFGH-JKMN-PQRS", computed independently with Node's crypto module.
const SAMPLE_HASH = '09d86d1ecd87abe2ce28cbfd4310bc89f05079c4a9acfe40a2bcaceef1c99f19';

function sourceFrom(values: number[]) {
	let position = 0;
	return (length: number) => {
		const out = new Uint8Array(length);
		for (let i = 0; i < length; i++) {
			out[i] = values[position++ % values.length];
		}
		return out;
	};
}

describe('alphabet', () => {
	it('has 31 characters without 0, 1, I, L, O', () => {
		expect(RECOVERY_CODE_ALPHABET).toHaveLength(31);
		expect(new Set(RECOVERY_CODE_ALPHABET).size).toBe(31);
		for (const forbidden of '01ILO') {
			expect(RECOVERY_CODE_ALPHABET).not.toContain(forbidden);
		}
	});
});

describe('generateRecoveryCode', () => {
	it('uses the exact XXXX-XXXX-XXXX-XXXX format', () => {
		expect(generateRecoveryCode()).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
	});

	it('only produces allowed characters over many codes', () => {
		for (let i = 0; i < 2000; i++) {
			const code = generateRecoveryCode();
			expect(code).toHaveLength(19);
			expect(code).not.toMatch(/[01ILO]/);
			expect(isValidRecoveryCodeFormat(code)).toBe(true);
		}
	});

	it('produces a known code from an injected source', () => {
		const bytes = Uint8Array.from({ length: 32 }, (_, i) => i);
		expect(generateRecoveryCode(() => bytes)).toBe('2345-6789-ABCD-EFGH');
	});

	it('uses byte modulo 31', () => {
		// 31 % 31 = 0 -> '2', 247 % 31 = 30 -> 'Z'
		expect(generateRecoveryCode(sourceFrom([31]))).toBe('2222-2222-2222-2222');
		expect(generateRecoveryCode(sourceFrom([247]))).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ');
	});

	it('rejects bytes >= 248 (no modulo bias)', () => {
		const bytes = Uint8Array.from([255, 248, 247, ...Array.from({ length: 29 }, (_, i) => i)]);
		expect(generateRecoveryCode(() => bytes)).toBe('Z234-5678-9ABC-DEFG');
	});

	it('keeps asking the source when too many bytes are rejected', () => {
		let calls = 0;
		const source = (length: number) => {
			calls++;
			return new Uint8Array(length).fill(calls < 3 ? 250 : 5);
		};
		expect(generateRecoveryCode(source)).toBe('7777-7777-7777-7777');
		expect(calls).toBe(3);
	});
});

describe('normalizeRecoveryCode', () => {
	it('only upper-cases', () => {
		expect(normalizeRecoveryCode('abcd-efgh-jkmn-pqrs')).toBe(SAMPLE_CODE);
		expect(normalizeRecoveryCode(' abcd efgh ')).toBe(' ABCD EFGH ');
	});
});

describe('isValidRecoveryCodeFormat', () => {
	it('accepts the exact format, in upper or lower case', () => {
		expect(isValidRecoveryCodeFormat(SAMPLE_CODE)).toBe(true);
		expect(isValidRecoveryCodeFormat(SAMPLE_CODE.toLowerCase())).toBe(true);
	});

	it('rejects missing dashes, spaces and surrounding whitespace', () => {
		expect(isValidRecoveryCodeFormat('ABCDEFGHJKMNPQRS')).toBe(false);
		expect(isValidRecoveryCodeFormat('ABCD EFGH JKMN PQRS')).toBe(false);
		expect(isValidRecoveryCodeFormat(` ${SAMPLE_CODE}`)).toBe(false);
		expect(isValidRecoveryCodeFormat(`${SAMPLE_CODE} `)).toBe(false);
		expect(isValidRecoveryCodeFormat(`${SAMPLE_CODE}\n`)).toBe(false);
	});

	it('rejects wrong lengths and block layouts', () => {
		expect(isValidRecoveryCodeFormat('')).toBe(false);
		expect(isValidRecoveryCodeFormat('ABCD-EFGH-JKMN')).toBe(false);
		expect(isValidRecoveryCodeFormat('ABCD-EFGH-JKMN-PQRS-TUVW')).toBe(false);
		expect(isValidRecoveryCodeFormat('ABC-DEFGH-JKMN-PQRS')).toBe(false);
	});

	it('rejects forbidden characters 0, 1, I, L, O', () => {
		for (const c of '01ILOil') {
			expect(isValidRecoveryCodeFormat(`ABCD-EFGH-JKMN-PQR${c}`)).toBe(false);
		}
	});
});

describe('hashRecoveryCode', () => {
	it('matches a known SHA-256 test vector (64 lowercase hex chars)', async () => {
		const hash = await hashRecoveryCode(SAMPLE_CODE);
		expect(hash).toBe(SAMPLE_HASH);
		expect(hash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('gives the same hash for lower and upper case', async () => {
		expect(await hashRecoveryCode(SAMPLE_CODE.toLowerCase())).toBe(SAMPLE_HASH);
	});

	it('throws a clear error on an invalid format', async () => {
		await expect(hashRecoveryCode('ABCD-EFGH')).rejects.toThrow('Invalid recovery code format');
		await expect(hashRecoveryCode('ABCDEFGHJKMNPQRS')).rejects.toThrow('Invalid recovery code format');
	});
});

describe('verifyRecoveryCode', () => {
	it('accepts the right code, in any case', async () => {
		expect(await verifyRecoveryCode(SAMPLE_CODE, SAMPLE_HASH)).toBe(true);
		expect(await verifyRecoveryCode(SAMPLE_CODE.toLowerCase(), SAMPLE_HASH)).toBe(true);
	});

	it('rejects a wrong code', async () => {
		expect(await verifyRecoveryCode('ABCD-EFGH-JKMN-PQRT', SAMPLE_HASH)).toBe(false);
	});

	it('rejects an invalid format without throwing', async () => {
		expect(await verifyRecoveryCode('ABCDEFGHJKMNPQRS', SAMPLE_HASH)).toBe(false);
	});

	it('rejects a wrong or truncated stored hash', async () => {
		expect(await verifyRecoveryCode(SAMPLE_CODE, SAMPLE_HASH.slice(0, 63))).toBe(false);
		expect(await verifyRecoveryCode(SAMPLE_CODE, '')).toBe(false);
	});
});
