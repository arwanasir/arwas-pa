import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { AvailabilityStore } from "../src/modules/availability/store.js";
import { handleGroupMessage, isAddressedToOwner, type IncomingGroupMessage } from "../src/modules/availability/group.js";
import { DEFAULT_MESSAGES } from "../src/modules/availability/statuses.js";

const OWNER = 111;

describe("isAddressedToOwner", () => {
  it("detects @username, text_mention and replies", () => {
    const m = { chat: { id: -1, type: "group" }, messageId: 1, text: "hey @Arwa_X ping", entities: [{ type: "mention", offset: 4, length: 7 }] };
    expect(isAddressedToOwner(m, OWNER, "arwa_x")).toBe(true);
    expect(isAddressedToOwner(m, OWNER, "someone_else")).toBe(false);
    expect(isAddressedToOwner({ ...m, entities: [{ type: "text_mention", offset: 0, length: 3, user: { id: OWNER } }] }, OWNER, null)).toBe(true);
    expect(isAddressedToOwner({ chat: m.chat, messageId: 2, text: "ok", replyToUserId: OWNER }, OWNER, null)).toBe(true);
    expect(isAddressedToOwner({ chat: m.chat, messageId: 3, text: "hi all" }, OWNER, "arwa_x")).toBe(false);
  });
});

describe("handleGroupMessage", () => {
  let store: AvailabilityStore;
  let sent: { chatId: number; text: string; replyTo: number }[];
  let t: number;
  const deps = () => ({
    store, ownerId: OWNER, now: () => t,
    sendReply: async (chatId: number, text: string, replyTo: number) => { sent.push({ chatId, text, replyTo }); },
  });
  const mention = (over: Partial<IncomingGroupMessage> = {}): IncomingGroupMessage => ({
    chat: { id: -100, type: "supergroup", title: "Class" }, messageId: 7, from: { id: 5, is_bot: false },
    text: "@arwa_x are you there?", entities: [{ type: "mention", offset: 0, length: 7 }], ...over,
  });

  beforeEach(() => {
    store = new AvailabilityStore(openDb(":memory:"));
    store.setOwnerUsername("Arwa_X");
    sent = []; t = 10_000_000;
    store.setStatus("offline", t, null);
  });

  it("stays silent in groups that are not allowed (default)", async () => {
    await handleGroupMessage(mention(), deps());
    expect(sent).toEqual([]);
    expect(store.listGroups()[0]?.allowed).toBe(0); // but the group is listed so she can allow it
  });

  it("replies to a mention in an allowed group, as a reply to that message", async () => {
    store.touchGroup(-100, "Class", t);
    store.setGroupAllowed(-100, true);
    await handleGroupMessage(mention(), deps());
    expect(sent).toEqual([{ chatId: -100, text: DEFAULT_MESSAGES.offline, replyTo: 7 }]);
  });

  it("ignores messages that do not address her, respects cooldown, and online status", async () => {
    store.touchGroup(-100, "Class", t);
    store.setGroupAllowed(-100, true);
    await handleGroupMessage(mention({ text: "hello all", entities: [] }), deps());
    await handleGroupMessage(mention(), deps());
    await handleGroupMessage(mention(), deps());
    expect(sent).toHaveLength(1);
    store.setStatus("online", t, null);
    t += store.getGroupCooldownMs() + 1;
    await handleGroupMessage(mention(), deps());
    expect(sent).toHaveLength(1);
  });

  it("never replies in channels or to bots", async () => {
    store.touchGroup(-100, "Class", t);
    store.setGroupAllowed(-100, true);
    await handleGroupMessage(mention({ from: { id: 9, is_bot: true } }), deps());
    await handleGroupMessage(mention({ chat: { id: -100, type: "channel" } }), deps());
    expect(sent).toEqual([]);
  });
});
