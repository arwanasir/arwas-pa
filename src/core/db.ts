import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type Db = DatabaseSync;

const MIGRATIONS: string[] = [
  // 1: availability
  `
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE status_messages (status TEXT PRIMARY KEY, text TEXT NOT NULL);
  CREATE TABLE chat_rules (
    chat_id INTEGER PRIMARY KEY,
    rule TEXT NOT NULL CHECK (rule IN ('exclude','include'))
  );
  CREATE TABLE known_chats (
    chat_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    username TEXT,
    last_seen INTEGER NOT NULL
  );
  CREATE TABLE auto_reply_log (
    chat_id INTEGER PRIMARY KEY,
    last_reply_at INTEGER NOT NULL
  );
  CREATE TABLE owner_activity (
    chat_id INTEGER PRIMARY KEY,
    last_owner_msg_at INTEGER NOT NULL
  );
  CREATE TABLE business_connections (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    can_reply INTEGER NOT NULL,
    is_enabled INTEGER NOT NULL
  );
  `,
  // 2: groups the bot sits in (reply only where Arwa allowed it)
  `
  CREATE TABLE group_chats (
    chat_id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    allowed INTEGER NOT NULL DEFAULT 0,
    last_seen INTEGER NOT NULL
  );
  `,
];

export function openDb(path: string): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (v INTEGER NOT NULL)");
  const row = db.prepare("SELECT MAX(v) AS v FROM schema_version").get() as { v: number | null };
  const current = row.v ?? 0;
  for (let i = current; i < MIGRATIONS.length; i++) {
    db.exec("BEGIN");
    try {
      db.exec(MIGRATIONS[i]!);
      db.prepare("INSERT INTO schema_version (v) VALUES (?)").run(i + 1);
      db.exec("COMMIT");
    } catch (e) {
      db.exec("ROLLBACK");
      throw e;
    }
  }
}
