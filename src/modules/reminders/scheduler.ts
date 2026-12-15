import { InlineKeyboard } from "grammy";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import { nextAfter } from "./recurrence.js";
import type { ReminderStore } from "./store.js";

export const reminderButtons = (id: number): InlineKeyboard =>
  new InlineKeyboard()
    .text("✅ Done", `rem:done:${id}`)
    .text("💤 10 min", `rem:snooze:${id}:10`)
    .text("💤 1 hour", `rem:snooze:${id}:60`);

export interface SchedulerDeps {
  store: ReminderStore;
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

/** Sends every reminder that is due. Called every 30 seconds. Returns how many were delivered. */
export async function fireDueReminders(d: SchedulerDeps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const r of d.store.due(now)) {
    const late = now - r.due_at > 5 * 60_000 ? ` <i>(was due ${formatWhen(r.due_at, now, d.tz)})</i>` : "";
    // Send first, update after: if sending fails the reminder is retried on the next tick.
    await d.send(`⏰ <b>Reminder:</b> ${esc(r.text)}${late}`, reminderButtons(r.id));
    if (r.recurrence) d.store.reschedule(r.id, nextAfter(r.due_at, r.recurrence, now, d.tz));
    else d.store.markFired(r.id);
    sent++;
  }
  return sent;
}
