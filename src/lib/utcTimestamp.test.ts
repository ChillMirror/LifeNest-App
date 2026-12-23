import { describe, expect, it } from 'vitest';
import { addDays, addHours, addMinutes, fromUtcTimestamp, toUtcTimestamp } from './utcTimestamp';

describe('toUtcTimestamp / fromUtcTimestamp', () => {
	it('converts between Date and yyyymmddhhmmss in UTC', () => {
		const date = new Date('2026-12-23T18:05:49Z');
		expect(toUtcTimestamp(date)).toBe(20261223180549);
		expect(fromUtcTimestamp(20261223180549).toISOString()).toBe('2026-12-23T18:05:49.000Z');
	});

	it('preserves chronological ordering via numeric comparison', () => {
		expect(20261223180548 < 20261223180549).toBe(true);
		expect(20261231235959 < 20270101000000).toBe(true);
	});

	it('rejects invalid timestamps and dates', () => {
		expect(() => fromUtcTimestamp(20260230120000)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(20261301120000)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(20261223250000)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(20261223126000)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(20261223120060)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(12345)).toThrow('Invalid UTC timestamp');
		expect(() => fromUtcTimestamp(20261223120000.5)).toThrow('Invalid UTC timestamp');
		expect(() => toUtcTimestamp(new Date(Number.NaN))).toThrow('Invalid Date');
	});
});

describe('addMinutes', () => {
	it('adds minutes within the same hour and across hour/day/year boundaries', () => {
		expect(addMinutes(20260510101500, 30)).toBe(20260510104500);
		expect(addMinutes(20260510104500, 30)).toBe(20260510111500);
		expect(addMinutes(20261231234500, 30)).toBe(20270101001500);
	});

	it('supports zero and negative values', () => {
		expect(addMinutes(20260510101500, 0)).toBe(20260510101500);
		expect(addMinutes(20260510001000, -30)).toBe(20260509234000);
	});

	it('rejects non-integer minutes', () => {
		expect(() => addMinutes(20260510101500, 1.5)).toThrow('Expected integer minutes');
	});
});

describe('addHours', () => {
	it('adds lockout and pending TTL durations accurately', () => {
		expect(addHours(20260510200000, 6)).toBe(20260511020000);
		expect(addHours(20260510200000, 18)).toBe(20260511140000);
		expect(addHours(20260510200000, 24)).toBe(20260511200000);
	});

	it('handles leap-year and non-leap-year February transitions', () => {
		expect(addHours(20240228120000, 24)).toBe(20240229120000);
		expect(addHours(20260228120000, 24)).toBe(20260301120000);
	});
});

describe('addDays', () => {
	it('adds 15 days across month and year boundaries', () => {
		expect(addDays(20260120120000, 15)).toBe(20260204120000);
		expect(addDays(20260220120000, 15)).toBe(20260307120000);
		expect(addDays(20240220120000, 15)).toBe(20240306120000);
		expect(addDays(20261223180549, 15)).toBe(20270107180549);
	});
});
