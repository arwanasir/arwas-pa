import type { Db } from "../../core/db.js";
import { matchQuery, searchTerms } from "../../core/fts.js";

export interface Note {
  id: number;
  text: string;
  category: string;
  created_at: number;
  updated_at: number;
  /** 1 = important: shown in your daily briefing */
  pinned: number;
}

export interface NoteFilter {
  category?: string;
  from?: number;
  to?: number;
  limit?: number;
}

export class NoteStore {
  constructor(private db: Db) {}

  create(text: string, category: string, now: number): Note {
    const r = this.db.prepare("INSERT INTO notes (text, category, created_at, updated_at, pinned) VALUES (?, ?, ?, ?, ?)").run(text, category, now, now, category === "important" ? 1 : 0);
    return this.get(Number(r.lastInsertRowid))!;
  }
  get(id: number): Note | null {
    return (this.db.prepare("SELECT * FROM notes WHERE id = ?").get(id) as unknown as Note | undefined) ?? null;
  }
  update(id: number, text: string, category: string, now: number): void {
    this.db.prepare("UPDATE notes SET text = ?, category = ?, updated_at = ? WHERE id = ?").run(text, category, now, id);
  }
  setPinned(id: number, pinned: boolean): void {
    this.db.prepare("UPDATE notes SET pinned = ? WHERE id = ?").run(pinned ? 1 : 0, id);
  }
  listPinned(limit = 5): Note[] {
    return this.db.prepare("SELECT * FROM notes WHERE pinned = 1 ORDER BY updated_at DESC LIMIT ?").all(limit) as unknown as Note[];
  }
  delete(id: number): void {
    this.db.prepare("DELETE FROM notes WHERE id = ?").run(id);
  }
  categories(): { category: string; count: number }[] {
    return this.db.prepare("SELECT category, COUNT(*) AS count FROM notes GROUP BY category ORDER BY category").all() as unknown as { category: string; count: number }[];
  }

  private where(f: NoteFilter, alias = "n"): { sql: string; args: (string | number)[] } {
    const parts: string[] = [];
    const args: (string | number)[] = [];
    if (f.category) { parts.push(`${alias}.category = ?`); args.push(f.category); }
    if (f.from !== undefined) { parts.push(`${alias}.created_at >= ?`); args.push(f.from); }
    if (f.to !== undefined) { parts.push(`${alias}.created_at < ?`); args.push(f.to); }
    return { sql: parts.length ? " AND " + parts.join(" AND ") : "", args };
  }

  /** Newest first. */
  list(f: NoteFilter = {}): Note[] {
    const w = this.where(f);
    return this.db.prepare(`SELECT n.* FROM notes n WHERE 1=1${w.sql} ORDER BY n.created_at DESC, n.id DESC LIMIT ?`).all(...w.args, f.limit ?? 10) as unknown as Note[];
  }

  /** Full-text search with stemming; tries "all words" first, then "any word". Best match first. */
  search(text: string, f: NoteFilter = {}): Note[] {
    const terms = searchTerms(text);
    if (!terms.length) return this.list(f);
    const w = this.where(f);
    const run = (mode: "and" | "or") =>
      this.db
        .prepare(
          `SELECT n.* FROM notes_fts JOIN notes n ON n.id = notes_fts.rowid
           WHERE notes_fts MATCH ?${w.sql} ORDER BY bm25(notes_fts), n.created_at DESC LIMIT ?`,
        )
        .all(matchQuery(terms, mode), ...w.args, f.limit ?? 10) as unknown as Note[];
    const strict = run("and");
    return strict.length || terms.length === 1 ? strict : run("or");
  }
}
