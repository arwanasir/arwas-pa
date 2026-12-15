import type { Db } from "../../core/db.js";
import type { Recurrence } from "./recurrence.js";

export interface Reminder {
  id: number;
  text: string;
  due_at: number;
  recurrence: Recurrence | null;
  /** active = waiting, fired = delivered and waiting for you to tick it off, done = completed */
  status: "active" | "fired" | "done";
  created_at: number;
}

interface Row extends Omit<Reminder, "recurrence"> {
  recurrence: string | null;
}
const toReminder = (r: Row): Reminder => ({ ...r, recurrence: r.recurrence ? (JSON.parse(r.recurrence) as Recurrence) : null });

export class ReminderStore {
  constructor(private db: Db) {}

  create(text: string, dueAt: number, recurrence: Recurrence | null, now: number): Reminder {
    const r = this.db
      .prepare("INSERT INTO reminders (text, due_at, recurrence, status, created_at) VALUES (?, ?, ?, 'active', ?)")
      .run(text, dueAt, recurrence ? JSON.stringify(recurrence) : null, now);
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Reminder | null {
    const r = this.db.prepare("SELECT * FROM reminders WHERE id = ?").get(id) as Row | undefined;
    return r ? toReminder(r) : null;
  }
  /** Everything not completed, soonest first. */
  listOpen(): Reminder[] {
    return (this.db.prepare("SELECT * FROM reminders WHERE status != 'done' ORDER BY due_at ASC").all() as unknown as Row[]).map(toReminder);
  }
  due(now: number): Reminder[] {
    return (this.db.prepare("SELECT * FROM reminders WHERE status = 'active' AND due_at <= ? ORDER BY due_at").all(now) as unknown as Row[]).map(toReminder);
  }
  /** Waiting reminders due in [from, to). */
  dueBetween(from: number, to: number): Reminder[] {
    return (this.db.prepare("SELECT * FROM reminders WHERE status = 'active' AND due_at >= ? AND due_at < ? ORDER BY due_at").all(from, to) as unknown as Row[]).map(toReminder);
  }
  update(id: number, text: string, dueAt: number, recurrence: Recurrence | null): void {
    this.db
      .prepare("UPDATE reminders SET text = ?, due_at = ?, recurrence = ?, status = 'active' WHERE id = ?")
      .run(text, dueAt, recurrence ? JSON.stringify(recurrence) : null, id);
  }
  /** One-off reminder was delivered. */
  markFired(id: number): void {
    this.db.prepare("UPDATE reminders SET status = 'fired' WHERE id = ?").run(id);
  }
  /** Recurring reminder was delivered: wait for the next occurrence. */
  reschedule(id: number, dueAt: number): void {
    this.db.prepare("UPDATE reminders SET due_at = ?, status = 'active' WHERE id = ?").run(dueAt, id);
  }
  markDone(id: number): void {
    this.db.prepare("UPDATE reminders SET status = 'done' WHERE id = ?").run(id);
  }
  snooze(id: number, until: number): void {
    this.db.prepare("UPDATE reminders SET due_at = ?, status = 'active' WHERE id = ?").run(until, id);
  }
  delete(id: number): void {
    this.db.prepare("DELETE FROM reminders WHERE id = ?").run(id);
  }
}
