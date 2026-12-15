import { describe, expect, it } from "vitest";
import { createBot } from "../src/bot.js";
import { loadConfig } from "../src/core/config.js";
import { openDb } from "../src/core/db.js";
import { parseLooseDuration } from "../src/core/duration.js";
import { detectIntent } from "../src/modules/assistant/intents.js";
import { sendFocusEnds } from "../src/modules/focus/notify.js";
import { parseFocusArgs } from "../src/modules/focus/parse.js";
import { FocusStore } from "../src/modules/focus/store.js";

const TZ = "Africa/Addis_Ababa";
const MIN = 60_000;
const NOW = Date.UTC(2026, 11, 14, 9, 0); // 12:00 local

describe("parseLooseDuration", () => {
  it("reads words and short forms", () => {
    expect(parseLooseDuration("25 minutes")).toBe(25 * MIN);
    expect(parseLooseDuration("an hour")).toBe(60 * MIN);
    expect(parseLooseDuration("half an hour")).toBe(30 * MIN);
    expect(parseLooseDuration("1 hour and 30 minutes")).toBe(90 * MIN);
    expect(parseLooseDuration("soon")).toBeNull();
  });
});

describe("parseFocusArgs", () => {
  it("defaults to 25 minutes", () => {
    expect(parseFocusArgs("")).toEqual({ ok: true, durationMs: 25 * MIN, label: "", quiet: false });
  });
  it("reads duration, label and quiet", () => {
    expect(parseFocusArgs("45m physics")).toEqual({ ok: true, durationMs: 45 * MIN, label: "physics", quiet: false });
    expect(parseFocusArgs("for 2 hours on my thesis")).toMatchObject({ durationMs: 120 * MIN, label: "my thesis" });
    expect(parseFocusArgs("1h30m report quiet")).toMatchObject({ durationMs: 90 * MIN, label: "report", quiet: true });
    expect(parseFocusArgs("50")).toMatchObject({ durationMs: 50 * MIN });
    expect(parseFocusArgs("physics")).toMatchObject({ durationMs: 25 * MIN, label: "physics" });
  });
  it("rejects silly lengths", () => {
    expect(parseFocusArgs("0m").ok).toBe(false);
    expect(parseFocusArgs("20h").ok).toBe(false);
  });
});

describe("FocusStore", () => {
  it("tracks one active session and stats", () => {
    const s = new FocusStore(openDb(":memory:"));
    const a = s.start("physics", 25 * MIN, NOW, null);
    expect(s.active()?.id).toBe(a.id);
    expect(s.dueToEnd(NOW + 24 * MIN)).toHaveLength(0);
    expect(s.dueToEnd(NOW + 25 * MIN)).toHaveLength(1);
    s.finish(a.id, "done", NOW + 25 * MIN);
    const b = s.start("physics", 60 * MIN, NOW + 30 * MIN, null);
    s.finish(b.id, "stopped", NOW + 50 * MIN); // only 20 minutes spent
    const c = s.start("", 10 * MIN, NOW + 60 * MIN, null);
    expect(s.active()?.id).toBe(c.id);
    const st = s.stats(NOW - 1, NOW + 24 * 3_600_000);
    expect(st).toMatchObject({ sessions: 2, totalMs: 45 * MIN, longestMs: 25 * MIN });
    expect(st.topLabels).toEqual([{ label: "physics", ms: 45 * MIN }]);
    expect(s.finish(a.id, "done", NOW)).toBeNull(); // already finished
  });
});

describe("sendFocusEnds", () => {
  it("notifies once when time is up, and retries a failed send", async () => {
    const store = new FocusStore(openDb(":memory:"));
    store.start("physics", 25 * MIN, NOW, null);
    const sent: string[] = [];
    const run = (at: number, fail = false) =>
      sendFocusEnds({ store, now: () => at, tz: TZ, send: async (h) => { if (fail) throw new Error("net"); sent.push(h); } });
    expect(await run(NOW + 10 * MIN)).toBe(0);
    await expect(run(NOW + 26 * MIN, true)).rejects.toThrow();
    expect(store.active()).not.toBeNull();
    expect(await run(NOW + 27 * MIN)).toBe(1);
    expect(await run(NOW + 28 * MIN)).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("physics");
    expect(sent[0]).toContain("1 session, 25m");
    expect(store.active()).toBeNull();
  });
});

describe("focus phrases", () => {
  const cmd = (s: string) => {
    const i = detectIntent(s);
    return i?.kind === "command" ? i.command : null;
  };
  it("maps sentences to /focus", () => {
    expect(cmd("focus for 45 minutes")).toBe("/focus 45 minutes");
    expect(cmd("start a focus session for 1 hour")).toBe("/focus 1 hour");
    expect(cmd("pomodoro")).toBe("/focus");
    expect(cmd("stop focus")).toBe("/focus stop");
    expect(cmd("focus stats")).toBe("/focus stats");
    expect(cmd("I need to focus on my report")).toBeNull();
  });
});

describe("focus in the bot (no network)", () => {
  function makeBot() {
    const config = loadConfig({ BOT_TOKEN: "123:abc", OWNER_ID: "42", TIMEZONE: TZ });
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
    return { sent, say };
  }

  it("starts, sets busy, refuses a second session, stops and shows stats", async () => {
    const { sent, say } = makeBot();
    await say("/focus 25m physics");
    expect(sent.join("\n")).toMatch(/Focusing on <b>physics<\/b>/);
    expect(sent.join("\n")).toMatch(/busy/);
    sent.length = 0;
    await say("/status");
    expect(sent.join("\n")).toMatch(/busy/);
    sent.length = 0;
    await say("/focus 10m");
    expect(sent.join("\n")).toMatch(/Stop it first/);
    sent.length = 0;
    await say("stop focus"); // plain sentence
    expect(sent.join("\n")).toMatch(/Stopped/);
    sent.length = 0;
    await say("/status");
    expect(sent.join("\n")).toMatch(/online/);
    sent.length = 0;
    await say("/focus stats");
    expect(sent.join("\n")).toMatch(/Your focus time/);
  });

  it("keeps your status with quiet, or when you are not online", async () => {
    const { sent, say } = makeBot();
    await say("/focus 20m report quiet");
    sent.length = 0;
    await say("/status");
    expect(sent.join("\n")).toMatch(/online/);
    await say("/focus stop");
    await say("/studying");
    sent.length = 0;
    await say("/focus 20m");
    expect(sent.join("\n")).toMatch(/kept your current status/);
  });
});
