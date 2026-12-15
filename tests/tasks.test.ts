import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { localParts } from "../src/core/time.js";
import { parseTask } from "../src/modules/tasks/parse.js";
import { DAY_MS, TaskStore } from "../src/modules/tasks/store.js";
import { sendTaskNotices } from "../src/modules/tasks/notify.js";
import { renderTaskList } from "../src/modules/tasks/format.js";

const TZ = "Africa/Addis_Ababa";
const NOW = Date.UTC(2026, 11, 14, 20, 0); // Mon 14 Dec 2026, 23:00 local
const local = (ms: number) => {
  const p = localParts(ms, TZ);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${String(p.minute).padStart(2, "0")}`;
};
const ok = (s: string, fb?: string) => {
  const r = parseTask(s, NOW, TZ, fb);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

describe("parseTask", () => {
  it("extracts title, category and deadline", () => {
    const t = ok("add task finish the internship report by friday 5pm #Work");
    expect(t.title).toBe("Finish the internship report");
    expect(t.category).toBe("work");
    expect(local(t.dueAt!)).toBe("2026-12-18 17:00");
  });
  it("uses 18:00 when only a day is given", () => {
    expect(local(ok("submit assignment tomorrow").dueAt!)).toBe("2026-12-15 18:00");
  });
  it("allows tasks with no deadline or category", () => {
    expect(ok("/task buy a notebook".replace("/task ", ""))).toEqual({ title: "Buy a notebook", category: null, dueAt: null });
    expect(ok("todo: call the bank")).toMatchObject({ title: "Call the bank", dueAt: null });
  });
  it("rejects empty titles and past deadlines", () => {
    expect(parseTask("by friday #work", NOW, TZ)).toMatchObject({ ok: false });
    expect(parseTask("pay rent yesterday", NOW, TZ)).toMatchObject({ ok: false });
  });
  it("keeps the old title on a deadline-only edit", () => {
    expect(ok("by monday", "Old title").title).toBe("Old title");
  });
});

describe("TaskStore and notices", () => {
  let store: TaskStore;
  let sent: string[];
  let t: number;
  const run = () => sendTaskNotices({ store, now: () => t, tz: TZ, send: async (h) => { sent.push(h); } });

  beforeEach(() => {
    store = new TaskStore(openDb(":memory:"));
    sent = [];
    t = NOW;
  });

  it("lists by deadline, overdue and categories", () => {
    store.create("later", "work", t + 5 * DAY_MS, t);
    store.create("soon", "work", t + DAY_MS, t);
    store.create("someday", "general", null, t);
    store.create("late", "school", t - 1000, t - 5 * DAY_MS);
    expect(store.listOpen().map((x) => x.title)).toEqual(["late", "soon", "later", "someday"]);
    expect(store.listOpen("work").map((x) => x.title)).toEqual(["soon", "later"]);
    expect(store.listOverdue(t).map((x) => x.title)).toEqual(["late"]);
    expect(store.categories()).toEqual([
      { category: "general", open: 1 }, { category: "school", open: 1 }, { category: "work", open: 2 },
    ]);
  });

  it("completing removes from open and lists as done", () => {
    const a = store.create("a", "general", null, t);
    store.markDone(a.id, t);
    expect(store.listOpen()).toHaveLength(0);
    expect(store.listDone()[0]?.title).toBe("a");
  });

  it("sends a 24h notice and a deadline notice, each once", async () => {
    store.create("Report", "work", t + 3 * DAY_MS, t);
    expect(await run()).toBe(0);
    t += 2.5 * DAY_MS; // 12h before
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    t += DAY_MS; // past the deadline
    expect(await run()).toBe(1);
    expect(await run()).toBe(0);
    expect(sent[0]).toContain("Due");
    expect(sent[1]).toContain("deadline reached");
  });

  it("does not nag about a deadline that is already within 24h at creation", async () => {
    store.create("Soon", "general", t + 3_600_000, t);
    expect(await run()).toBe(0);
    t += 2 * 3_600_000;
    expect(await run()).toBe(1);
  });

  it("does not notify for done tasks, and retries a failed send", async () => {
    const a = store.create("a", "general", t - 1000, t - DAY_MS * 2);
    store.markDone(a.id, t);
    expect(await run()).toBe(0);
    store.create("b", "general", t - 1000, t - DAY_MS * 2);
    await expect(sendTaskNotices({ store, now: () => t, tz: TZ, send: async () => { throw new Error("x"); } })).rejects.toThrow();
    expect(await run()).toBe(1);
  });

  it("push moves the deadline and resets notices", async () => {
    const a = store.create("a", "general", t - 1000, t - 2 * DAY_MS);
    store.push(a.id, DAY_MS, t);
    expect(store.get(a.id)!.due_at).toBe(t + DAY_MS);
    expect(await run()).toBe(0);
  });

  it("renders overdue first and escapes HTML", () => {
    const tasks = [
      store.create("<b>x</b>", "work", t + DAY_MS, t),
      store.create("late one", "school", t - 1000, t - DAY_MS),
    ];
    const out = renderTaskList(tasks, t, TZ);
    expect(out.indexOf("Overdue")).toBeLessThan(out.indexOf("work"));
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});
