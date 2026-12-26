export interface ParsedCommand {
	name: string;
	arg: string | null;
}

// Parses "/name", "/name@bot" and "/name some argument". Returns null when the text is not a command.
export function parseCommand(text: string): ParsedCommand | null {
	const match = /^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
	if (!match) {
		return null;
	}

	const arg = match[2]?.trim() ?? '';
	return { name: match[1].toLowerCase(), arg: arg === '' ? null : arg };
}
