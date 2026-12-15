import type { Db } from "../../core/db.js";

export interface Task {
  id: number;
  title: string;
  category: string;
  due_at: number | null;
  status: "open" | "done";
  created_at: number;
  completed_at: number | null;
  /** deadline notices already sent: 0 none, 1 "due within 24h", 2 "due now" */
  notified: number;
}

export const DAY_MS = 86_400_000;

/** A deadline closer than 24h needs no "due soon" notice: you were just told about it. */
export const initialNoticeStage = (dueAt: number | null, now: number): number =>
  dueAt === null ? 0 : dueAt - now <= DAY_MS ? 1 : 0;

export class TaskStore {
  constructor(private db: Db) {}

  create(title: string, category: string, dueAt: number | null, now: number): Task {
    const r = this.db
      .prepare("INSERT INTO tasks (title, category, due_at, status, created_at, notified) VALUES (?, ?, ?, 'open', ?, ?)")
      .run(title, category, dueAt, now, initialNoticeStage(dueAt, now));
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Task | null {
    return (this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as unknown as Task | undefined) ?? null;
  }
  /** Open tasks: soonest deadline first, tasks without a deadline last. */
  listOpen(category?: string): Task[] {
    const sql = `SELECT * FROM tasks WHERE status = 'open' ${category ? "AND category = ?" : ""}
                 ORDER BY due_at IS NULL, due_at, id`;
    const st = this.db.prepare(sql);
    return (category ? st.all(category) : st.all()) as unknown as Task[];
  }
  listOverdue(now: number): Task[] {
    return this.db.prepare("SELECT * FROM tasks WHERE status = 'open' AND due_at IS NOT NULL AND due_at < ? ORDER BY due_at").all(now) as unknown as Task[];
  }
  /** Open tasks with a deadline in [from, to). */
  dueBetween(from: number, to: number): Task[] {
    return this.db.prepare("SELECT * FROM tasks WHERE status = 'open' AND due_at >= ? AND due_at < ? ORDER BY due_at").all(from, to) as unknown as Task[];
  }
  listDone(limit = 10): Task[] {
    return this.db.prepare("SELECT * FROM tasks WHERE status = 'done' ORDER BY completed_at DESC LIMIT ?").all(limit) as unknown as Task[];
  }
  categories(): { category: string; open: number }[] {
    return this.db.prepare("SELECT category, COUNT(*) AS open FROM tasks WHERE status = 'open' GROUP BY category ORDER BY category").all() as unknown as { category: string; open: number }[];
  }
  update(id: number, title: string, category: string, dueAt: number | null, now: number): void {
    this.db
      .prepare("UPDATE tasks SET title = ?, category = ?, due_at = ?, notified = ?, status = 'open', completed_at = NULL WHERE id = ?")
      .run(title, category, dueAt, initialNoticeStage(dueAt, now), id);
  }
  markDone(id: number, now: number): void {
    this.db.prepare("UPDATE tasks SET status = 'done', completed_at = ? WHERE id = ?").run(now, id);
  }
  delete(id: number): void {
    this.db.prepare("DELETE FROM tasks WHERE id = ?").run(id);
  }
  setNotified(id: number, stage: number): void {
    this.db.prepare("UPDATE tasks SET notified = ? WHERE id = ?").run(stage, id);
  }
  /** Open tasks with a deadline notice waiting to be sent. */
  needingNotice(now: number): Task[] {
    return this.db
      .prepare(
        `SELECT * FROM tasks WHERE status = 'open' AND due_at IS NOT NULL
         AND ((notified < 2 AND due_at <= ?) OR (notified < 1 AND due_at <= ?)) ORDER BY due_at`,
      )
      .all(now, now + DAY_MS) as unknown as Task[];
  }
  /** Move a deadline later by `ms` (from whichever is later: the old deadline or now). */
  push(id: number, ms: number, now: number): void {
    const t = this.get(id);
    if (!t) return;
    const base = Math.max(t.due_at ?? now, now);
    const due = base + ms;
    this.db.prepare("UPDATE tasks SET due_at = ?, notified = ? WHERE id = ?").run(due, initialNoticeStage(due, now), id);
  }
}
