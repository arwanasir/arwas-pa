import type { Db } from "../../core/db.js";
import type { AvailabilityStore } from "../availability/store.js";

export type Category = "personal" | "work" | "other";
export const CATEGORIES: Category[] = ["personal", "work", "other"];

export interface AwaySession {
  id: number;
  status: string;
  started_at: number;
  ended_at: number | null;
}

export interface AwayChat {
  chat_id: number;
  kind: "private" | "group";
  count: number;
  first_at: number;
  last_at: number;
  last_message_id: number | null;
  handled: number;
  name: string;
  username: string | null;
  category: Category;
}

/** Records *that* messages arrived (counts + times). Message text is never stored. */
export class AwayStore {
  constructor(
    private db: Db,
    private availability: AvailabilityStore,
  ) {}

  currentSession(): AwaySession | null {
    return (this.db.prepare("SELECT * FROM away_sessions WHERE ended_at IS NULL ORDER BY id DESC LIMIT 1").get() as
      | AwaySession
      | undefined) ?? null;
  }
  lastClosedSession(): AwaySession | null {
    return (this.db.prepare("SELECT * FROM away_sessions WHERE ended_at IS NOT NULL ORDER BY id DESC LIMIT 1").get() as
      | AwaySession
      | undefined) ?? null;
  }

  /**
   * Keeps sessions in line with the availability status.
   * Returns the session that just ended (Arwa is back), otherwise null.
   */
  sync(now: number): AwaySession | null {
    const state = this.availability.getState(now);
    const open = this.currentSession();
    if (state.status !== "online" && !open) {
      this.db.prepare("INSERT INTO away_sessions (status, started_at) VALUES (?, ?)").run(state.status, state.since);
      return null;
    }
    if (state.status === "online" && open) {
      const endedAt = Math.max(state.since, open.started_at);
      this.db.prepare("UPDATE away_sessions SET ended_at = ? WHERE id = ?").run(endedAt, open.id);
      return { ...open, ended_at: endedAt };
    }
    return null;
  }

  /** Call for each incoming message while away. Returns false if nothing is tracked (you are online). */
  record(now: number, chatId: number, kind: "private" | "group", messageId: number | null): boolean {
    this.sync(now);
    const s = this.currentSession();
    if (!s) return false;
    this.db
      .prepare(
        `INSERT INTO away_chats (session_id, chat_id, kind, count, first_at, last_at, last_message_id, handled)
         VALUES (?, ?, ?, 1, ?, ?, ?, 0)
         ON CONFLICT(session_id, chat_id) DO UPDATE SET
           count = count + 1, last_at = excluded.last_at,
           last_message_id = COALESCE(excluded.last_message_id, last_message_id), handled = 0`,
      )
      .run(s.id, chatId, kind, now, now, messageId);
    return true;
  }

  chatsFor(sessionId: number): AwayChat[] {
    return this.db
      .prepare(
        `SELECT a.chat_id, a.kind, a.count, a.first_at, a.last_at, a.last_message_id, a.handled,
                COALESCE(k.name, g.title, CAST(a.chat_id AS TEXT)) AS name,
                k.username AS username,
                COALESCE(c.category, 'other') AS category
         FROM away_chats a
         LEFT JOIN known_chats k ON k.chat_id = a.chat_id
         LEFT JOIN group_chats g ON g.chat_id = a.chat_id
         LEFT JOIN chat_categories c ON c.chat_id = a.chat_id
         WHERE a.session_id = ?
         ORDER BY a.last_at DESC`,
      )
      .all(sessionId) as unknown as AwayChat[];
  }

  setHandled(sessionId: number, chatId: number, handled: boolean): void {
    this.db
      .prepare("UPDATE away_chats SET handled = ? WHERE session_id = ? AND chat_id = ?")
      .run(handled ? 1 : 0, sessionId, chatId);
  }

  getCategory(chatId: number): Category {
    const r = this.db.prepare("SELECT category FROM chat_categories WHERE chat_id = ?").get(chatId) as
      | { category: Category }
      | undefined;
    return r?.category ?? "other";
  }
  setCategory(chatId: number, c: Category): void {
    this.db
      .prepare("INSERT INTO chat_categories (chat_id, category) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET category = excluded.category")
      .run(chatId, c);
  }
  cycleCategory(chatId: number): Category {
    const next = CATEGORIES[(CATEGORIES.indexOf(this.getCategory(chatId)) + 1) % CATEGORIES.length]!;
    this.setCategory(chatId, next);
    return next;
  }
}
