import { beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { AvailabilityStore } from "../src/modules/availability/store.js";
import { AwayStore } from "../src/modules/away/store.js";
import { chatLink, formatChatList, formatSummary, needsAttention } from "../src/modules/away/summary.js";
import { handleBusinessMessage } from "../src/modules/availability/business.js";
import { handleGroupMessage } from "../src/modules/availability/group.js";

const OWNER = 111;
let av: AvailabilityStore;
let away: AwayStore;
let t: number;

beforeEach(() => {
  const db = openDb(":memory:");
  av = new AvailabilityStore(db);
  away = new AwayStore(db, av);
  av.saveConnection("c1", OWNER, true, true);
  t = 10_000_000;
});

describe("away sessions", () => {
  it("opens when you go away and closes (with the session) when you are back", () => {
    expect(away.sync(t)).toBeNull();
    av.setStatus("offline", t, null);
    expect(away.sync(t)).toBeNull();
    expect(away.currentSession()?.status).toBe("offline");
    av.setStatus("online", t + 3_600_000, null);
    const closed = away.sync(t + 3_600_000);
    expect(closed?.ended_at).toBe(t + 3_600_000);
    expect(away.currentSession()).toBeNull();
  });

  it("closes automatically when a timed status runs out", () => {
    av.setStatus("studying", t, 60_000);
    away.sync(t);
    expect(away.sync(t + 30_000)).toBeNull();
    const closed = away.sync(t + 120_000);
    expect(closed?.ended_at).toBe(t + 60_000);
  });

  it("does not track anything while online", () => {
    expect(away.record(t, 5, "private", 1)).toBe(false);
  });

  it("counts messages per chat and uses categories", () => {
    av.setStatus("offline", t, null);
    av.touchChat(5, "Sam", "sam", t);
    av.touchChat(6, "Boss", null, t);
    away.setCategory(6, "work");
    away.record(t, 5, "private", 1);
    away.record(t + 1, 5, "private", 2);
    away.record(t + 2, 6, "private", 3);
    const s = away.currentSession()!;
    const chats = away.chatsFor(s.id);
    expect(chats.find((c) => c.chat_id === 5)?.count).toBe(2);
    const text = formatSummary({ ...s, ended_at: t + 3_600_000 }, chats, t + 3_600_000);
    expect(text).toContain("<b>3</b> messages in 2 conversations");
    expect(text).toContain("1 work-related");
    expect(text).toContain("1 personal".replace("1", "0")); // nothing tagged personal yet
    expect(text).toContain("1 conversation may need your attention"); // the work chat
  });

  it("says so when nobody wrote", () => {
    av.setStatus("offline", t, null);
    away.sync(t);
    const s = away.currentSession()!;
    expect(formatSummary({ ...s, ended_at: t + 60_000 }, [], t + 60_000)).toContain("nobody wrote");
  });

  it("handled chats stop needing attention until a new message arrives", () => {
    av.setStatus("offline", t, null);
    av.touchChat(6, "Boss", null, t);
    away.setCategory(6, "work");
    away.record(t, 6, "private", 1);
    const s = away.currentSession()!;
    away.setHandled(s.id, 6, true);
    expect(needsAttention(away.chatsFor(s.id)[0]!)).toBe(false);
    away.record(t + 5, 6, "private", 2);
    expect(needsAttention(away.chatsFor(s.id)[0]!)).toBe(true);
  });

  it("cycles categories personal -> work -> other", () => {
    expect(away.getCategory(9)).toBe("other");
    expect(away.cycleCategory(9)).toBe("personal");
    expect(away.cycleCategory(9)).toBe("work");
    expect(away.cycleCategory(9)).toBe("other");
  });
});

describe("links and list", () => {
  it("builds links to the original conversations", () => {
    expect(chatLink({ chat_id: 5, kind: "private", username: "sam", last_message_id: 1 })).toBe("https://t.me/sam");
    expect(chatLink({ chat_id: 5, kind: "private", username: null, last_message_id: 1 })).toBe("tg://user?id=5");
    expect(chatLink({ chat_id: -1001234, kind: "group", username: null, last_message_id: 9 })).toBe("https://t.me/c/1234/9");
    expect(chatLink({ chat_id: -55, kind: "group", username: null, last_message_id: 9 })).toBeNull();
  });
  it("escapes names in HTML", () => {
    const out = formatChatList(
      [{ chat_id: 5, kind: "private", count: 1, first_at: 0, last_at: 0, last_message_id: null, handled: 0, name: "<b>x</b>", username: null, category: "other" }],
      "UTC",
    );
    expect(out).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("integration with handlers", () => {
  const track = (chatId: number, kind: "private" | "group", mid: number | null) => away.record(t, chatId, kind, mid);

  it("tracks DMs even when the auto-reply is suppressed, but never text", async () => {
    av.setStatus("offline", t, null);
    const deps = { store: av, ownerId: OWNER, now: () => t, sendReply: async () => {}, track };
    const msg = { businessConnectionId: "c1", chat: { id: 5, type: "private", first_name: "Sam" }, from: { id: 5, is_bot: false }, messageId: 42 };
    await handleBusinessMessage(msg, deps);
    await handleBusinessMessage(msg, deps); // cooldown: no second reply, still counted
    const chats = away.chatsFor(away.currentSession()!.id);
    expect(chats[0]).toMatchObject({ count: 2, name: "Sam", kind: "private" });
  });

  it("tracks group mentions only in allowed groups", async () => {
    av.setStatus("offline", t, null);
    av.setOwnerUsername("arwa_x");
    const deps = { store: av, ownerId: OWNER, now: () => t, sendReply: async () => {}, track };
    const m = { chat: { id: -1001, type: "supergroup", title: "Class" }, messageId: 7, from: { id: 5, is_bot: false }, text: "@arwa_x hi", entities: [{ type: "mention", offset: 0, length: 7 }] };
    await handleGroupMessage(m, deps);
    expect(away.sync(t) ?? away.currentSession()).toBeTruthy();
    expect(away.chatsFor(away.currentSession()!.id)).toHaveLength(0);
    av.setGroupAllowed(-1001, true);
    await handleGroupMessage(m, deps);
    expect(away.chatsFor(away.currentSession()!.id)[0]).toMatchObject({ kind: "group", count: 1, name: "Class" });
  });
});
