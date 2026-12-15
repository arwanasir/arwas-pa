import { InlineKeyboard } from "grammy";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { TaskStore } from "./store.js";

export const taskNoticeButtons = (id: number): InlineKeyboard =>
  new InlineKeyboard().text("✅ Done", `task:done:${id}`).text("➡️ +1 day", `task:push:${id}`);

export interface TaskNoticeDeps {
  store: TaskStore;
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

/** Sends "due within 24h" and "due now / overdue" notices, each at most once per task. */
export async function sendTaskNotices(d: TaskNoticeDeps): Promise<number> {
  const now = d.now();
  let sent = 0;
  for (const t of d.store.needingNotice(now)) {
    const due = t.due_at!;
    const isDue = due <= now;
    const text = isDue
      ? `⏰ <b>Task deadline reached:</b> ${esc(t.title)}  <i>(#${t.id}, ${esc(t.category)})</i>`
      : `📅 <b>Due ${formatWhen(due, now, d.tz)}:</b> ${esc(t.title)}  <i>(#${t.id}, ${esc(t.category)})</i>`;
    await d.send(text, taskNoticeButtons(t.id)); // send first; a failed send is retried next tick
    d.store.setNotified(t.id, isDue ? 2 : 1);
    sent++;
  }
  return sent;
}
