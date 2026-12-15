import { describe, expect, it } from "vitest";
import { createBot } from "../src/bot.js";
import { loadConfig } from "../src/core/config.js";
import { openDb } from "../src/core/db.js";
import { detectIntent } from "../src/modules/assistant/intents.js";
import { findChats, parseSchedule, splitHeadAndText, type KnownChat } from "../src/modules/scheduled/parse.js";
import { deliver, runScheduledSends, type ScheduledJobDeps } from "../src/modules/scheduled/send.js";
import { ScheduledStore } from "../src/modules/scheduled/store.js";

const TZ = "Africa/Addis_Ababa";
const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 14, 9, 0); // Mon 14 Dec, 12:00 local
const chats: KnownChat[] = [
  { chat_id: 1, name: "Sara Ahmed", username: "sara_a", last_seen: NOW - HOUR },
  { chat_id: 2, name: "Sam", username: null, last_seen: NOW - 5 * HOUR },
  { chat_id: 3, name: "Samuel Green", username: null, last_seen: NOW - 6 * HOUR },
];

describe("parsing", () => {
  it("splits at the colon but not inside a time", () => {
    expect(splitHeadAndText("tomorrow at 9:30 to Sara: hello: there")).toEqual({ head: "tomorrow at 9:30 to Sara", text: "hello: there" });
    expect(splitHeadAndText("to Sara tomorrow saying see you")).toEqual({ head: "to Sara tomorrow", text: "see you" });
    expect(splitHeadAndText("tomorrow at 9:30 to Sara")).toBeNull();
  });
  it("finds people by name or username", () => {
    expect(findChats("sara", chats).map((c) => c.chat_id)).toEqual([1]);
    expect(findChats("@sara_a", chats).map((c) => c.chat_id)).toEqual([1]);
    expect(findChats("Sam", chats).map((c) => c.chat_id)).toEqual([2]); // exact beats partial
    expect(findChats("sa", chats)).toHaveLength(3);
  });
  it("understands both word orders", () => {
    const a = parseSchedule("tomorrow at 9am to Sara: Good luck!", NOW, TZ, chats);
    const b = parseSchedule("to Sara on friday at 6pm: See you", NOW, TZ, chats);
    expect(a).toMatchObject({ ok: true, text: "Good luck!", sendAt: Date.UTC(2026, 11, 15, 6, 0) });
    expect(b).toMatchObject({ ok: true, sendAt: Date.UTC(2026, 11, 18, 15, 0) });
    if (a.ok) expect(a.chat.chat_id).toBe(1);
  });
  it("gives clear errors", () => {
    const err = (s: string) => {
      const r = parseSchedule(s, NOW, TZ, chats);
      return r.ok ? "" : r.error;
    };
    expect(err("hello")).toContain("Nothing is sent until you approve");
    expect(err("tomorrow at 9am: hi")).toContain("Who");
    expect(err("to Sara: hi")).toContain("When");
    expect(err("tomorrow at 9am to Nobody: hi")).toContain("don't know a chat");
    expect(err("tomorrow at 9am to sa: hi")).toContain("More than one");
    expect(err("today at 11am to Sara: hi")).toContain("passed");
    expect(err("in 5 years to Sara: hi")).toContain("year");
  });
});

describe("ScheduledStore", () => {
  it("moves state only once, and erases the text when finished", () => {
    const s = new ScheduledStore(openDb(":memory:"));
    const m = s.create(1, "Sara", "secret text", NOW + HOUR, NOW);
    expect(s.move(m.id, "draft", "approved", { mode: "auto" })).toBe(true);
    expect(s.move(m.id, "draft", "approved", { mode: "auto" })).toBe(false);
    s.finish(m.id, "sent", NOW);
    expect(s.get(m.id)).toMatchObject({ state: "sent", text: "" });
  });
  it("deletes drafts you never approved after an hour", () => {
    const s = new ScheduledStore(openDb(":memory:"));
    const m = s.create(1, "Sara", "x", NOW + HOUR, NOW);
    s.purgeDrafts(NOW + 30 * MIN);
    expect(s.get(m.id)).not.toBeNull();
    s.purgeDrafts(NOW + 61 * MIN);
    expect(s.get(m.id)).toBeNull();
  });
});

