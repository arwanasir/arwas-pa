import * as chrono from "chrono-node";
import { localParts, tzOffsetMinutes, zonedToUtc } from "../../core/time.js";
import { extractRecurrence, matchesDay, stepOnce, type Recurrence } from "./recurrence.js";

export interface ParsedReminder {
  text: string;
  dueAt: number;
  recurrence: Recurrence | null;
}
export type ParseResult = { ok: true; value: ParsedReminder } | { ok: false; error: string };

const DEFAULT_HOUR = 9; // used when you give a day but no time ("tomorrow")
const MAX_TEXT = 500;

function cleanText(s: string): string {
  let t = s.replace(/^\s*(please\s+)?remind(\s+me)?\b/i, "").trim();
  t = t.replace(/^(to|that|about|of)\b\s*/i, "");
  t = t.replace(/\s+(on|at|in|by|for|before|this|next|every|from|until)\s*$/i, "");
  t = t.replace(/^[\s,.:;-]+|[\s,.:;-]+$/g, "").replace(/\s+/g, " ");
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

/**
 * Turns "tomorrow at 10 AM to submit my report" or "every monday at 8am to go to the gym"
 * into a text, a first due time and an optional recurrence. Rule-based: no AI calls, no cost.
 */
export function parseReminder(input: string, now: number, tz: string, fallbackText?: string): ParseResult {
  const rec = extractRecurrence(input);
  const body = rec ? rec.rest : input;

  const ref = { instant: new Date(now), timezone: tzOffsetMinutes(now, tz) };
  const hit = chrono.parse(body, ref, { forwardDate: true })[0];

  let dueAt: number | null = null;
  let rest = body;
  if (hit) {
    const s = hit.start;
    const hourKnown = s.isCertain("hour");
    dueAt = zonedToUtc(s.get("year")!, s.get("month")!, s.get("day")!, hourKnown ? s.get("hour")! : DEFAULT_HOUR, hourKnown ? (s.get("minute") ?? 0) : 0, tz);
    rest = body.slice(0, hit.index) + " " + body.slice(hit.index + hit.text.length);
  }

  const text = cleanText(rest) || fallbackText || "";
  if (!text) return { ok: false, error: "What should I remind you about? Try: remind me tomorrow at 10 AM to call Sam." };
  if (text.length > MAX_TEXT) return { ok: false, error: `That reminder is too long (max ${MAX_TEXT} characters).` };

  const recurrence = rec?.recurrence ?? null;
  if (recurrence) {
    if (dueAt === null) {
      if (recurrence.kind === "interval" && (recurrence.unit === "minute" || recurrence.unit === "hour")) {
        dueAt = stepOnce(now, recurrence, tz);
      } else {
        const p = localParts(now, tz);
        dueAt = zonedToUtc(p.year, p.month, p.day, DEFAULT_HOUR, 0, tz);
      }
    }
    // Roll forward to the first valid day/time in the future.
    for (let i = 0; i < 400 && (dueAt <= now || !matchesDay(dueAt, recurrence, tz)); i++) {
      dueAt = stepOnce(dueAt, recurrence.kind === "interval" ? { kind: "interval", unit: "day", every: 1 } : recurrence, tz);
    }
  }

  if (dueAt === null) return { ok: false, error: "When should I remind you? Try: remind me tomorrow at 10 AM to call Sam." };
  if (dueAt <= now) return { ok: false, error: "That time has already passed. Give me a time in the future, please." };
  return { ok: true, value: { text, dueAt, recurrence } };
}
