import type { Db } from "../../core/db.js";
import { searchTerms } from "../../core/fts.js";
import type { JournalStore } from "../journal/store.js";
import type { NoteStore } from "../notes/store.js";

export type Kind = "note" | "journal" | "task" | "reminder";

export interface Hit {
  kind: Kind;
  id: number;
  text: string;
  /** when it was saved */
  at: number;
  /** extra info: category, due date, done... */
  extra?: string;
  done?: boolean;
  due?: number | null;
}

export interface Range {
  from?: number;
  to?: number;
}

const likeEsc = (t: string) => t.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Searches the small tables (tasks, reminders) with LIKE: all words first, then any word. */
function likeSearch(db: Db, table: "tasks" | "reminders", col: string, terms: string[], r: Range, limit: number): Record<string, unknown>[] {
  const time: string[] = [];
  const timeArgs: number[] = [];
  if (r.from !== undefined) (time.push("created_at >= ?"), timeArgs.push(r.from));
  if (r.to !== undefined) (time.push("created_at < ?"), timeArgs.push(r.to));
  const run = (join: "AND" | "OR") => {
    const conds = terms.map(() => `${col} LIKE ? ESCAPE '\\'`).join(` ${join} `);
    const where = [terms.length ? `(${conds})` : "1=1", ...time].join(" AND ");
    return db
      .prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...terms.map((t) => `%${likeEsc(t)}%`), ...timeArgs, limit) as Record<string, unknown>[];
  };
  const strict = run("AND");
  return strict.length || terms.length <= 1 ? strict : run("OR");
}

/**
 * Looks through everything saved: notes, journal, tasks and reminders.
 * Stemming (note/notes) comes from FTS for notes and journal; tasks and reminders use substring matching.
 */
export function searchAll(
  d: { db: Db; notes: NoteStore; journal: JournalStore },
  query: string,
  range: Range = {},
  perKind = 5,
): Hit[] {
  const terms = searchTerms(query);
  // Only filler words and no time range: there is nothing to look for.
  if (!terms.length && range.from === undefined && range.to === undefined) return [];
  const hits: Hit[] = [];
  for (const n of d.notes.search(query, { ...range, limit: perKind })) hits.push({ kind: "note", id: n.id, text: n.text, at: n.created_at, extra: n.category });
  for (const j of d.journal.search(query, { ...range, limit: perKind })) hits.push({ kind: "journal", id: j.id, text: j.text, at: j.created_at });
  // With no searchable words (only filler or a period), tasks and reminders would all match: skip them.
  if (terms.length) {
    for (const t of likeSearch(d.db, "tasks", "title", terms, range, perKind))
      hits.push({ kind: "task", id: t.id as number, text: t.title as string, at: t.created_at as number, extra: t.category as string, done: t.status === "done", due: (t.due_at as number | null) ?? null });
    for (const r of likeSearch(d.db, "reminders", "text", terms, range, perKind))
      hits.push({ kind: "reminder", id: r.id as number, text: r.text as string, at: r.created_at as number, done: r.status === "done", due: r.due_at as number });
  }
  return hits;
}
