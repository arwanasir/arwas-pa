import { describe, expect, it } from "vitest";
import { createBot } from "../src/bot.js";
import { openDb } from "../src/core/db.js";
import { loadConfig } from "../src/core/config.js";
import { createAiProvider } from "../src/modules/assistant/ai.js";
import { detectIntent } from "../src/modules/assistant/intents.js";

const cmd = (s: string) => {
  const i = detectIntent(s);
  return i?.kind === "command" ? i.command : i?.kind ?? null;
};

describe("detectIntent", () => {
  it("understands the class, quiet and detox statuses", () => {
    expect(cmd("I'm in class")).toBe("/class");
    expect(cmd("I'm attending an online session for 2 hours")).toBe("/class 2h");
    expect(cmd("i am in a lecture")).toBe("/class");
    expect(cmd("I'm not in the mood to talk")).toBe("/quiet");
    expect(cmd("I'm not in the mood to talk for 3 hours")).toBe("/quiet 3h");
    expect(cmd("I don't feel like talking")).toBe("/quiet");
    expect(cmd("do not disturb")).toBe("/quiet");
    expect(cmd("I'm taking an internet break for 1 day")).toBe("/detox 1d");
    expect(cmd("I'm going off the internet")).toBe("/detox");
    expect(cmd("I'm having a digital detox")).toBe("/detox");
    expect(cmd("I'm in the mood for pizza")).toBeNull();
  });

  it("changes status from natural sentences", () => {
    expect(cmd("I'm studying for 2 hours")).toBe("/studying 2h");
    expect(cmd("i am busy")).toBe("/busy");
    expect(cmd("Set me offline for 30 minutes")).toBe("/offline 30m");
    expect(cmd("set my status to offline for 30 minutes")).toBe("/offline 30m");
    expect(cmd("I'm going to sleep")).toBe("/sleeping");
    expect(cmd("I'm on vacation for 3 days")).toBe("/vacation 3d");
    expect(cmd("I'm back!")).toBe("/online");
    expect(cmd("I'll be working for an hour")).toBe("/working 1h");
  });
  it("does not treat ordinary sentences as status changes", () => {
    expect(cmd("I'm working on my thesis tonight")).toBeNull();
    expect(cmd("I'm busy with exams this week and it's stressful")).toBeNull();
    expect(cmd("I studied for 2 hours today")).toBeNull();
  });
  it("answers questions about status, day, tasks, reminders, messages", () => {
    expect(cmd("what's my status?")).toBe("/status");
    expect(cmd("What's my day look like?")).toBe("/briefing now");
    expect(cmd("what do I have today")).toBe("/briefing now");
    expect(cmd("show my tasks")).toBe("/tasks");
    expect(cmd("what do I need to do")).toBe("/tasks");
    expect(cmd("what's overdue")).toBe("/overdue");
    expect(cmd("list my reminders")).toBe("/reminders");
    expect(cmd("who messaged me?")).toBe("/missed");
  });
  it("searches notes and journal", () => {
    expect(cmd("find notes about redis streams")).toBe("/notes redis streams");
    expect(cmd("what did I note about the exam")).toBe("/notes the exam");
    expect(cmd("search my journal for exams")).toBe("/entries exams");
  });
  it("recognises greetings and thanks, ignores commands and other text", () => {
    expect(cmd("hello")).toBe("greeting");
    expect(cmd("Good morning!")).toBe("greeting");
    expect(cmd("thanks")).toBe("thanks");
    expect(cmd("/tasks")).toBeNull();
    expect(cmd("remind me tomorrow at 10 to call mom")).toBeNull();
    expect(cmd("hello everyone, the meeting is moved to friday")).toBeNull();
  });
});

describe("AI provider", () => {
  it("defaults to none and never needs a paid service", async () => {
    const ai = createAiProvider();
    expect(ai.available).toBe(false);
    expect(await ai.complete("hi")).toBeNull();
    expect(() => createAiProvider({ provider: "somepaid" })).toThrow();
  });
});

describe("bot routing (no network)", () => {
  function makeBot() {
    const config = loadConfig({ BOT_TOKEN: "123:abc", OWNER_ID: "42", TIMEZONE: "Africa/Addis_Ababa", ASSISTANT_NAME: "Nova" });
    const { bot } = createBot(config, openDb(":memory:"));
    bot.botInfo = { id: 1, is_bot: true, first_name: "Nova", username: "nova_bot", can_join_groups: true, can_read_all_group_messages: true, supports_inline_queries: false, can_connect_to_business: true, has_main_web_app: false } as never;
    const sent: string[] = [];
    bot.api.config.use(async (_prev, method, payload) => {
      if (method === "sendMessage") sent.push((payload as { text: string }).text);
      return { ok: true, result: { message_id: 1, date: 0, chat: { id: 42, type: "private" } } } as never;
    });
    let id = 1;
    const say = (text: string, from = 42) =>
      bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 1, chat: { id: from, type: "private", first_name: "A" }, from: { id: from, is_bot: false, first_name: "A" }, text, ...(text.startsWith("/") ? { entities: [{ type: "bot_command", offset: 0, length: text.split(" ")[0]!.length }] } : {}) } } as never);
    return { sent, say };
  }

  it("turns a plain sentence into the matching command", async () => {
    const { sent, say } = makeBot();
    await say("I'm studying for 2 hours");
    expect(sent.join("\n")).toMatch(/studying/);
    expect(sent.join("\n")).toMatch(/2h/);
    sent.length = 0;
    await say("what's my status?");
    expect(sent.join("\n")).toMatch(/studying/);
  });

  it("greets, shows the menu and ignores other people", async () => {
    const { sent, say } = makeBot();
    await say("hello");
    expect(sent[0]).toMatch(/Arwa/);
    sent.length = 0;
    await say("/help");
    expect(sent[0]).toMatch(/help with/);
    sent.length = 0;
    await say("hello", 999);
    await say("I'm busy", 999);
    expect(sent).toHaveLength(0);
  });

  it("still lets reminders and tasks understand their own sentences", async () => {
    const { sent, say } = makeBot();
    await say("add task finish the report by friday #work");
    expect(sent.join("\n")).toMatch(/finish the report/i);
    sent.length = 0;
    await say("show my tasks");
    expect(sent.join("\n")).toMatch(/finish the report/i);
  });
});
