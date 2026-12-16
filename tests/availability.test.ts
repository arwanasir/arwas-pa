import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { AvailabilityStore } from "../src/modules/availability/store.js";
import { decideAutoReply, type ReplyContext } from "../src/modules/availability/decide.js";
import { handleBusinessMessage } from "../src/modules/availability/business.js";
import { ARABIC_FOLLOWUPS, ARABIC_MESSAGES, STATUSES, DEFAULT_FOLLOWUPS, DEFAULT_MESSAGES } from "../src/modules/availability/statuses.js";

const OWNER = 111;
const base: ReplyContext = {
  now: 1_000_000, autoReplyEnabled: true, status: "offline", statusText: "hi", chatType: "private",
  senderIsBot: false, senderIsOwner: false, chatRule: null, mode: "all", lastReplyAt: null,
  lastOwnerMsgAt: null, cooldownMs: 60_000, ownerActiveWindowMs: 60_000,
};

describe("decideAutoReply", () => {
  it("replies when offline in a private chat", () => {
    expect(decideAutoReply(base)).toEqual({ reply: true, text: "hi" });
  });
  it.each([
    ["kill switch", { autoReplyEnabled: false }],
    ["group", { chatType: "supergroup" }],
    ["channel", { chatType: "channel" }],
    ["bot", { senderIsBot: true }],
    ["owner", { senderIsOwner: true }],
    ["online", { status: "online" as const }],
    ["excluded", { chatRule: "exclude" as const }],
    ["selected mode without include", { mode: "selected" as const }],
    ["cooldown", { lastReplyAt: 1_000_000 - 1000 }],
    ["owner recently active", { lastOwnerMsgAt: 1_000_000 - 1000 }],
  ])("stays silent: %s", (_n, patch) => {
    expect(decideAutoReply({ ...base, ...patch }).reply).toBe(false);
  });
  it("counts replies: status text, then follow-up after the wait, then nothing", () => {
    const c = { ...base, followUpText: "again", replyCount: 0 };
    expect(decideAutoReply(c)).toEqual({ reply: true, text: "hi" });
    expect(decideAutoReply({ ...c, replyCount: 1, lastReplyAt: 1_000_000 - 1000 })).toEqual({ reply: false, reason: "cooldown" });
    expect(decideAutoReply({ ...c, replyCount: 1, lastReplyAt: 1_000_000 - 61_000 })).toEqual({ reply: true, text: "again" });
    expect(decideAutoReply({ ...c, replyCount: 2, lastReplyAt: 0 }).reply).toBe(false);
    expect(decideAutoReply({ ...c, replyCount: 1, followUpText: null, lastReplyAt: 0 }).reply).toBe(false);
  });
  it("replies again after cooldown, and in selected mode when included", () => {
    expect(decideAutoReply({ ...base, lastReplyAt: 1_000_000 - 61_000 }).reply).toBe(true);
    expect(decideAutoReply({ ...base, mode: "selected", chatRule: "include" }).reply).toBe(true);
  });
});

describe("every status has its own messages", () => {
  it("has a different auto-reply and follow-up for each status except online", () => {
    const statuses = STATUSES.filter((s) => s !== "online");
    expect(statuses).toEqual(["offline", "busy", "studying", "class", "working", "sleeping", "quiet", "detox", "vacation"]);
    expect(new Set(statuses.map((s) => DEFAULT_MESSAGES[s])).size).toBe(statuses.length);
    expect(new Set(statuses.map((s) => DEFAULT_FOLLOWUPS[s])).size).toBe(statuses.length);
    expect(DEFAULT_MESSAGES.class).toMatch(/class|session/);
    expect(DEFAULT_MESSAGES.quiet).toMatch(/mood to talk/);
    expect(DEFAULT_MESSAGES.detox).toMatch(/internet/);
  });
  it("replies for each new status", async () => {
    for (const s of ["class", "quiet", "detox"] as const) {
      const db = openDb(":memory:");
      const store = new AvailabilityStore(db);
      store.saveConnection("c1", OWNER, true, true);
      store.setStatus(s, 1000, null);
      const sent: string[] = [];
      await handleBusinessMessage(
        { businessConnectionId: "c1", chat: { id: 5, type: "private", first_name: "Sam" }, from: { id: 5, is_bot: false } },
        { store, ownerId: OWNER, now: () => 5000, sendReply: async (_c, _i, text) => void sent.push(text) },
      );
      expect(sent).toEqual([DEFAULT_MESSAGES[s]]);
    }
  });
});

