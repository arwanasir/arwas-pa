import { describe, expect, it } from "vitest";
import { createBot } from "../src/bot.js";
import { loadConfig } from "../src/core/config.js";
import { openDb } from "../src/core/db.js";
import { detectIntent } from "../src/modules/assistant/intents.js";
import { nextState, normalizeUrl, type CheckResult } from "../src/modules/monitor/check.js";
import { runMonitorChecks } from "../src/modules/monitor/notify.js";
import { parseAddArgs } from "../src/modules/monitor/parse.js";
import { MonitorStore } from "../src/modules/monitor/store.js";

const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 14, 9, 0);

describe("normalizeUrl", () => {
  it("adds https and accepts normal links", () => {
    expect(normalizeUrl("example.com")).toEqual({ ok: true, url: "https://example.com/" });
    expect(normalizeUrl("http://example.com/Blog?x=1")).toEqual({ ok: true, url: "http://example.com/Blog?x=1" });
  });
  it("rejects other schemes, passwords and nonsense", () => {
    expect(normalizeUrl("ftp://example.com").ok).toBe(false);
    expect(normalizeUrl("file:///etc/passwd").ok).toBe(false);
    expect(normalizeUrl("https://user:pw@example.com").ok).toBe(false);
    expect(normalizeUrl("hello").ok).toBe(false);
    expect(normalizeUrl("").ok).toBe(false);
  });
});

describe("parseAddArgs", () => {
  it("reads interval and name", () => {
    expect(parseAddArgs("example.com")).toMatchObject({ ok: true, name: "example.com", intervalMin: 5 });
    expect(parseAddArgs("https://myblog.com every 10m My blog")).toMatchObject({ name: "My blog", intervalMin: 10 });
    expect(parseAddArgs("example.com blog every 2 hours")).toMatchObject({ name: "blog", intervalMin: 120 });
  });
  it("rejects bad intervals", () => {
    expect(parseAddArgs("example.com every 30s").ok).toBe(false);
    expect(parseAddArgs("example.com every 15")).toMatchObject({ intervalMin: 15 });
    expect(parseAddArgs("example.com every 3d").ok).toBe(false);
  });
});

describe("nextState", () => {
  it("needs two failures in a row to declare down, and says when it is back", () => {
    let m = { state: "up" as const, fail_count: 0 };
    let t = nextState(m, false);
    expect(t).toEqual({ state: "up", failCount: 1, alert: null });
    t = nextState({ state: "up", fail_count: 1 }, false);
    expect(t).toEqual({ state: "down", failCount: 2, alert: "down" });
    expect(nextState({ state: "down", fail_count: 2 }, false).alert).toBeNull(); // no repeat alerts
    expect(nextState({ state: "down", fail_count: 3 }, true)).toEqual({ state: "up", failCount: 0, alert: "up" });
    expect(nextState({ state: "up", fail_count: 1 }, true)).toEqual({ state: "up", failCount: 0, alert: null }); // a hiccup
    expect(nextState({ state: "unknown", fail_count: 0 }, true).alert).toBeNull();
    void m;
  });
});

