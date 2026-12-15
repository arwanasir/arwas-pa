import { InlineKeyboard } from "grammy";
import { maybeSendBriefing } from "../modules/briefing/scheduler.js";
import type { BriefingStore } from "../modules/briefing/store.js";
import { sendFocusEnds } from "../modules/focus/notify.js";
import type { FocusStore } from "../modules/focus/store.js";
import type { Checker } from "../modules/monitor/check.js";
import { runMonitorChecks } from "../modules/monitor/notify.js";
import type { MonitorStore } from "../modules/monitor/store.js";
import { runScheduledSends, type Sender } from "../modules/scheduled/send.js";
import type { ScheduledStore } from "../modules/scheduled/store.js";
import { fireDueReminders } from "../modules/reminders/scheduler.js";
import type { ReminderStore } from "../modules/reminders/store.js";
import { sendTaskNotices } from "../modules/tasks/notify.js";
import type { TaskStore } from "../modules/tasks/store.js";

export interface JobDeps {
  reminders: ReminderStore;
  tasks: TaskStore;
  focus: FocusStore;
  monitor: { store: MonitorStore; check: Checker };
  scheduled: { store: ScheduledStore; sendMessage: Sender };
  briefing: { store: BriefingStore; build: (now: number) => string; keyboard: () => InlineKeyboard };
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

export interface JobResult {
  reminders: number;
  taskNotices: number;
  briefing: boolean;
  focusEnds: number;
  monitorAlerts: number;
  scheduledSent: number;
}

/** Everything that must happen on the 30-second heartbeat, besides away-sessions. */
export async function runScheduledJobs(d: JobDeps): Promise<JobResult> {
  const base = { now: d.now, tz: d.tz, send: d.send };
  const taskNotices = await sendTaskNotices({ store: d.tasks, ...base });
  const reminders = await fireDueReminders({ store: d.reminders, ...base });
  const briefing = await maybeSendBriefing({ ...d.briefing, ...base });
  const focusEnds = await sendFocusEnds({ store: d.focus, ...base });
  const monitorAlerts = await runMonitorChecks({ ...d.monitor, now: d.now, send: d.send });
  const scheduledSent = await runScheduledSends({ ...d.scheduled, now: d.now, tz: d.tz, notify: (h, k) => d.send(h, k ?? new InlineKeyboard()) });
  return { reminders, taskNotices, briefing, focusEnds, monitorAlerts, scheduledSent };
}