describe("runScheduledSends", () => {
  function setup(sendFails = false) {
    const store = new ScheduledStore(openDb(":memory:"));
    const sent: { chat: number; text: string }[] = [];
    const notes: string[] = [];
    let at = NOW;
    const deps: ScheduledJobDeps = {
      store, now: () => at, tz: TZ,
      sendMessage: async (chat, text) => { if (sendFails) throw new Error("Bad Request: chat not found"); sent.push({ chat, text }); },
      notify: async (h) => { notes.push(h); },
    };
    const approve = (text: string, sendAt: number, mode: "auto" | "ask") => {
      const m = store.create(1, "Sara", text, sendAt, NOW);
      store.move(m.id, "draft", "approved", { mode });
      return m;
    };
    return { store, sent, notes, deps, approve, setNow: (t: number) => (at = t) };
  }

  it("never sends a draft that was not approved", async () => {
    const { store, sent, deps } = setup();
    store.create(1, "Sara", "unapproved", NOW - HOUR, NOW - 2 * HOUR);
    await runScheduledSends(deps);
    expect(sent).toHaveLength(0);
  });

  it("sends an automatic message once at its time, then erases the text", async () => {
    const { store, sent, notes, deps, approve, setNow } = setup();
    const m = approve("Good luck!", NOW + HOUR, "auto");
    expect(await runScheduledSends(deps)).toBe(0);
    setNow(NOW + HOUR + MIN);
    expect(await runScheduledSends(deps)).toBe(1);
    expect(await runScheduledSends(deps)).toBe(0);
    expect(sent).toEqual([{ chat: 1, text: "Good luck!" }]);
    expect(store.get(m.id)).toMatchObject({ state: "sent", text: "" });
    expect(notes[0]).toContain("Sent your scheduled message");
  });

  it("asks first when you chose that, and sends only after you tap", async () => {
    const { store, sent, notes, deps, approve, setNow } = setup();
    const m = approve("Hi!", NOW + HOUR, "ask");
    setNow(NOW + HOUR);
    await runScheduledSends(deps);
    expect(sent).toHaveLength(0);
    expect(notes[0]).toContain("Hi!");
    expect(store.get(m.id)?.state).toBe("asking");
    await runScheduledSends(deps); // does not ask twice
    expect(notes).toHaveLength(1);
    expect(await deliver(deps, store.get(m.id)!, "asking")).toBe(true);
    expect(await deliver(deps, store.get(m.id)!, "asking")).toBe(false); // double tap
    expect(sent).toHaveLength(1);
  });

  it("asks instead of sending an automatic message that is far too late", async () => {
    const { store, sent, notes, deps, approve, setNow } = setup();
    const m = approve("Happy new year", NOW + HOUR, "auto");
    setNow(NOW + 5 * HOUR); // bot was off
    await runScheduledSends(deps);
    expect(sent).toHaveLength(0);
    expect(notes[0]).toContain("offline");
    expect(store.get(m.id)?.state).toBe("asking");
  });

  it("forgets an unanswered question after a day", async () => {
    const { store, sent, notes, deps, approve, setNow } = setup();
    const m = approve("Hi", NOW + HOUR, "ask");
    setNow(NOW + HOUR);
    await runScheduledSends(deps);
    setNow(NOW + HOUR + 25 * HOUR);
    await runScheduledSends(deps);
    expect(store.get(m.id)).toMatchObject({ state: "expired", text: "" });
    expect(sent).toHaveLength(0);
    expect(notes[1]).toContain("wasn't confirmed");
  });

  it("retries a failing send, then gives up and hands you the text", async () => {
    const { store, notes, deps, approve, setNow } = setup(true);
    const m = approve("Important words", NOW + MIN, "auto");
    for (let i = 0; i < 2; i++) {
      setNow(NOW + 2 * MIN + i * 30_000);
      await runScheduledSends(deps);
      expect(store.get(m.id)?.state).toBe("approved");
      expect(notes).toHaveLength(0);
    }
    setNow(NOW + 4 * MIN);
    await runScheduledSends(deps);
    expect(store.get(m.id)).toMatchObject({ state: "failed", text: "" });
    expect(notes[0]).toContain("Important words");
    expect(notes[0]).toContain("24 hours");
  });
});

