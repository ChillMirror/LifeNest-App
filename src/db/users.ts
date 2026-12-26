export interface UserStateRow {
	state: string | null;
}

export interface UserAccountRow {
	id: string;
	username: string;
	timezone: string;
}

export async function findUserStateByTgId(db: D1Database, tgId: number): Promise<UserStateRow | null> {
	return db.prepare('SELECT state FROM users WHERE tg_id = ?').bind(tgId).first<UserStateRow>();
}

export async function findUserAccountByTgId(db: D1Database, tgId: number): Promise<UserAccountRow | null> {
	return db.prepare('SELECT id, username, timezone FROM users WHERE tg_id = ?').bind(tgId).first<UserAccountRow>();
}

export async function usernameExists(db: D1Database, username: string): Promise<boolean> {
	const row = await db.prepare('SELECT 1 AS found FROM users WHERE username = ?').bind(username).first<{ found: number }>();
	return row !== null;
}
