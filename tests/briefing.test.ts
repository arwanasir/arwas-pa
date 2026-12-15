import { InlineKeyboard } from "grammy";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { AvailabilityStore } from "../src/modules/availability/store.js";
import { buildBriefing } from "../src/modules/briefing/build.js";
import { maybeSendBriefing } from "../src/modules/briefing/scheduler.js";
import { BriefingStore, DEFAULT_CONFIG, parseTimeOfDay } from "../src/modules/briefing/store.js";
import { NoteStore } from "../src/modules/notes/store.js";
import { ReminderStore } from "../src/modules/reminders/store.js";
import { TaskStore } from "../src/modules/tasks/store.js";

const TZ = "Africa/Addis_Ababa"; // UTC+3
const at = (h: number, m = 0, day = 14) => Date.UTC(2026, 11, day, h - 3, m); // local wall time on 14 Dec 2026 (Mon)

function setup() {
  const db = openDb(":memory:");
  const reminders = new ReminderStore(db);
  const tasks = new TaskStore(db);
  const notes = new NoteStore(db);
  const avail = new AvailabilityStore(db);
  const store = new BriefingStore(db);
  const build = (now: number) => buildBriefing({ reminders, tasks, notes, status: (n) => avail.getState(n) }, store.getConfig(), now, TZ);
  return { db, reminders, tasks, notes, avail, store, build };
}

describe("parseTimeOfDay", () => {
  it("understands common formats", () => {
    expect(parseTimeOfDay("7")).toBe("07:00");
    expect(parseTimeOfDay("7:30")).toBe("07:30");
    expect(parseTimeOfDay("7am")).toBe("07:00");
    expect(parseTimeOfDay("7:30pm")).toBe("19:30");
    expect(parseTimeOfDay("19:00")).toBe("19:00");
    expect(parseTimeOfDay("12am")).toBe("00:00");
  });
  it("rejects nonsense", () => {
    expect(parseTimeOfDay("25:00")).toBeNull();
    expect(parseTimeOfDay("soon")).toBeNull();
  });
});

describe("briefing config", () => {
  it("is off by default and remembers changes", () => {
    const { store } = setup();
    expect(store.getConfig()).toEqual(DEFAULT_CONFIG);
    expect(store.getConfig().enabled).toBe(false);
    store.saveConfig({ ...store.getConfig(), enabled: true, time: "07:30" });
    expect(store.getConfig()).toMatchObject({ enabled: true, time: "07:30" });
    store.toggleSection("notes");
    expect(store.getConfig().sections).not.toContain("notes");
    store.toggleSection("notes");
    expect(store.getConfig().sections).toContain("notes");
  });
});

describe("buildBriefing", () => {
  it("says so when nothing is scheduled", () => {
    const { build } = setup();
    const out = build(at(8));
    expect(out).toContain("Good morning, Arwa");
    expect(out).toContain("Monday, 14 December");
    expect(out).toContain("Nothing scheduled");
  });

  it("lists today's items, overdue work, the week ahead and pinned notes", () => {
    const { reminders, tasks, notes, build } = setup();
    const now = at(8);
    reminders.create("Call <mom>", at(12), null, now);
    reminders.create("Tomorrow thing", at(12, 0, 15), null, now);
    tasks.create("Lab report", "school", at(17), now);
    tasks.create("Old homework", "school", at(8, 0, 12), now - 3 * 86_400_000);
    tasks.create("Project demo", "work", at(10, 0, 17), now);
    tasks.create("Far away", "work", at(10, 0, 30), now);
    notes.create("Wifi password is on the fridge", "general", now);
    const imp = notes.create("Exam is on Friday", "important", now);
    const out = build(now);
    expect(out).toContain("Reminders today");
    expect(out).toContain("12:00 Call &lt;mom&gt;"); // escaped
    expect(out).not.toContain("Tomorrow thing");
    expect(out).toContain("Lab report");
    expect(out).toContain("Overdue");
    expect(out).toContain("Old homework");
    expect(out).toContain("Coming up this week");
    expect(out).toContain("Project demo");
    expect(out).not.toContain("Far away");
    expect(out).toContain("Exam is on Friday");
    expect(out).not.toContain("Wifi password");
    expect(imp.pinned).toBe(1);
  });

  it("respects the chosen sections", () => {
    const { tasks, store, build } = setup();
    tasks.create("Lab report", "school", at(17), at(7));
    store.saveConfig({ ...store.getConfig(), sections: ["reminders"] });
    expect(build(at(8))).not.toContain("Lab report");
  });

  it("mentions your status when you are not online", () => {
    const { avail, build } = setup();
    avail.setStatus("studying", at(7), null);
    expect(build(at(8))).toContain("studying");
  });
});

describe("pinned notes", () => {
  it("can be pinned and unpinned", () => {
    const { notes } = setup();
    const n = notes.create("Remember me", "general", at(8));
    expect(notes.listPinned()).toHaveLength(0);
    notes.setPinned(n.id, true);
    expect(notes.listPinned().map((x) => x.id)).toEqual([n.id]);
    notes.setPinned(n.id, false);
    expect(notes.listPinned()).toHaveLength(0);
  });
});

describe("maybeSendBriefing", () => {
  const run = (s: ReturnType<typeof setup>, now: number, sent: string[], fail = false) =>
    maybeSendBriefing({
      store: s.store, build: s.build, now: () => now, tz: TZ, keyboard: () => new InlineKeyboard(),
      send: async (h) => { if (fail) throw new Error("network"); sent.push(h); },
    });

  it("does nothing while disabled", async () => {
    const s = setup(); const sent: string[] = [];
    expect(await run(s, at(9), sent)).toBe(false);
    expect(sent).toHaveLength(0);
  });

  it("waits for the chosen time, then sends once per day", async () => {
    const s = setup(); const sent: string[] = [];
    s.store.saveConfig({ ...s.store.getConfig(), enabled: true, time: "08:00" });
    expect(await run(s, at(7, 59), sent)).toBe(false);
    expect(await run(s, at(8, 0), sent)).toBe(true);
    expect(await run(s, at(8, 1), sent)).toBe(false);
    expect(await run(s, at(20), sent)).toBe(false);
    expect(sent).toHaveLength(1);
    expect(await run(s, at(8, 0, 15), sent)).toBe(true); // next day
    expect(sent).toHaveLength(2);
  });

  it("still sends if the bot was off for a short while", async () => {
    const s = setup(); const sent: string[] = [];
    s.store.saveConfig({ ...s.store.getConfig(), enabled: true, time: "08:00" });
    expect(await run(s, at(10, 30), sent)).toBe(true);
  });

  it("skips today if the bot was off for too long", async () => {
    const s = setup(); const sent: string[] = [];
    s.store.saveConfig({ ...s.store.getConfig(), enabled: true, time: "08:00" });
    expect(await run(s, at(14), sent)).toBe(false);
    expect(sent).toHaveLength(0);
    expect(await run(s, at(14, 1), sent)).toBe(false); // stays skipped
    expect(await run(s, at(8, 0, 15), sent)).toBe(true); // tomorrow works
  });

  it("retries after a failed send", async () => {
    const s = setup(); const sent: string[] = [];
    s.store.saveConfig({ ...s.store.getConfig(), enabled: true, time: "08:00" });
    await expect(run(s, at(8), sent, true)).rejects.toThrow();
    expect(await run(s, at(8, 1), sent)).toBe(true);
    expect(sent).toHaveLength(1);
  });
});
