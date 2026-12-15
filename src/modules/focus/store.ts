import type { Db } from "../../core/db.js";

export interface FocusSession {
  id: number;
  label: string;
  started_at: number;
  planned_ms: number;
  ended_at: number | null;
  actual_ms: number | null;
  state: "active" | "done" | "stopped";
  status_since: number | null;
}

export interface FocusStats {
  sessions: number;
  totalMs: number;
  longestMs: number;
  topLabels: { label: string; ms: number }[];
}

export class FocusStore {
  constructor(private db: Db) {}

  active(): FocusSession | null {
    return (this.db.prepare("SELECT * FROM focus_sessions WHERE state = 'active' ORDER BY id DESC LIMIT 1").get() as FocusSession | undefined) ?? null;
  }
  start(label: string, plannedMs: number, now: number, statusSince: number | null): FocusSession {
    const r = this.db
      .prepare("INSERT INTO focus_sessions (label, started_at, planned_ms, status_since) VALUES (?, ?, ?, ?)")
      .run(label, now, plannedMs, statusSince);
    return this.db.prepare("SELECT * FROM focus_sessions WHERE id = ?").get(Number(r.lastInsertRowid)) as unknown as FocusSession;
  }
  /** Ends a session. A finished session counts its full planned time; a stopped one counts the time actually spent. */
  finish(id: number, state: "done" | "stopped", now: number): FocusSession | null {
    const s = this.db.prepare("SELECT * FROM focus_sessions WHERE id = ? AND state = 'active'").get(id) as FocusSession | undefined;
    if (!s) return null;
    const actual = state === "done" ? s.planned_ms : Math.min(Math.max(0, now - s.started_at), s.planned_ms);
    this.db.prepare("UPDATE focus_sessions SET state = ?, ended_at = ?, actual_ms = ? WHERE id = ?").run(state, now, actual, id);
    return { ...s, state, ended_at: now, actual_ms: actual };
  }
  /** Active sessions whose planned time has run out. */
  dueToEnd(now: number): FocusSession[] {
    return this.db
      .prepare("SELECT * FROM focus_sessions WHERE state = 'active' AND started_at + planned_ms <= ? ORDER BY id")
      .all(now) as unknown as FocusSession[];
  }

  stats(from: number, to: number): FocusStats {
    const rows = this.db
      .prepare("SELECT label, actual_ms FROM focus_sessions WHERE state != 'active' AND started_at >= ? AND started_at < ? AND actual_ms > 0")
      .all(from, to) as { label: string; actual_ms: number }[];
    const byLabel = new Map<string, number>();
    let total = 0;
    let longest = 0;
    for (const r of rows) {
      total += r.actual_ms;
      longest = Math.max(longest, r.actual_ms);
      if (r.label) byLabel.set(r.label, (byLabel.get(r.label) ?? 0) + r.actual_ms);
    }
    const topLabels = [...byLabel].map(([label, ms]) => ({ label, ms })).sort((a, b) => b.ms - a.ms).slice(0, 3);
    return { sessions: rows.length, totalMs: total, longestMs: longest, topLabels };
  }
}
