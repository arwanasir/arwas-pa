import type { InlineKeyboard } from "grammy";
import { fireDueReminders } from "../modules/reminders/scheduler.js";
import type { ReminderStore } from "../modules/reminders/store.js";
import { sendTaskNotices } from "../modules/tasks/notify.js";
import type { TaskStore } from "../modules/tasks/store.js";

export interface JobDeps {
  reminders: ReminderStore;
  tasks: TaskStore;
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

/** Everything that must happen on the 30-second heartbeat, besides away-sessions. */
export async function runScheduledJobs(d: JobDeps): Promise<{ reminders: number; taskNotices: number }> {
  const base = { now: d.now, tz: d.tz, send: d.send };
  const taskNotices = await sendTaskNotices({ store: d.tasks, ...base });
  const reminders = await fireDueReminders({ store: d.reminders, ...base });
  return { reminders, taskNotices };
}
