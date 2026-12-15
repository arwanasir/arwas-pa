import type { Db } from "../../core/db.js";

export type MonitorState = "unknown" | "up" | "down";

export interface Monitor {
  id: number;
  name: string;
  url: string;
  interval_min: number;
  enabled: number;
  state: MonitorState;
  fail_count: number;
  last_checked: number | null;
  last_change: number | null;
  last_detail: string;
  created_at: number;
}

export const MAX_MONITORS = 20;
export const MIN_INTERVAL_MIN = 1;
export const MAX_INTERVAL_MIN = 1440;
export const DEFAULT_INTERVAL_MIN = 5;
/** While a site has just failed (but is not declared down yet) we look again after this long. */
export const RECHECK_MS = 60_000;

export class MonitorStore {
  constructor(private db: Db) {}

  add(name: string, url: string, intervalMin: number, now: number): Monitor {
    const r = this.db.prepare("INSERT INTO monitors (name, url, interval_min, created_at) VALUES (?, ?, ?, ?)").run(name, url, intervalMin, now);
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Monitor | null {
    return (this.db.prepare("SELECT * FROM monitors WHERE id = ?").get(id) as Monitor | undefined) ?? null;
  }
  list(): Monitor[] {
    return this.db.prepare("SELECT * FROM monitors ORDER BY id").all() as unknown as Monitor[];
  }
  count(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM monitors").get() as { n: number }).n;
  }
  findByUrl(url: string): Monitor | null {
    return (this.db.prepare("SELECT * FROM monitors WHERE url = ?").get(url) as Monitor | undefined) ?? null;
  }
  remove(id: number): boolean {
    return this.db.prepare("DELETE FROM monitors WHERE id = ?").run(id).changes > 0;
  }
  setEnabled(id: number, enabled: boolean): void {
    // a paused monitor starts fresh when resumed
    this.db.prepare("UPDATE monitors SET enabled = ?, state = 'unknown', fail_count = 0, last_checked = NULL WHERE id = ?").run(enabled ? 1 : 0, id);
  }
  save(id: number, state: MonitorState, failCount: number, checkedAt: number, detail: string, changedAt: number | null): void {
    this.db
      .prepare("UPDATE monitors SET state = ?, fail_count = ?, last_checked = ?, last_detail = ?, last_change = COALESCE(?, last_change) WHERE id = ?")
      .run(state, failCount, checkedAt, detail, changedAt, id);
  }
  /** Enabled monitors whose next check time has come. */
  due(now: number): Monitor[] {
    return this.list().filter((m) => {
      if (!m.enabled) return false;
      if (m.last_checked === null) return true;
      const wait = m.fail_count > 0 && m.state !== "down" ? RECHECK_MS : m.interval_min * 60_000;
      return now >= m.last_checked + wait;
    });
  }
}
