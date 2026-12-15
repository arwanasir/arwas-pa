import { addLocalDays, formatWhen, localParts, startOfDay } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { StatusState } from "../availability/store.js";
import type { NoteStore } from "../notes/store.js";
import type { ReminderStore } from "../reminders/store.js";
import type { TaskStore } from "../tasks/store.js";
import type { BriefingConfig, Section } from "./store.js";

export interface BriefingSources {
  reminders: ReminderStore;
  tasks: TaskStore;
  notes: NoteStore;
  /** current availability, e.g. () => availability.getState(now) */
  status: (now: number) => StatusState;
}

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const two = (n: number) => String(n).padStart(2, "0");
const short = (s: string, n = 140) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export const localDateKey = (ms: number, tz: string): string => {
  const p = localParts(ms, tz);
  return `${p.year}-${two(p.month)}-${two(p.day)}`;
};

function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

/** Builds the briefing text (Telegram HTML). Sections with nothing to show are left out. */
export function buildBriefing(src: BriefingSources, cfg: BriefingConfig, now: number, tz: string): string {
  const p = localParts(now, tz);
  const dayStart = startOfDay(now, tz);
  const dayEnd = addLocalDays(dayStart, 1, tz);
  const weekEnd = addLocalDays(dayStart, 8, tz);
  const time = (ms: number) => {
    const l = localParts(ms, tz);
    return `${two(l.hour)}:${two(l.minute)}`;
  };
  const on = (s: Section) => cfg.sections.includes(s);

  const blocks: string[] = [];

  if (on("status")) {
    const st = src.status(now);
    if (st.status !== "online") {
      const until = st.until ? ` until ${formatWhen(st.until, now, tz)}` : "";
      blocks.push(`📶 You are currently <b>${st.status}</b>${until}.`);
    }
  }
  if (on("overdue")) {
    const items = src.tasks.listOverdue(now);
    if (items.length) {
      blocks.push(["🔴 <b>Overdue</b>", ...items.slice(0, 8).map((t) => `• ${esc(t.title)} <i>(was due ${formatWhen(t.due_at!, now, tz)})</i>`), ...(items.length > 8 ? [`…and ${items.length - 8} more`] : [])].join("\n"));
    }
  }
  if (on("reminders")) {
    const items = src.reminders.dueBetween(now, dayEnd);
    if (items.length) blocks.push(["⏰ <b>Reminders today</b>", ...items.slice(0, 10).map((r) => `• ${time(r.due_at)} ${esc(short(r.text))}`)].join("\n"));
  }
  if (on("tasks")) {
    const items = src.tasks.dueBetween(dayStart, dayEnd).filter((t) => t.due_at! >= now);
    if (items.length) blocks.push(["📌 <b>Tasks due today</b>", ...items.slice(0, 10).map((t) => `• ${esc(t.title)} <i>(${time(t.due_at!)}, ${esc(t.category)})</i>`)].join("\n"));
  }
  if (on("deadlines")) {
    const items = src.tasks.dueBetween(dayEnd, weekEnd);
    if (items.length) blocks.push(["📅 <b>Coming up this week</b>", ...items.slice(0, 10).map((t) => `• ${esc(t.title)} <i>(${formatWhen(t.due_at!, now, tz)})</i>`)].join("\n"));
  }
  if (on("notes")) {
    const items = src.notes.listPinned(5);
    if (items.length) blocks.push(["📝 <b>Important notes</b>", ...items.map((n) => `• ${esc(short(n.text))}`)].join("\n"));
  }

  const head = `${greeting(p.hour)}, Arwa! ☀️\n<b>${DAYS[p.weekday]}, ${p.day} ${MONTHS[p.month - 1]}</b>`;
  const body = blocks.length ? blocks.join("\n\n") : "Nothing scheduled for today. Enjoy the free time! 🌿";
  return `${head}\n\n${body}`;
}
