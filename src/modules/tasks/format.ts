import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { Task } from "./store.js";

export const taskLine = (t: Task, now: number, tz: string): string => {
  const overdue = t.due_at !== null && t.due_at < now;
  const due = t.due_at === null ? "" : overdue ? ` — ⚠️ was due ${formatWhen(t.due_at, now, tz)}` : ` — due ${formatWhen(t.due_at, now, tz)}`;
  return `<b>#${t.id}</b> ${esc(t.title)}${due}`;
};

/** Overdue first, then each category with its tasks. */
export function renderTaskList(tasks: Task[], now: number, tz: string): string {
  if (!tasks.length) return "";
  const overdue = tasks.filter((t) => t.due_at !== null && t.due_at < now);
  const rest = tasks.filter((t) => !overdue.includes(t));
  const out: string[] = [];
  if (overdue.length) out.push("🔴 <b>Overdue</b>", ...overdue.map((t) => `${taskLine(t, now, tz)}  <i>#${esc(t.category)}</i>`), "");
  const byCat = new Map<string, Task[]>();
  for (const t of rest) byCat.set(t.category, [...(byCat.get(t.category) ?? []), t]);
  for (const [cat, items] of [...byCat].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(`📂 <b>${esc(cat)}</b>`, ...items.map((t) => taskLine(t, now, tz)), "");
  }
  return out.join("\n").trim();
}
