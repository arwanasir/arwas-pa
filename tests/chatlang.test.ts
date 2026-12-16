import { describe, expect, it } from "vitest";
import { createBot } from "../src/bot.js";
import { loadConfig } from "../src/core/config.js";
import { openDb } from "../src/core/db.js";
import { ARABIC_MESSAGES } from "../src/modules/availability/statuses.js";

function makeBot() {
  const db = openDb(":memory:");
  const { bot } = createBot(loadConfig({ BOT_TOKEN: "123:abc", OWNER_ID: "42", TIMEZONE: "Africa/Addis_Ababa" }), db);
  bot.botInfo = { id: 1, is_bot: true, first_name: "Nova", username: "nova_bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: true, has_main_web_app: false } as never;
  const sent: { text: string; kb?: any }[] = [];
  bot.api.config.use(async (_p, method, payload) => {
    if (method === "sendMessage" || method === "editMessageText") sent.push({ text: (payload as any).text, kb: (payload as any).reply_markup });
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: 42, type: "private" } } } as never;
  });
  let id = 1;
  const from = { id: 42, is_bot: false, first_name: "A" };
  const chat = { id: 42, type: "private", first_name: "A" };
  const say = (text: string) =>
    bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 1, chat, from, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } } as never);
  const tap = (data: string) => bot.handleUpdate({ update_id: id++, callback_query: { id: String(id), from, chat_instance: "x", data, message: { message_id: 5, date: 1, chat } } } as never);
  return { say, tap, sent, db };
}

describe("/chatlang and /setarabic", () => {
  it("lists people who wrote to you and cycles their language on tap", async () => {
    const t = makeBot();
    await t.say("/chatlang");
    expect(t.sent.at(-1)!.text).toMatch(/No chats yet/);
    t.db.prepare("INSERT INTO known_chats (chat_id, name, username, last_seen) VALUES (7, 'Sara', 'sara', 1)").run();
    await t.say("/chatlang");
    expect(t.sent.at(-1)!.text).toContain("Sara: 🇬🇧 English");
    await t.tap("lang:7");
    expect(t.sent.at(-1)!.text).toContain("Sara: 🌍 Arabic + English");
    await t.tap("lang:7");
    expect(t.sent.at(-1)!.text).toContain("Sara: 🇸🇦 Arabic");
    await t.tap("lang:7");
    expect(t.sent.at(-1)!.text).toContain("Sara: 🇬🇧 English");
    expect((t.db.prepare("SELECT COUNT(*) AS n FROM chat_lang").get() as { n: number }).n).toBe(0);
    await t.say("/chatlang zzz");
    expect(t.sent.at(-1)!.text).toMatch(/don't know anyone/);
  });
  it("saves and resets your own Arabic texts", async () => {
    const t = makeBot();
    await t.say("/setarabic busy مرحباً، أنا مشغولة");
    expect(t.db.prepare("SELECT text FROM status_texts_ar WHERE kind='message' AND status='busy'").get()).toEqual({ text: "مرحباً، أنا مشغولة" });
    await t.say("/setarabic followup busy ما زلت مشغولة");
    expect((t.db.prepare("SELECT COUNT(*) AS n FROM status_texts_ar").get() as { n: number }).n).toBe(2);
    await t.say("/resetarabic busy");
    await t.say("/resetarabic followup busy");
    expect((t.db.prepare("SELECT COUNT(*) AS n FROM status_texts_ar").get() as { n: number }).n).toBe(0);
    await t.say("/setarabic online x");
    expect(t.sent.at(-1)!.text).toMatch(/Usage/);
    expect(ARABIC_MESSAGES.busy.length).toBeGreaterThan(10);
  });
});