describe("handleBusinessMessage", () => {
  let store: AvailabilityStore;
  let sent: string[];
  let t: number;
  const deps = () => ({
    store, ownerId: OWNER, now: () => t,
    sendReply: async (_c: string, _id: number, text: string) => { sent.push(text); },
  });
  const msg = (over: object = {}) => ({
    businessConnectionId: "c1", chat: { id: 5, type: "private", first_name: "Sam" }, from: { id: 5, is_bot: false }, ...over,
  });

  beforeEach(() => {
    store = new AvailabilityStore(openDb(":memory:"));
    store.saveConnection("c1", OWNER, true, true);
    sent = []; t = 10_000_000;
  });

  it("is silent while online", async () => {
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([]);
  });

  it("sends the offline message once, then waits before the follow-up", async () => {
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg(), deps());
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.offline]);
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.offline, DEFAULT_FOLLOWUPS.offline]);
  });

  it("sends a different follow-up the second time, then stays quiet", async () => {
    store.setStatus("busy", t, null);
    await handleBusinessMessage(msg(), deps());
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    t += 10 * store.getCooldownMs();
    await handleBusinessMessage(msg(), deps());
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.busy, DEFAULT_FOLLOWUPS.busy]);
    expect(sent[0]).not.toBe(sent[1]);
  });

  it("each person gets their own first message and follow-up", async () => {
    store.setStatus("busy", t, null);
    await handleBusinessMessage(msg(), deps());
    await handleBusinessMessage(msg({ chat: { id: 6, type: "private", first_name: "Eve" }, from: { id: 6, is_bot: false } }), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.busy, DEFAULT_MESSAGES.busy]);
  });

  it("a new status starts over with the status message", async () => {
    store.setStatus("busy", t, null);
    await handleBusinessMessage(msg(), deps());
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    t += 1000;
    store.setStatus("studying", t, null);
    t += 1000;
    await handleBusinessMessage(msg(), deps());
    expect(sent.at(-1)).toBe(DEFAULT_MESSAGES.studying);
    expect(sent).toHaveLength(3);
  });

  it("uses custom follow-ups and can turn them off", async () => {
    store.setFollowUp("busy", "Still busy, I will remind her!");
    store.setStatus("busy", t, null);
    await handleBusinessMessage(msg(), deps());
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    expect(sent.at(-1)).toBe("Still busy, I will remind her!");

    sent = [];
    store.setFollowUpEnabled(false);
    t += 1000;
    store.setStatus("busy", t, null);
    t += 1000;
    await handleBusinessMessage(msg(), deps());
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.busy]);
  });

  it("uses custom per-status messages", async () => {
    store.setMessage("busy", "In a meeting");
    store.setStatus("busy", t, null);
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual(["In a meeting"]);
  });

  it("ignores groups and foreign connections, and respects exclusions", async () => {
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg({ chat: { id: -9, type: "group" } }), deps());
    await handleBusinessMessage(msg({ businessConnectionId: "nope" }), deps());
    store.setRule(5, "exclude");
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([]);
  });

  it("rejects a connection that belongs to someone else", async () => {
    store.saveConnection("c2", 999, true, true);
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg({ businessConnectionId: "c2" }), deps());
    expect(sent).toEqual([]);
  });

  it("stays quiet after the owner wrote in that chat", async () => {
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg({ from: { id: OWNER, is_bot: false } }), deps());
    t += 1000;
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([]);
  });

  it("does not reply without reply permission", async () => {
    store.saveConnection("c1", OWNER, false, true);
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([]);
  });

  it("timed status reverts to online", () => {
    store.setStatus("studying", t, 60_000);
    expect(store.getState(t + 1000).status).toBe("studying");
    expect(store.getState(t + 61_000).status).toBe("online");
  });
});

describe("reply language per person", () => {
  const msg = (id: number) => ({ businessConnectionId: "c1", chat: { id, type: "private", first_name: "P" + id }, from: { id, is_bot: false } });
  function setup() {
    const db = openDb(":memory:");
    const store = new AvailabilityStore(db);
    store.saveConnection("c1", OWNER, true, true);
    store.setStatus("busy", 1000, null);
    const sent: { chat: number; text: string }[] = [];
    let t = 5000;
    const deps = { store, ownerId: OWNER, now: () => t, sendReply: async (_c: string, chat: number, text: string) => void sent.push({ chat, text }) };
    return { store, sent, deps, tick: (ms: number) => (t += ms) };
  }

  it("English is the default, Arabic + English and Arabic only are per person", async () => {
    const { store, sent, deps } = setup();
    store.setChatLang(6, "ar_en");
    store.setChatLang(7, "ar");
    await handleBusinessMessage(msg(5), deps);
    await handleBusinessMessage(msg(6), deps);
    await handleBusinessMessage(msg(7), deps);
    expect(sent[0]!.text).toBe(DEFAULT_MESSAGES.busy);
    expect(sent[1]!.text).toBe(`${ARABIC_MESSAGES.busy}\n\n${DEFAULT_MESSAGES.busy}`);
    expect(sent[1]!.text.indexOf("أروى")).toBeLessThan(sent[1]!.text.indexOf("Arwa"));
    expect(sent[2]!.text).toBe(ARABIC_MESSAGES.busy);
  });

  it("follow-ups are translated too, and custom texts win", async () => {
    const { store, sent, deps, tick } = setup();
    store.setChatLang(6, "ar_en");
    store.setArabic("followup", "busy", "ما زلت مشغولة");
    await handleBusinessMessage(msg(6), deps);
    tick(store.getCooldownMs() + 1);
    await handleBusinessMessage(msg(6), deps);
    expect(sent[1]!.text).toBe(`ما زلت مشغولة\n\n${DEFAULT_FOLLOWUPS.busy}`);
    store.resetArabic("followup", "busy");
    expect(store.getArabic("followup", "busy")).toBe(ARABIC_FOLLOWUPS.busy);
  });

  it("uses your custom English text inside the bilingual message", async () => {
    const { store, sent, deps } = setup();
    store.setMessage("busy", "In a meeting");
    store.setChatLang(6, "ar_en");
    await handleBusinessMessage(msg(6), deps);
    expect(sent[0]!.text).toBe(`${ARABIC_MESSAGES.busy}\n\nIn a meeting`);
  });

  it("setting a person back to English removes the setting; every status has Arabic text", () => {
    const { store } = setup();
    store.setChatLang(6, "ar");
    store.setChatLang(6, "en");
    expect(store.getChatLang(6)).toBe("en");
    for (const s of STATUSES.filter((x) => x !== "online")) {
      expect(ARABIC_MESSAGES[s]).toMatch(/[؀-ۿ]/);
      expect(ARABIC_FOLLOWUPS[s]).toMatch(/[؀-ۿ]/);
    }
  });
});
