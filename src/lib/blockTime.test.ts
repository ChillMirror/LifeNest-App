import { describe, expect, it } from 'vitest';
import { describeBlockEnd } from './blockTime';

const NOW = 20261226120000;

describe('describeBlockEnd', () => {
	it('formats hours and minutes under 24 h, with the date in UTC by default', () => {
		expect(describeBlockEnd(20261226172000, NOW, null)).toEqual({
			remaining: '5 h 20 min',
			date: '26 Dec 2026 at 17:20',
			timezone: 'UTC',
		});
		expect(describeBlockEnd(20261227143000, 20261227090000, undefined)).toEqual({
			remaining: '5 h 30 min',
			date: '27 Dec 2026 at 14:30',
			timezone: 'UTC',
		});
	});

	it('omits empty parts', () => {
		expect(describeBlockEnd(20261226123000, NOW, 'UTC').remaining).toBe('30 min');
		expect(describeBlockEnd(20261226180000, NOW, 'UTC').remaining).toBe('6 h');
		expect(describeBlockEnd(20261227120000, NOW, 'UTC').remaining).toBe('24 h');
	});

	it('rounds a partial minute up and never shows less than 1 min', () => {
		expect(describeBlockEnd(20261226120030, NOW, 'UTC').remaining).toBe('1 min');
		expect(describeBlockEnd(20261226120000, NOW, 'UTC').remaining).toBe('1 min');
	});

	it('switches to days and hours beyond 24 h', () => {
		expect(describeBlockEnd(20261227120100, NOW, 'UTC').remaining).toBe('1 d');
		expect(describeBlockEnd(20270109150000, NOW, 'UTC').remaining).toBe('14 d 3 h');
		expect(describeBlockEnd(20270110120000, NOW, 'UTC').remaining).toBe('15 d');
	});

	it('uses the time zone of the user for the date', () => {
		expect(describeBlockEnd(20261226172000, NOW, 'Asia/Beirut')).toEqual({
			remaining: '5 h 20 min',
			date: '26 Dec 2026 at 19:20',
			timezone: 'Asia/Beirut',
		});
	});

	it('falls back to UTC for an unknown time zone', () => {
		expect(describeBlockEnd(20261226172000, NOW, 'Not/AZone')).toMatchObject({ date: '26 Dec 2026 at 17:20', timezone: 'UTC' });
	});

	it('shows midnight as 00:xx', () => {
		expect(describeBlockEnd(20261227000500, NOW, 'UTC').date).toBe('27 Dec 2026 at 00:05');
	});
});
