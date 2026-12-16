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
  // 3: away tracking (counts and timestamps only, never message text)
  `
  CREATE TABLE away_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER
  );
  CREATE TABLE away_chats (
    session_id INTEGER NOT NULL REFERENCES away_sessions(id) ON DELETE CASCADE,
    chat_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('private','group')),
    count INTEGER NOT NULL,
    first_at INTEGER NOT NULL,
    last_at INTEGER NOT NULL,
    last_message_id INTEGER,
    handled INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, chat_id)
  );
  CREATE TABLE chat_categories (
    chat_id INTEGER PRIMARY KEY,
    category TEXT NOT NULL CHECK (category IN ('personal','work','other'))
  );
  `,
  // 4: reminders
  `
  CREATE TABLE reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    recurrence TEXT,
    status TEXT NOT NULL CHECK (status IN ('active','fired','done')),
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_reminders_due ON reminders (status, due_at);
  `,
  // 5: tasks
  `
  CREATE TABLE tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    due_at INTEGER,
    status TEXT NOT NULL CHECK (status IN ('open','done')),
    created_at INTEGER NOT NULL,
    completed_at INTEGER,
    notified INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_tasks_status ON tasks (status, due_at);
  `,
  // 6: notes and journal, with full-text search (FTS5, stemming)
  `
  CREATE TABLE notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'general',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE VIRTUAL TABLE notes_fts USING fts5(text, category, content='notes', content_rowid='id', tokenize='porter unicode61');
  CREATE TRIGGER notes_ai AFTER INSERT ON notes BEGIN
    INSERT INTO notes_fts(rowid, text, category) VALUES (new.id, new.text, new.category);
  END;
  CREATE TRIGGER notes_ad AFTER DELETE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, text, category) VALUES ('delete', old.id, old.text, old.category);
  END;
  CREATE TRIGGER notes_au AFTER UPDATE ON notes BEGIN
    INSERT INTO notes_fts(notes_fts, rowid, text, category) VALUES ('delete', old.id, old.text, old.category);
    INSERT INTO notes_fts(rowid, text, category) VALUES (new.id, new.text, new.category);
  END;

  CREATE TABLE journal (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    text TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE VIRTUAL TABLE journal_fts USING fts5(text, content='journal', content_rowid='id', tokenize='porter unicode61');
  CREATE TRIGGER journal_ai AFTER INSERT ON journal BEGIN
    INSERT INTO journal_fts(rowid, text) VALUES (new.id, new.text);
  END;
  CREATE TRIGGER journal_ad AFTER DELETE ON journal BEGIN
    INSERT INTO journal_fts(journal_fts, rowid, text) VALUES ('delete', old.id, old.text);
  END;
  `,
  // 7: pinned (important) notes and the daily briefing
  `
  ALTER TABLE notes ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
  UPDATE notes SET pinned = 1 WHERE category = 'important';
  `,
  // 8: focus sessions
  `
  CREATE TABLE focus_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    label TEXT NOT NULL DEFAULT '',
    started_at INTEGER NOT NULL,
    planned_ms INTEGER NOT NULL,
    ended_at INTEGER,
    actual_ms INTEGER,
    state TEXT NOT NULL DEFAULT 'active',      -- active | done | stopped
    status_since INTEGER                          -- set when this session changed your status to busy
  );
  CREATE INDEX idx_focus_started ON focus_sessions(started_at);
  `,  // 9: website monitors
  `
  CREATE TABLE monitors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    interval_min INTEGER NOT NULL DEFAULT 5,
    enabled INTEGER NOT NULL DEFAULT 1,
    state TEXT NOT NULL DEFAULT 'unknown',   -- unknown | up | down
    fail_count INTEGER NOT NULL DEFAULT 0,
    last_checked INTEGER,
    last_change INTEGER,
    last_detail TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  `,
  // 10: scheduled messages (text is erased as soon as a message is finished)
  `
  CREATE TABLE scheduled_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id INTEGER NOT NULL,
    chat_name TEXT NOT NULL,
    text TEXT NOT NULL,
    send_at INTEGER NOT NULL,
    mode TEXT,                                  -- auto | ask (set when approved)
    state TEXT NOT NULL DEFAULT 'draft',        -- draft | approved | asking | sending | sent | cancelled | skipped | expired | failed
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    prompted_at INTEGER,
    finished_at INTEGER
  );
  `,
  // 11: a different follow-up message when the same person writes again while you are still away
  `
  ALTER TABLE auto_reply_log ADD COLUMN reply_count INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE auto_reply_log ADD COLUMN episode INTEGER NOT NULL DEFAULT 0;
  CREATE TABLE status_followups (status TEXT PRIMARY KEY, text TEXT NOT NULL);
  `,
  // 12: per-person reply language (Arabic, or Arabic then English) and your own Arabic texts
  `
  CREATE TABLE chat_lang (chat_id INTEGER PRIMARY KEY, lang TEXT NOT NULL CHECK (lang IN ('ar','ar_en')));
  CREATE TABLE status_texts_ar (
    kind TEXT NOT NULL CHECK (kind IN ('message','followup')),
    status TEXT NOT NULL,
    text TEXT NOT NULL,
    PRIMARY KEY (kind, status)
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
