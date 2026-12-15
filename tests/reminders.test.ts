import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { formatWhen, localParts, zonedToUtc } from "../src/core/time.js";
import { parseReminder, type ParsedReminder } from "../src/modules/reminders/parse.js";
import { describeRecurrence, extractRecurrence, nextAfter } from "../src/modules/reminders/recurrence.js";
import { ReminderStore } from "../src/modules/reminders/store.js";
import { fireDueReminders } from "../src/modules/reminders/scheduler.js";

const TZ = "Africa/Addis_Ababa"; // UTC+3, no daylight saving
const NOW = Date.UTC(2026, 11, 14, 20, 0); // Mon 14 Dec 2026, 23:00 local
const local = (ms: number) => {
  const p = localParts(ms, TZ);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${String(p.minute).padStart(2, "0")}`;
};
const ok = (input: string, tz = TZ, now = NOW): ParsedReminder => {
  const r = parseReminder(input, now, tz);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("time helpers", () => {
  it("converts wall-clock time across daylight saving", () => {
    expect(zonedToUtc(2026, 7, 1, 10, 0, "Europe/Berlin")).toBe(Date.UTC(2026, 6, 1, 8, 0)); // summer UTC+2
    expect(zonedToUtc(2026, 12, 1, 10, 0, "Europe/Berlin")).toBe(Date.UTC(2026, 11, 1, 9, 0)); // winter UTC+1
  });
  it("formats relative days", () => {
    expect(formatWhen(NOW + 3_600_000, NOW, TZ)).toBe("tomorrow at 00:00");
    expect(formatWhen(NOW - 3_600_000, NOW, TZ)).toBe("today at 22:00");
    expect(formatWhen(Date.UTC(2026, 11, 18, 7, 0), NOW, TZ)).toBe("Fri 18 Dec at 10:00");
  });
});

describe("parseReminder", () => {
  it("handles the example from the brief", () => {
    const r = ok("Remind me tomorrow at 10 AM to submit my internship report");
    expect(local(r.dueAt)).toBe("2026-12-15 10:00");
    expect(r.text).toBe("Submit my internship report");
    expect(r.recurrence).toBeNull();
  });
  it("handles the date at the end and relative times", () => {
    expect(ok("remind me to call mom on friday at 5pm")).toMatchObject({ text: "Call mom" });
    expect(local(ok("remind me to call mom on friday at 5pm").dueAt)).toBe("2026-12-18 17:00");
    expect(ok("in 2 hours drink water").dueAt).toBe(NOW + 2 * 3_600_000);
  });
  it("uses 09:00 when only a day is given", () => {
    expect(local(ok("remind me tomorrow to call someone").dueAt)).toBe("2026-12-15 9:00");
  });
  it("picks the next future occurrence of a time", () => {
    expect(local(ok("remind me at 8am to take pills").dueAt)).toBe("2026-12-15 8:00");
  });
  it("respects daylight saving in the user's zone", () => {
    const now = Date.UTC(2026, 5, 1, 10, 0);
    expect(ok("tomorrow at 10am dentist", "Europe/Berlin", now).dueAt).toBe(Date.UTC(2026, 5, 2, 8, 0));
  });
  it("gives friendly errors", () => {
    expect(parseReminder("remind me tomorrow at 10", NOW, TZ)).toMatchObject({ ok: false });
    expect(parseReminder("remind me to call Sam", NOW, TZ)).toMatchObject({ ok: false, error: expect.stringContaining("When") });
    expect(parseReminder("yesterday at 9am call Sam", NOW, TZ)).toMatchObject({ ok: false });
  });
  it("keeps old text on a time-only edit", () => {
    const r = parseReminder("tomorrow 5pm", NOW, TZ, "Call Sam");
    expect(r).toMatchObject({ ok: true, value: { text: "Call Sam" } });
  });
});

describe("recurring reminders", () => {
  it("parses phrases", () => {
    expect(extractRecurrence("every 2 hours drink water")?.recurrence).toEqual({ kind: "interval", unit: "hour", every: 2 });
    expect(extractRecurrence("every monday and thursday gym")?.recurrence).toEqual({ kind: "weekly", days: [1, 4] });
    expect(extractRecurrence("every weekday at 9")?.recurrence).toEqual({ kind: "weekdays" });
    expect(extractRecurrence("daily vitamins")?.recurrence).toEqual({ kind: "interval", unit: "day", every: 1 });
    expect(extractRecurrence("call mom tomorrow")).toBeNull();
    expect(describeRecurrence({ kind: "weekly", days: [1, 4] })).toBe("every Monday and Thursday");
  });
  it("every monday at 8am -> next Monday", () => {
    const r = ok("remind me every monday at 8am to go to the gym");
    expect(local(r.dueAt)).toBe("2026-12-21 8:00");
    expect(r.text).toBe("Go to the gym");
    expect(r.recurrence).toEqual({ kind: "weekly", days: [1] });
  });
  it("every day at 9am starts tomorrow when 9am has passed", () => {
    expect(local(ok("remind me every day at 9am to take vitamins").dueAt)).toBe("2026-12-15 9:00");
  });
  it("every 2 hours starts 2 hours from now", () => {
    expect(ok("remind me every 2 hours to drink water").dueAt).toBe(NOW + 2 * 3_600_000);
  });
  it("weekdays skip the weekend", () => {
    const fri = Date.UTC(2026, 11, 18, 6, 0); // Fri 09:00 local
    expect(local(nextAfter(fri, { kind: "weekdays" }, fri, TZ))).toBe("2026-12-21 9:00");
  });
  it("skips occurrences missed while the bot was off", () => {
    const due = Date.UTC(2026, 11, 1, 6, 0);
    const next = nextAfter(due, { kind: "interval", unit: "day", every: 1 }, NOW, TZ);
    expect(next).toBeGreaterThan(NOW);
    expect(next - NOW).toBeLessThanOrEqual(86_400_000);
  });
  it("monthly clamps to the end of short months", () => {
    const jan31 = Date.UTC(2027, 0, 31, 6, 0);
    expect(local(nextAfter(jan31, { kind: "interval", unit: "month", every: 1 }, jan31, TZ))).toBe("2027-2-28 9:00");
  });
});

describe("store and scheduler", () => {
  let store: ReminderStore;
  let sent: string[];
  let t: number;
  const run = () => fireDueReminders({ store, now: () => t, tz: TZ, send: async (h) => { sent.push(h); } });

  beforeEach(() => {
    store = new ReminderStore(openDb(":memory:"));
    sent = [];
    t = NOW;
  });

  it("fires a one-off reminder once and keeps it until done", async () => {
    const r = store.create("Call <Sam>", t + 60_000, null, t);
    t += 30_000;
    expect(await run()).toBe(0);
    t += 60_000;
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(sent[0]).toContain("Call &lt;Sam&gt;"); // HTML escaped
    expect(store.get(r.id)?.status).toBe("fired");
    store.markDone(r.id);
    expect(store.listOpen()).toHaveLength(0);
  });

  it("reschedules a recurring reminder", async () => {
    const r = store.create("Gym", t + 60_000, { kind: "interval", unit: "day", every: 1 }, t);
    t += 120_000;
    await run();
    const after = store.get(r.id)!;
    expect(after.status).toBe("active");
    expect(after.due_at).toBe(r.due_at + 86_400_000);
  });

  it("delivers late reminders after downtime and marks them late", async () => {
    store.create("Old", t - 3_600_000, null, t - 7_200_000);
    await run();
    expect(sent[0]).toContain("was due");
  });

  it("retries when sending fails", async () => {
    store.create("Retry me", t - 1000, null, t - 5000);
    await expect(fireDueReminders({ store, now: () => t, tz: TZ, send: async () => { throw new Error("network"); } })).rejects.toThrow();
    expect(await run()).toBe(1);
  });

  it("snoozes, edits and deletes", () => {
    const r = store.create("A", t + 1000, null, t);
    store.snooze(r.id, t + 600_000);
    expect(store.get(r.id)?.due_at).toBe(t + 600_000);
    store.update(r.id, "B", t + 5000, null);
    expect(store.get(r.id)?.text).toBe("B");
    store.delete(r.id);
    expect(store.get(r.id)).toBeNull();
  });
});

describe("heartbeat", () => {
  it("fires both due reminders and task notices", async () => {
    const { runScheduledJobs } = await import("../src/core/jobs.js");
    const { TaskStore } = await import("../src/modules/tasks/store.js");
    const { ScheduledStore } = await import("../src/modules/scheduled/store.js");
    const { MonitorStore } = await import("../src/modules/monitor/store.js");
    const { FocusStore } = await import("../src/modules/focus/store.js");
    const { BriefingStore } = await import("../src/modules/briefing/store.js");
    const { InlineKeyboard } = await import("grammy");
    const db = openDb(":memory:");
    const reminders = new ReminderStore(db);
    const tasks = new TaskStore(db);
    reminders.create("Water", NOW - 60_000, null, NOW - 120_000);
    tasks.create("Report", "work", NOW + 3 * 3_600_000, NOW - 2 * 86_400_000);
    const sent: string[] = [];
    const out = await runScheduledJobs({ reminders, tasks, now: () => NOW, tz: TZ, send: async (h) => { sent.push(h); }, focus: new FocusStore(db), scheduled: { store: new ScheduledStore(db), sendMessage: async () => undefined }, monitor: { store: new MonitorStore(db), check: async () => ({ ok: true, detail: "x" }) }, briefing: { store: new BriefingStore(db), build: () => "x", keyboard: () => new InlineKeyboard() } });
    expect(out).toEqual({ reminders: 1, taskNotices: 1, briefing: false, focusEnds: 0, monitorAlerts: 0, scheduledSent: 0 });
    expect(sent).toHaveLength(2);
  });
});
