// UTC timestamp encoded as a 14-digit integer: yyyymmddhhmmss.
// Comparing two UtcTimestamp values directly gives chronological order.
export type UtcTimestamp = number;

const MIN_TIMESTAMP = 10000101000000;
const MAX_TIMESTAMP = 99991231235959;
const MS_PER_MINUTE = 60_000;

export function toUtcTimestamp(date: Date): UtcTimestamp {
	if (Number.isNaN(date.getTime())) {
		throw new Error('Invalid Date');
	}

	const year = date.getUTCFullYear();
	if (year < 1000 || year > 9999) {
		throw new Error(`Year out of yyyymmddhhmmss range: ${year}`);
	}

	const month = date.getUTCMonth() + 1;
	const day = date.getUTCDate();
	const hour = date.getUTCHours();
	const minute = date.getUTCMinutes();
	const second = date.getUTCSeconds();

	return year * 10_000_000_000 + month * 100_000_000 + day * 1_000_000 + hour * 10_000 + minute * 100 + second;
}

export function fromUtcTimestamp(ts: UtcTimestamp): Date {
	if (!Number.isInteger(ts) || ts < MIN_TIMESTAMP || ts > MAX_TIMESTAMP) {
		throw new Error(`Invalid UTC timestamp: ${ts}`);
	}

	const second = ts % 100;
	const minute = Math.floor(ts / 100) % 100;
	const hour = Math.floor(ts / 10_000) % 100;
	const day = Math.floor(ts / 1_000_000) % 100;
	const month = Math.floor(ts / 100_000_000) % 100;
	const year = Math.floor(ts / 10_000_000_000);

	const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
	if (
		date.getUTCFullYear() !== year ||
		date.getUTCMonth() + 1 !== month ||
		date.getUTCDate() !== day ||
		date.getUTCHours() !== hour ||
		date.getUTCMinutes() !== minute ||
		date.getUTCSeconds() !== second
	) {
		throw new Error(`Invalid UTC timestamp: ${ts}`);
	}

	return date;
}

export function addMinutes(ts: UtcTimestamp, minutes: number): UtcTimestamp {
	if (!Number.isInteger(minutes)) {
		throw new Error(`Expected integer minutes, got: ${minutes}`);
	}
	const ms = fromUtcTimestamp(ts).getTime() + minutes * MS_PER_MINUTE;
	return toUtcTimestamp(new Date(ms));
}

export function addHours(ts: UtcTimestamp, hours: number): UtcTimestamp {
	if (!Number.isInteger(hours)) {
		throw new Error(`Expected integer hours, got: ${hours}`);
	}
	return addMinutes(ts, hours * 60);
}

export function addDays(ts: UtcTimestamp, days: number): UtcTimestamp {
	if (!Number.isInteger(days)) {
		throw new Error(`Expected integer days, got: ${days}`);
	}
	return addHours(ts, days * 24);
}
