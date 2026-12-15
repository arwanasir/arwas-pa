import type { Db } from "../../core/db.js";
import { matchQuery, searchTerms } from "../../core/fts.js";

export interface Entry {
  id: number;
  text: string;
  created_at: number;
}
export interface EntryFilter {
  from?: number;
  to?: number;
  limit?: number;
}

export class JournalStore {
  constructor(private db: Db) {}

  add(text: string, now: number): Entry {
    const r = this.db.prepare("INSERT INTO journal (text, created_at) VALUES (?, ?)").run(text, now);
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Entry | null {
    return (this.db.prepare("SELECT * FROM journal WHERE id = ?").get(id) as unknown as Entry | undefined) ?? null;
  }
  delete(id: number): void {
    this.db.prepare("DELETE FROM journal WHERE id = ?").run(id);
  }

  private where(f: EntryFilter): { sql: string; args: number[] } {
    const parts: string[] = [];
    const args: number[] = [];
    if (f.from !== undefined) { parts.push("j.created_at >= ?"); args.push(f.from); }
    if (f.to !== undefined) { parts.push("j.created_at < ?"); args.push(f.to); }
    return { sql: parts.length ? " AND " + parts.join(" AND ") : "", args };
  }
  list(f: EntryFilter = {}): Entry[] {
    const w = this.where(f);
    return this.db.prepare(`SELECT j.* FROM journal j WHERE 1=1${w.sql} ORDER BY j.created_at DESC, j.id DESC LIMIT ?`).all(...w.args, f.limit ?? 10) as unknown as Entry[];
  }
  search(text: string, f: EntryFilter = {}): Entry[] {
    const terms = searchTerms(text);
    if (!terms.length) return this.list(f);
    const w = this.where(f);
    const run = (mode: "and" | "or") =>
      this.db
        .prepare(`SELECT j.* FROM journal_fts JOIN journal j ON j.id = journal_fts.rowid WHERE journal_fts MATCH ?${w.sql} ORDER BY bm25(journal_fts), j.created_at DESC LIMIT ?`)
        .all(matchQuery(terms, mode), ...w.args, f.limit ?? 10) as unknown as Entry[];
    const strict = run("and");
    return strict.length || terms.length === 1 ? strict : run("or");
  }

  // "Journal mode": while on, every plain message you send is saved as an entry.
  isModeOn(): boolean {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = 'journal_mode'").get() as { value: string } | undefined;
    return r?.value === "1";
  }
  setMode(on: boolean): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('journal_mode', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? "1" : "0");
  }
}
