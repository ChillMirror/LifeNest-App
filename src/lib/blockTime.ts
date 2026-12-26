import { fromUtcTimestamp, type UtcTimestamp } from './utcTimestamp';

export interface BlockEndDescription {
	remaining: string;
	date: string;
	timezone: string;
}

const MINUTES_PER_DAY = 24 * 60;

function formatRemaining(totalMinutes: number): string {
	if (totalMinutes > MINUTES_PER_DAY) {
		const days = Math.floor(totalMinutes / MINUTES_PER_DAY);
		const hours = Math.floor((totalMinutes % MINUTES_PER_DAY) / 60);
		return hours > 0 ? `${days} d ${hours} h` : `${days} d`;
	}

	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) {
		return `${minutes} min`;
	}
	return minutes > 0 ? `${hours} h ${minutes} min` : `${hours} h`;
}

function isValidTimezone(timezone: string): boolean {
	try {
		new Intl.DateTimeFormat('en-GB', { timeZone: timezone });
		return true;
	} catch {
		return false;
	}
}

function formatDate(date: Date, timezone: string): string {
	const parts = new Intl.DateTimeFormat('en-GB', {
		timeZone: timezone,
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).formatToParts(date);

	const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
	return `${get('day')} ${get('month')} ${get('year')} at ${get('hour')}:${get('minute')}`;
}

// Splits the end of a block into the three values used by the block messages:
// remaining time ("5 h 20 min", or "14 d 3 h" beyond 24 h), local date ("27 Dec 2026 at 14:30") and time zone name.
// Uses the given IANA time zone, or UTC when it is unknown or invalid.
export function describeBlockEnd(until: UtcTimestamp, now: UtcTimestamp, timezone: string | null | undefined): BlockEndDescription {
	const zone = timezone && isValidTimezone(timezone) ? timezone : 'UTC';
	const untilDate = fromUtcTimestamp(until);
	const diffMs = untilDate.getTime() - fromUtcTimestamp(now).getTime();
	const totalMinutes = Math.max(1, Math.ceil(diffMs / 60_000));

	return {
		remaining: formatRemaining(totalMinutes),
		date: formatDate(untilDate, zone),
		timezone: zone,
	};
}
