import { describe, expect, it } from 'vitest';
import { maskUsername, normalizeUsername, validateUsername } from './username';

describe('normalizeUsername', () => {
	it('lower-cases and nothing else', () => {
		expect(normalizeUsername('AbCd1234')).toBe('abcd1234');
		expect(normalizeUsername(' Ab ')).toBe(' ab ');
	});
});

describe('validateUsername', () => {
	it('accepts a valid username and returns it normalized', () => {
		expect(validateUsername('abcd1234')).toEqual({ ok: true, username: 'abcd1234' });
		expect(validateUsername('AbCd1234')).toEqual({ ok: true, username: 'abcd1234' });
	});

	it('enforces the length bounds 7/8/24/25', () => {
		expect(validateUsername('a'.repeat(7))).toEqual({ ok: false, reason: 'too_short' });
		expect(validateUsername('a'.repeat(8))).toEqual({ ok: true, username: 'a'.repeat(8) });
		expect(validateUsername('a'.repeat(24))).toEqual({ ok: true, username: 'a'.repeat(24) });
		expect(validateUsername('a'.repeat(25))).toEqual({ ok: false, reason: 'too_long' });
	});

	it('reports too_short for an empty string', () => {
		expect(validateUsername('')).toEqual({ ok: false, reason: 'too_short' });
	});

	it('rejects spaces without trimming them', () => {
		expect(validateUsername(' abcd1234')).toEqual({ ok: false, reason: 'invalid_characters' });
		expect(validateUsername('abcd1234 ')).toEqual({ ok: false, reason: 'invalid_characters' });
		expect(validateUsername('abcd 1234')).toEqual({ ok: false, reason: 'invalid_characters' });
	});

	it('rejects special and non-ASCII characters', () => {
		for (const bad of ['abcd_1234', 'abcd-1234', 'abcd.1234', 'abcd@1234', 'abcdé1234', 'abcd1234\n']) {
			expect(validateUsername(bad)).toEqual({ ok: false, reason: 'invalid_characters' });
		}
	});

	it('reports invalid_characters before length errors', () => {
		expect(validateUsername('a b')).toEqual({ ok: false, reason: 'invalid_characters' });
	});
});

describe('maskUsername', () => {
	it('keeps the first 3 characters, then ***, then the last one', () => {
		expect(maskUsername('abcdefgz')).toBe('abc***z');
		expect(maskUsername('user12345678')).toBe('use***8');
	});

	it('always uses exactly three stars', () => {
		expect(maskUsername('a'.repeat(24))).toBe('aaa***a');
	});
});
