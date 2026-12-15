import { addLocalDays, addLocalMonths, localParts } from "../../core/time.js";

export type Unit = "minute" | "hour" | "day" | "week" | "month";
export type Recurrence =
  | { kind: "interval"; unit: Unit; every: number }
  | { kind: "weekdays" } // Monday to Friday
  | { kind: "weekly"; days: number[] }; // 0 = Sunday ... 6 = Saturday

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function describeRecurrence(r: Recurrence): string {
  if (r.kind === "weekdays") return "every weekday";
  if (r.kind === "weekly") return `every ${r.days.map((d) => DAY_NAMES[d]).join(" and ")}`;
  return r.every === 1 ? `every ${r.unit}` : `every ${r.every} ${r.unit}s`;
}

/** The occurrence right after `due` (one step). */
export function stepOnce(due: number, r: Recurrence, tz: string): number {
  if (r.kind === "interval") {
    if (r.unit === "minute") return due + r.every * 60_000;
    if (r.unit === "hour") return due + r.every * 3_600_000;
    if (r.unit === "day") return addLocalDays(due, r.every, tz);
    if (r.unit === "week") return addLocalDays(due, 7 * r.every, tz);
    return addLocalMonths(due, r.every, tz);
  }
  const allowed = r.kind === "weekdays" ? [1, 2, 3, 4, 5] : r.days;
  let next = due;
  for (let i = 0; i < 8; i++) {
    next = addLocalDays(next, 1, tz);
    if (allowed.includes(localParts(next, tz).weekday)) return next;
  }
  return addLocalDays(due, 1, tz);
}

/** First occurrence strictly after `after`, starting from `due` (skips missed ones, never loops forever). */
export function nextAfter(due: number, r: Recurrence, after: number, tz: string): number {
  let next = stepOnce(due, r, tz);
  for (let i = 0; i < 10_000 && next <= after; i++) next = stepOnce(next, r, tz);
  return next;
}

/** True if `ms` falls on a day the recurrence allows (always true for plain intervals). */
export function matchesDay(ms: number, r: Recurrence, tz: string): boolean {
  if (r.kind === "interval") return true;
  const wd = localParts(ms, tz).weekday;
  return r.kind === "weekdays" ? wd >= 1 && wd <= 5 : r.days.includes(wd);
}

const DAYS: Record<string, number> = {
  sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2, wed: 3, weds: 3, wednesday: 3,
  thu: 4, thur: 4, thurs: 4, thursday: 4, fri: 5, friday: 5, sat: 6, saturday: 6,
};
const DAY_RE = "(?:sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:s|nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?)";
const UNITS: Record<string, Unit> = { minute: "minute", min: "minute", mins: "minute", hour: "hour", hr: "hour", hrs: "hour", day: "day", week: "week", month: "month" };

/** Finds a recurrence phrase ("every 2 hours", "every monday and friday", "daily"...). */
export function extractRecurrence(input: string): { recurrence: Recurrence; rest: string } | null {
  const cut = (m: RegExpMatchArray) => (input.slice(0, m.index!) + " " + input.slice(m.index! + m[0].length)).replace(/\s+/g, " ").trim();
  let m: RegExpMatchArray | null;

  if ((m = input.match(/\bevery\s+week\s*days?\b|\bevery\s+weekday\b|\bon\s+weekdays\b|\bweekdays\b/i))) return { recurrence: { kind: "weekdays" }, rest: cut(m) };

  m = input.match(new RegExp(`\\bevery\\s+(${DAY_RE}(?:\\s*(?:,|and|&)\\s*${DAY_RE})*)\\b`, "i"));
  if (m) {
    const days = [...m[1]!.toLowerCase().matchAll(new RegExp(DAY_RE, "g"))].map((x) => DAYS[x[0]]!);
    return { recurrence: { kind: "weekly", days: [...new Set(days)].sort() }, rest: cut(m) };
  }

  m = input.match(/\bevery\s+(\d+)\s*(minutes?|mins?|hours?|hrs?|days?|weeks?|months?)\b/i);
  if (m) {
    const every = Number(m[1]);
    const unit = UNITS[m[2]!.toLowerCase().replace(/s$/, "")];
    if (unit && every >= 1) return { recurrence: { kind: "interval", unit, every }, rest: cut(m) };
  }

  m = input.match(/\bevery\s+(minute|hour|day|week|month)\b/i);
  if (m) return { recurrence: { kind: "interval", unit: m[1]!.toLowerCase() as Unit, every: 1 }, rest: cut(m) };

  m = input.match(/\b(daily|weekly|monthly|hourly)\b/i);
  if (m) {
    const unit = { daily: "day", weekly: "week", monthly: "month", hourly: "hour" }[m[1]!.toLowerCase()] as Unit;
    return { recurrence: { kind: "interval", unit, every: 1 }, rest: cut(m) };
  }
  return null;
}
