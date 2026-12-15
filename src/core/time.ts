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
