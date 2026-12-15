import { InlineKeyboard, type Composer, type Context } from "grammy";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import { parseReminder } from "./parse.js";
import { describeRecurrence } from "./recurrence.js";
import type { Reminder, ReminderStore } from "./store.js";

interface Deps {
  store: ReminderStore;
  now: () => number;
  tz: string;
}

const HELP =
  "Tell me what to remember, Arwa. For example:\n" +
  "• <code>remind me tomorrow at 10 AM to submit my internship report</code>\n" +
  "• <code>remind me every monday at 8am to go to the gym</code>\n" +
  "• <code>/remind in 2 hours call Sam</code>";

export function registerReminderCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now, tz } = d;
  const when = (r: Reminder) => formatWhen(r.due_at, now(), tz) + (r.recurrence ? `, ${describeRecurrence(r.recurrence)}` : "");

  const listView = () => {
    const items = store.listOpen();
    if (!items.length) return { text: "You have no open reminders. 🎉", kb: undefined };
    const kb = new InlineKeyboard();
    const lines = items.slice(0, 15).map((r) => {
      const flag = r.status === "fired" ? "🔔" : r.recurrence ? "🔁" : "⏰";
      kb.text(`✅ #${r.id}`, `rem:done:${r.id}`).text(`🗑 #${r.id}`, `rem:del:${r.id}`).row();
      return `${flag} <b>#${r.id}</b> ${esc(r.text)} — ${when(r)}${r.status === "fired" ? " (waiting for you)" : ""}`;
    });
    return { text: `<b>Your reminders</b>\n${lines.join("\n")}\n\nEdit one: <code>/remedit 3 tomorrow 5pm</code>`, kb };
  };

  const create = async (ctx: Context, input: string) => {
    const res = parseReminder(input, now(), tz);
    if (!res.ok) return ctx.reply(res.error);
    const { text, dueAt, recurrence } = res.value;
    const r = store.create(text, dueAt, recurrence, now());
    return ctx.reply(`✅ Got it, Arwa! I'll remind you <b>${when(r)}</b>:\n${esc(r.text)}  <i>(#${r.id})</i>`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("🗑 Delete", `rem:del:${r.id}`),
    });
  };

  owner.command("remind", (ctx) => {
    const input = ctx.match.trim();
    if (!input) return ctx.reply(HELP, { parse_mode: "HTML" });
    return create(ctx, input);
  });

  owner.command("reminders", (ctx) => {
    const v = listView();
    return ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb });
  });

  owner.command("remedit", (ctx) => {
    const m = ctx.match.trim().match(/^#?(\d+)\s+([\s\S]+)$/);
    if (!m) return ctx.reply("Usage: /remedit 3 tomorrow at 5pm   (or add new wording: /remedit 3 friday 9am to send the report)");
    const old = store.get(Number(m[1]));
    if (!old || old.status === "done") return ctx.reply("I can't find that reminder. Check /reminders for the number.");
    // New wording replaces the old text; a time-only edit keeps it.
    const parsed = parseReminder(m[2]!, now(), tz, old.text);
    if (!parsed.ok) return ctx.reply(parsed.error);
    store.update(old.id, parsed.value.text, parsed.value.dueAt, parsed.value.recurrence ?? old.recurrence);
    const r = store.get(old.id)!;
    return ctx.reply(`✏️ Updated #${r.id}: ${esc(r.text)} — <b>${when(r)}</b>`, { parse_mode: "HTML" });
  });

  // Plain sentences like "Remind me tomorrow at 10 AM to ..." (no command needed).
  owner.on("message:text", (ctx, next) => {
    if (/^\s*(please\s+)?remind\s+me\b/i.test(ctx.msg.text)) return create(ctx, ctx.msg.text);
    return next();
  });

  // ---- buttons ----
  owner.callbackQuery(/^rem:done:(\d+)$/, async (ctx) => {
    const r = store.get(Number((ctx.match as unknown as string[])[1]));
    if (!r) return ctx.answerCallbackQuery("That reminder no longer exists.");
    if (r.recurrence) {
      await ctx.answerCallbackQuery("Noted! It will keep repeating. Delete it to stop.");
    } else {
      store.markDone(r.id);
      await ctx.answerCallbackQuery("Done! 🎉");
    }
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });

  owner.callbackQuery(/^rem:snooze:(\d+):(\d+)$/, async (ctx) => {
    const [, id, min] = ctx.match as unknown as [string, string, string];
    const r = store.get(Number(id));
    if (!r) return ctx.answerCallbackQuery("That reminder no longer exists.");
    // For a repeating reminder the next occurrence is already scheduled, so snoozing makes a one-off copy.
    if (r.recurrence) store.create(r.text, now() + Number(min) * 60_000, null, now());
    else store.snooze(r.id, now() + Number(min) * 60_000);
    await ctx.answerCallbackQuery(`Okay, I'll remind you again in ${min === "60" ? "1 hour" : `${min} minutes`}.`);
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });

  owner.callbackQuery(/^rem:del:(\d+)$/, async (ctx) => {
    const r = store.get(Number((ctx.match as unknown as string[])[1]));
    if (!r) return ctx.answerCallbackQuery("Already gone.");
    await ctx.answerCallbackQuery();
    await ctx.reply(`Delete reminder #${r.id} "${esc(r.text)}"? This can't be undone.`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Yes, delete", `rem:delyes:${r.id}`).text("Keep it", "rem:keep"),
    });
  });
  owner.callbackQuery(/^rem:delyes:(\d+)$/, async (ctx) => {
    store.delete(Number((ctx.match as unknown as string[])[1]));
    await ctx.editMessageText("🗑 Deleted.");
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("rem:keep", async (ctx) => {
    await ctx.editMessageText("Okay, I'll keep it.");
    await ctx.answerCallbackQuery();
  });
}
