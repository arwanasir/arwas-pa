import * as chrono from "chrono-node";
import { tzOffsetMinutes, zonedToUtc } from "../../core/time.js";

export interface ParsedTask {
  title: string;
  /** null = not mentioned in the text */
  category: string | null;
  /** null = no deadline mentioned */
  dueAt: number | null;
}
export type TaskParse = { ok: true; value: ParsedTask } | { ok: false; error: string };

/** A date without a time ("by friday") means the end of the working day. */
export const DEFAULT_DEADLINE_HOUR = 18;
const MAX_TITLE = 300;

export function normalizeCategory(raw: string): string {
  return raw.toLowerCase().replace(/^#/, "").slice(0, 24);
}

function cleanTitle(s: string): string {
  let t = s.replace(/^\s*(please\s+)?(add\s+(a\s+|an\s+)?(new\s+)?task|new\s+task|add\s+to\s*do|to\s*do|task)\b\s*:?\s*/i, "");
  t = t.replace(/^(to|that)\b\s*/i, "");
  t = t.replace(/\s+(by|due|before|until|on|at|in|for|this|next)\s*$/i, "");
  t = t.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "").replace(/\s+/g, " ");
  t = t.replace(/^(by|due|before|until|on|at|in|for|this|next)$/i, ""); // only a leftover preposition
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

/**
 * "finish the report by friday 5pm #work" -> title, category, deadline.
 * Also understands: "add task ...", "due tomorrow", "nodue" is handled by the caller (edit command).
 */
export function parseTask(input: string, now: number, tz: string, fallbackTitle?: string): TaskParse {
  let body = input;
  let category: string | null = null;
  const tag = body.match(/(^|\s)#([\p{L}\p{N}_-]{1,24})/u);
  if (tag) {
    category = normalizeCategory(tag[2]!);
    body = body.replace(tag[0], " ");
  }

  let dueAt: number | null = null;
  const hit = chrono.parse(body, { instant: new Date(now), timezone: tzOffsetMinutes(now, tz) }, { forwardDate: true })[0];
  if (hit) {
    const s = hit.start;
    const known = s.isCertain("hour");
    dueAt = zonedToUtc(s.get("year")!, s.get("month")!, s.get("day")!, known ? s.get("hour")! : DEFAULT_DEADLINE_HOUR, known ? (s.get("minute") ?? 0) : 0, tz);
    body = body.slice(0, hit.index) + " " + body.slice(hit.index + hit.text.length);
    if (dueAt <= now) return { ok: false, error: "That deadline has already passed. Give me one in the future, please." };
  }

  const title = cleanTitle(body) || fallbackTitle || "";
  if (!title) return { ok: false, error: "What is the task? Try: add task finish the report by friday #work" };
  if (title.length > MAX_TITLE) return { ok: false, error: `That task title is too long (max ${MAX_TITLE} characters).` };
  return { ok: true, value: { title, category, dueAt } };
}