describe("phrases", () => {
  const cmd = (s: string) => {
    const i = detectIntent(s);
    return i?.kind === "command" ? i.command : null;
  };
  it("maps sentences", () => {
    expect(cmd("schedule a message to Sara tomorrow at 9am: Good luck")).toBe("/schedule to Sara tomorrow at 9am: Good luck");
    expect(cmd("show scheduled messages")).toBe("/scheduled");
    expect(cmd("schedule my week")).toBeNull();
  });
});

describe("scheduled messages in the bot (no network)", () => {
  function makeBot(connected = true, lastSeenAgoMs = HOUR) {
    const db = openDb(":memory:");
    const config = loadConfig({ BOT_TOKEN: "123:abc", OWNER_ID: "42", TIMEZONE: TZ });
    const { bot, tick } = createBot(config, db);
    bot.botInfo = { id: 1, is_bot: true, first_name: "Nova", username: "nova_bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: true, has_main_web_app: false } as never;
    if (connected) db.prepare("INSERT INTO business_connections (id, user_id, can_reply, is_enabled) VALUES ('conn1', 42, 1, 1)").run();
    db.prepare("INSERT INTO known_chats (chat_id, name, username, last_seen) VALUES (777, 'Sara Ahmed', 'sara_a', ?)").run(Date.now() - lastSeenAgoMs);
    const calls: { method: string; payload: Record<string, unknown> }[] = [];
    bot.api.config.use(async (_p, method, payload) => {
      calls.push({ method, payload: payload as Record<string, unknown> });
      return { ok: true, result: { message_id: 1, date: 0, chat: { id: 42, type: "private" } } } as never;
    });
    let id = 1;
    const chat = { id: 42, type: "private", first_name: "A" };
    const from = { id: 42, is_bot: false, first_name: "A" };
    const say = (text: string) =>
      bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 1, chat, from, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } } as never);
    const tap = (data: string) =>
      bot.handleUpdate({ update_id: id++, callback_query: { id: String(id), from, chat_instance: "x", data, message: { message_id: 5, date: 1, chat } } } as never);
    const texts = () => calls.filter((c) => c.method === "sendMessage").map((c) => String(c.payload.text));
    const sentAsYou = () => calls.filter((c) => c.method === "sendMessage" && c.payload.business_connection_id);
    return { db, tick, say, tap, calls, texts, sentAsYou };
  }

  it("shows a preview, sends nothing before approval, then sends as you after approval", async () => {
    const t = makeBot();
    await t.say("/schedule tomorrow at 9am to Sara: Good luck with your exam!");
    expect(t.texts().join("\n")).toMatch(/check this carefully/);
    expect(t.texts().join("\n")).toMatch(/Sara Ahmed/);
    expect(t.sentAsYou()).toHaveLength(0);
    t.db.prepare("UPDATE scheduled_messages SET send_at = ?").run(Date.now() - 1000);
    await t.tick();
    expect(t.sentAsYou()).toHaveLength(0); // still a draft: nothing leaves
    await t.tap("sch:auto:1");
    await t.tick();
    const out = t.sentAsYou();
    expect(out).toHaveLength(1);
    expect(out[0]!.payload).toMatchObject({ chat_id: 777, text: "Good luck with your exam!", business_connection_id: "conn1" });
    await t.tick();
    expect(t.sentAsYou()).toHaveLength(1); // only once
  });

  it("can be cancelled before sending", async () => {
    const t = makeBot();
    await t.say("/schedule tomorrow at 9am to Sara: Hello");
    await t.tap("sch:ask:1");
    await t.tap("sch:cancel:1");
    t.db.prepare("UPDATE scheduled_messages SET send_at = ?").run(Date.now() - 1000);
    await t.tick();
    expect(t.sentAsYou()).toHaveLength(0);
    expect((t.db.prepare("SELECT text, state FROM scheduled_messages WHERE id = 1").get() as { text: string; state: string })).toEqual({ text: "", state: "cancelled" });
  });

  it("refuses when not connected, and warns about the 24 hour limit", async () => {
    const off = makeBot(false);
    await off.say("/schedule tomorrow at 9am to Sara: Hello");
    expect(off.texts().join("\n")).toMatch(/Business/);
    const old = makeBot(true, 3 * 86_400_000);
    await old.say("/schedule tomorrow at 9am to Sara: Hello");
    expect(old.texts().join("\n")).toMatch(/last 24 hours/);
    expect(old.texts().join("\n")).toMatch(/probably fail/);
  });
});