describe("runMonitorChecks", () => {
  function setup() {
    const store = new MonitorStore(openDb(":memory:"));
    const m = store.add("Blog", "https://myblog.com/", 5, NOW);
    let result: CheckResult = { ok: true, detail: "HTTP 200 in 50 ms" };
    const sent: string[] = [];
    const run = (at: number, fail = false) =>
      runMonitorChecks({ store, check: async () => result, now: () => at, send: async (h) => { if (fail) throw new Error("net"); sent.push(h); } });
    return { store, m, sent, run, set: (r: CheckResult) => (result = r) };
  }

  it("is quiet while the site is fine, checks on schedule", async () => {
    const { store, m, sent, run } = setup();
    expect(await run(NOW)).toBe(0);
    expect(store.get(m.id)).toMatchObject({ state: "up", last_checked: NOW });
    expect(store.due(NOW + 4 * MIN)).toHaveLength(0);
    expect(store.due(NOW + 5 * MIN)).toHaveLength(1);
    expect(sent).toHaveLength(0);
  });

  it("alerts once when down, rechecks quickly, and alerts when back", async () => {
    const { store, m, sent, run, set } = setup();
    await run(NOW); // up
    set({ ok: false, detail: "HTTP 503 in 20 ms" });
    expect(await run(NOW + 5 * MIN)).toBe(0); // first failure: no alarm yet
    expect(store.due(NOW + 5 * MIN + 30_000)).toHaveLength(0);
    expect(store.due(NOW + 6 * MIN)).toHaveLength(1); // looked at again after a minute
    expect(await run(NOW + 6 * MIN)).toBe(1);
    expect(sent[0]).toContain("DOWN");
    expect(sent[0]).toContain("HTTP 503");
    expect(await run(NOW + 11 * MIN)).toBe(0); // still down: silent
    set({ ok: true, detail: "HTTP 200 in 60 ms" });
    expect(await run(NOW + 16 * MIN)).toBe(1);
    expect(sent[1]).toContain("back up");
    expect(sent[1]).toContain("10m"); // down since +6m, back at +16m
    expect(store.get(m.id)?.state).toBe("up");
  });

  it("does not lose an alert when sending fails", async () => {
    const { store, m, sent, run, set } = setup();
    await run(NOW);
    set({ ok: false, detail: "timed out" });
    await run(NOW + 5 * MIN);
    await expect(run(NOW + 6 * MIN, true)).rejects.toThrow();
    expect(store.get(m.id)?.state).toBe("up"); // not saved as down yet
    expect(await run(NOW + 7 * MIN)).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("skips paused monitors", async () => {
    const { store, m, run } = setup();
    store.setEnabled(m.id, false);
    expect(store.due(NOW)).toHaveLength(0);
    await run(NOW);
    expect(store.get(m.id)?.last_checked).toBeNull();
  });
});

describe("monitor phrases", () => {
  const cmd = (s: string) => {
    const i = detectIntent(s);
    return i?.kind === "command" ? i.command : null;
  };
  it("maps sentences", () => {
    expect(cmd("monitor example.com")).toBe("/monitor add example.com");
    expect(cmd("Monitor https://MyBlog.com/Path every 10m")).toBe("/monitor add https://MyBlog.com/Path every 10m");
    expect(cmd("are my websites up?")).toBe("/monitors");
    expect(cmd("monitor my sleep")).toBeNull();
  });
});

describe("monitor in the bot (no network)", () => {
  it("adds, lists and refuses duplicates and bad links", async () => {
    const config = loadConfig({ BOT_TOKEN: "123:abc", OWNER_ID: "42", TIMEZONE: "Africa/Addis_Ababa" });
    const { bot } = createBot(config, openDb(":memory:"));
    bot.botInfo = { id: 1, is_bot: true, first_name: "Nova", username: "nova_bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: true, has_main_web_app: false } as never;
    const sent: string[] = [];
    bot.api.config.use(async (_p, method, payload) => {
      if (method === "sendMessage") sent.push((payload as { text: string }).text);
      return { ok: true, result: { message_id: 1, date: 0, chat: { id: 42, type: "private" } } } as never;
    });
    let id = 1;
    const say = (text: string) =>
      bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 1, chat: { id: 42, type: "private", first_name: "A" }, from: { id: 42, is_bot: false, first_name: "A" }, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } } as never);
    await say("monitor example.com");
    expect(sent.join("\n")).toMatch(/Watching <b>example.com<\/b>/);
    sent.length = 0;
    await say("/monitor add example.com");
    expect(sent.join("\n")).toMatch(/already watching/);
    sent.length = 0;
    await say("/monitor add ftp://x.com");
    expect(sent.join("\n")).toMatch(/http/);
    sent.length = 0;
    await say("/monitors");
    expect(sent.join("\n")).toMatch(/#1 example.com/);
  });
});
