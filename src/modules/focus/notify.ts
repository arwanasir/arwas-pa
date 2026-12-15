import { InlineKeyboard } from "grammy";
import { addLocalDays, startOfDay } from "../../core/time.js";
import { formatDuration } from "../../core/duration.js";
import { esc } from "../away/summary.js";
import type { FocusSession, FocusStore } from "./store.js";

export interface FocusNotifyDeps {
  store: FocusStore;
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

export const focusKeyboard = (): InlineKeyboard =>
  new InlineKeyboard().text("🎯 Another 25 min", "focus:again").text("📊 Stats", "focus:stats");

export function finishedMessage(s: FocusSession, todayCount: number, todayMs: number): string {
  const what = s.label ? ` on <b>${esc(s.label)}</b>` : "";
  return (
    `🎉 Focus session done, Arwa! ${formatDuration(s.planned_ms)}${what}.\n` +
    `Today: ${todayCount} session${todayCount === 1 ? "" : "s"}, ${formatDuration(todayMs)} total.\n` +
    "Take a short break, stretch, drink some water. 💧"
  );
}

/** Heartbeat job: tells you when a focus session ends. Sends first, then marks it done, so a failed send retries. */
export async function sendFocusEnds(d: FocusNotifyDeps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const s of d.store.dueToEnd(now)) {
    const day = startOfDay(now, d.tz);
    // count this session in today's totals before it is saved
    const t = d.store.stats(day, addLocalDays(day, 1, d.tz));
    const sameDay = s.started_at >= day;
    const msg = finishedMessage(s, t.sessions + (sameDay ? 1 : 0), t.totalMs + (sameDay ? s.planned_ms : 0));
    await d.send(msg, focusKeyboard());
    d.store.finish(s.id, "done", s.started_at + s.planned_ms);
    sent++;
  }
  return sent;
}
