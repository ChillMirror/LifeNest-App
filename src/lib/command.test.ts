import { describe, expect, it } from 'vitest';
import { parseCommand } from './command';

describe('parseCommand', () => {
	it('parses a command without argument', () => {
		expect(parseCommand('/register')).toEqual({ name: 'register', arg: null });
		expect(parseCommand('/newcode  ')).toEqual({ name: 'newcode', arg: null });
	});

	it('parses the argument, trimmed', () => {
		expect(parseCommand('/register alice1234')).toEqual({ name: 'register', arg: 'alice1234' });
		expect(parseCommand('/register   alice1234  ')).toEqual({ name: 'register', arg: 'alice1234' });
		expect(parseCommand('/register two words')).toEqual({ name: 'register', arg: 'two words' });
	});

	it('accepts the bot name suffix and lowercases the command', () => {
		expect(parseCommand('/Register@LifeNestBot alice1234')).toEqual({ name: 'register', arg: 'alice1234' });
	});

	it('returns null for text that is not a command', () => {
		expect(parseCommand('hello')).toBeNull();
		expect(parseCommand('hello /register')).toBeNull();
		expect(parseCommand('/')).toBeNull();
	});
});
