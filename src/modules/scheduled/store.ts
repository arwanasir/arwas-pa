import type { Db } from "../../core/db.js";

export type ScheduledState = "draft" | "approved" | "asking" | "sending" | "sent" | "cancelled" | "skipped" | "expired" | "failed";
export type ScheduledMode = "auto" | "ask";

export interface Scheduled {
  id: number;
  chat_id: number;
  chat_name: string;
  text: string;
  send_at: number;
  mode: ScheduledMode | null;
  state: ScheduledState;
  attempts: number;
  created_at: number;
  prompted_at: number | null;
  finished_at: number | null;
}

export const DRAFT_TTL_MS = 60 * 60_000;
export const MAX_PENDING = 30;

export class ScheduledStore {
  constructor(private db: Db) {}

  create(chatId: number, chatName: string, text: string, sendAt: number, now: number): Scheduled {
    const r = this.db
      .prepare("INSERT INTO scheduled_messages (chat_id, chat_name, text, send_at, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(chatId, chatName, text, sendAt, now);
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Scheduled | null {
    return (this.db.prepare("SELECT * FROM scheduled_messages WHERE id = ?").get(id) as Scheduled | undefined) ?? null;
  }
  /** Waiting to be sent or answered (not drafts). */
  listPending(): Scheduled[] {
    return this.db.prepare("SELECT * FROM scheduled_messages WHERE state IN ('approved','asking') ORDER BY send_at").all() as unknown as Scheduled[];
  }
  countOpen(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM scheduled_messages WHERE state IN ('draft','approved','asking')").get() as { n: number }).n;
  }

  /** Atomic state change: only succeeds if the message is still in `from`. Prevents double sends from double taps. */
  move(id: number, from: ScheduledState, to: ScheduledState, patch: { mode?: ScheduledMode; promptedAt?: number } = {}): boolean {
    const r = this.db
      .prepare("UPDATE scheduled_messages SET state = ?, mode = COALESCE(?, mode), prompted_at = COALESCE(?, prompted_at) WHERE id = ? AND state = ?")
      .run(to, patch.mode ?? null, patch.promptedAt ?? null, id, from);
    return r.changes > 0;
  }
  /** Ends a message and erases its text (we keep who and when, not what). */
  finish(id: number, state: "sent" | "cancelled" | "skipped" | "expired" | "failed", now: number): void {
    this.db.prepare("UPDATE scheduled_messages SET state = ?, text = '', finished_at = ? WHERE id = ?").run(state, now, id);
  }
  addAttempt(id: number): number {
    this.db.prepare("UPDATE scheduled_messages SET attempts = attempts + 1 WHERE id = ?").run(id);
    return this.get(id)!.attempts;
  }
  /** Drafts you never approved are deleted after an hour. */
  purgeDrafts(now: number): void {
    this.db.prepare("DELETE FROM scheduled_messages WHERE state = 'draft' AND created_at < ?").run(now - DRAFT_TTL_MS);
  }
  dueApproved(now: number): Scheduled[] {
    return this.db.prepare("SELECT * FROM scheduled_messages WHERE state = 'approved' AND send_at <= ? ORDER BY send_at").all(now) as unknown as Scheduled[];
  }
  oldAsking(before: number): Scheduled[] {
    return this.db.prepare("SELECT * FROM scheduled_messages WHERE state = 'asking' AND prompted_at < ?").all(before) as unknown as Scheduled[];
  }
}
