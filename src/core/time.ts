/** Time-zone helpers built on Intl (no extra libraries). All "ms" values are UTC epoch milliseconds. */

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday ... 6 = Saturday */
  weekday: number;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function localParts(ms: number, tz: string): LocalParts {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", weekday: "short",
  }).formatToParts(new Date(ms));
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return {
    year: Number(get("year")), month: Number(get("month")), day: Number(get("day")),
    hour: Number(get("hour")) % 24, minute: Number(get("minute")), weekday: WEEKDAYS.indexOf(get("weekday")),
  };
}

/** Offset of the zone from UTC in minutes at a given moment (e.g. +180 for UTC+3). */
export function tzOffsetMinutes(ms: number, tz: string): number {
  const p = localParts(ms, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return Math.round((asUtc - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/** Converts a wall-clock time in a zone to a UTC timestamp (handles daylight saving). */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off1 = tzOffsetMinutes(guess, tz);
  let res = guess - off1 * 60_000;
  const off2 = tzOffsetMinutes(res, tz);
  if (off2 !== off1) res = guess - off2 * 60_000;
  return res;
}

/** Same wall-clock time, `n` calendar days later in the zone. */
export function addLocalDays(ms: number, n: number, tz: string): number {
  const p = localParts(ms, tz);
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day + n));
  return zonedToUtc(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), p.hour, p.minute, tz);
}

/** Same wall-clock time, `n` months later (clamped to the end of shorter months). */
export function addLocalMonths(ms: number, n: number, tz: string): number {
  const p = localParts(ms, tz);
  const total = p.year * 12 + (p.month - 1) + n;
  const y = Math.floor(total / 12);
  const m = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return zonedToUtc(y, m, Math.min(p.day, lastDay), p.hour, p.minute, tz);
}

const two = (n: number) => String(n).padStart(2, "0");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "today at 10:00", "tomorrow at 08:30", "Fri 18 Dec at 10:00" */
export function formatWhen(ms: number, now: number, tz: string): string {
  const p = localParts(ms, tz);
  const t = `${two(p.hour)}:${two(p.minute)}`;
  const today = localParts(now, tz);
  const dayNum = (x: LocalParts) => Math.floor(Date.UTC(x.year, x.month - 1, x.day) / 86_400_000);
  const diff = dayNum(p) - dayNum(today);
  if (diff === 0) return `today at ${t}`;
  if (diff === 1) return `tomorrow at ${t}`;
  const year = p.year !== today.year ? ` ${p.year}` : "";
  return `${WEEKDAYS[p.weekday]} ${p.day} ${MONTHS[p.month - 1]}${year} at ${t}`;
}

export interface Period {
  from: number;
  to: number;
  label: string;
}

export const startOfDay = (ms: number, tz: string): number => {
  const p = localParts(ms, tz);
  return zonedToUtc(p.year, p.month, p.day, 0, 0, tz);
};

/**
 * Finds a period word in free text ("last week", "yesterday", "past 5 days"...).
 * Returns the time range and the text without that phrase, or null if none was found.
 */
export function extractPeriod(input: string, now: number, tz: string): (Period & { rest: string }) | null {
  const today = startOfDay(now, tz);
  const wd = localParts(now, tz).weekday;
  const monday = addLocalDays(today, -((wd + 6) % 7), tz);
  const p = localParts(now, tz);
  const firstOfMonth = zonedToUtc(p.year, p.month, 1, 0, 0, tz);
  const firstOfLastMonth = zonedToUtc(p.month === 1 ? p.year - 1 : p.year, p.month === 1 ? 12 : p.month - 1, 1, 0, 0, tz);
  const table: [RegExp, () => Omit<Period, "label"> & { label: string }][] = [
    [/\blast\s+week\b/i, () => ({ from: addLocalDays(monday, -7, tz), to: monday, label: "last week" })],
    [/\bthis\s+week\b/i, () => ({ from: monday, to: now + 1, label: "this week" })],
    [/\blast\s+month\b/i, () => ({ from: firstOfLastMonth, to: firstOfMonth, label: "last month" })],
    [/\bthis\s+month\b/i, () => ({ from: firstOfMonth, to: now + 1, label: "this month" })],
    [/\byesterday\b/i, () => ({ from: addLocalDays(today, -1, tz), to: today, label: "yesterday" })],
    [/\btoday\b/i, () => ({ from: today, to: now + 1, label: "today" })],
  ];
  for (const [re, make] of table) {
    const m = input.match(re);
    if (m) return { ...make(), rest: (input.slice(0, m.index!) + " " + input.slice(m.index! + m[0].length)).replace(/\s+/g, " ").trim() };
  }
  const m = input.match(/\b(?:past|last)\s+(\d{1,3})\s+days?\b/i);
  if (m) {
    const n = Number(m[1]);
    return { from: addLocalDays(today, -n, tz), to: now + 1, label: `the past ${n} days`, rest: (input.slice(0, m.index!) + " " + input.slice(m.index! + m[0].length)).replace(/\s+/g, " ").trim() };
  }
  return null;
}
