import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { AvailabilityStore } from "../src/modules/availability/store.js";
import { decideAutoReply, type ReplyContext } from "../src/modules/availability/decide.js";
import { handleBusinessMessage } from "../src/modules/availability/business.js";
import { DEFAULT_MESSAGES } from "../src/modules/availability/statuses.js";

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
  it("replies again after cooldown, and in selected mode when included", () => {
    expect(decideAutoReply({ ...base, lastReplyAt: 1_000_000 - 61_000 }).reply).toBe(true);
    expect(decideAutoReply({ ...base, mode: "selected", chatRule: "include" }).reply).toBe(true);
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

  it("sends the offline message once, then respects cooldown", async () => {
    store.setStatus("offline", t, null);
    await handleBusinessMessage(msg(), deps());
    await handleBusinessMessage(msg(), deps());
    expect(sent).toEqual([DEFAULT_MESSAGES.offline]);
    t += store.getCooldownMs() + 1;
    await handleBusinessMessage(msg(), deps());
    expect(sent).toHaveLength(2);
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
