import { InlineKeyboard, type Composer, type Context } from "grammy";
import { extractPeriod, formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { Entry, JournalStore } from "./store.js";

interface Deps {
  store: JournalStore;
  now: () => number;
  tz: string;
}

const MAX_ENTRY = 4000;
const short = (s: string, n = 400) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function registerJournalCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now, tz } = d;
  const stamp = (ms: number) => formatWhen(ms, now(), tz).replace(" at ", ", ");

  const save = async (ctx: Context, text: string) => {
    const clean = text.trim();
    if (!clean) return;
    if (clean.length > MAX_ENTRY) return ctx.reply(`That entry is too long (max ${MAX_ENTRY} characters).`);
    const e = store.add(clean, now());
    return ctx.reply(`📓 Saved to your journal, ${stamp(e.created_at)}. <i>(#${e.id})</i>`, { parse_mode: "HTML" });
  };

  /** /journal <thought> · /journal on · /journal off */
  owner.command("journal", (ctx) => {
    const arg = ctx.match.trim();
    const low = arg.toLowerCase();
    if (low === "on") {
      store.setMode(true);
      return ctx.reply("📓 Journal mode is ON. Everything you write to me (except commands and reminders/tasks/notes) goes into your journal. Send /journal off to stop.");
    }
    if (low === "off") {
      store.setMode(false);
      return ctx.reply("Journal mode is OFF.");
    }
    if (!arg) return ctx.reply(`Write your thought after the command: /journal Today I finally understood Redis Streams.\nOr send /journal on to save everything you write.\nRead entries with /entries (try /entries last week, /entries redis). Journal mode is currently ${store.isModeOn() ? "ON" : "OFF"}.`);
    return save(ctx, arg);
  });

  /** /entries · /entries yesterday · /entries redis · /entries last week redis */
  owner.command("entries", (ctx) => {
    const arg = ctx.match.trim();
    const period = extractPeriod(arg, now(), tz);
    const rest = period?.rest ?? arg;
    const filter = { from: period?.from, to: period?.to, limit: 8 };
    const results = rest ? store.search(rest, filter) : store.list(filter);
    const what = [rest && `“${esc(rest)}”`, period?.label].filter(Boolean).join(" · ");
    if (!results.length) return ctx.reply(what ? `No journal entries found for ${what.replace(/<[^>]+>/g, "")}.` : "Your journal is empty. Write /journal and a thought!");
    const kb = new InlineKeyboard();
    for (const e of results) kb.text(`🗑 #${e.id}`, `jr:del:${e.id}`);
    const fmt = (e: Entry) => `<b>${stamp(e.created_at)}</b> <i>(#${e.id})</i>\n${esc(short(e.text))}`;
    return ctx.reply(`📓 <b>Journal${what ? `: ${what}` : ""}</b>\n\n${results.map(fmt).join("\n\n")}`, { parse_mode: "HTML", reply_markup: kb });
  });

  // Journal mode catches everything else. This must be registered LAST so commands, reminders, tasks and notes win.
  owner.on("message:text", async (ctx, next) => {
    if (!store.isModeOn() || ctx.msg.text.startsWith("/")) return next();
    await save(ctx, ctx.msg.text);
  });

  owner.callbackQuery(/^jr:del:(\d+)$/, async (ctx) => {
    const e = store.get(Number((ctx.match as unknown as string[])[1]));
    if (!e) return ctx.answerCallbackQuery("Already gone.");
    await ctx.answerCallbackQuery();
    await ctx.reply(`Delete journal entry #${e.id} "${esc(short(e.text, 80))}"? This can't be undone.`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Yes, delete", `jr:delyes:${e.id}`).text("Keep it", "jr:keep"),
    });
  });
  owner.callbackQuery(/^jr:delyes:(\d+)$/, async (ctx) => {
    store.delete(Number((ctx.match as unknown as string[])[1]));
    await ctx.editMessageText("🗑 Deleted.");
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("jr:keep", async (ctx) => {
    await ctx.editMessageText("Okay, I'll keep it.");
    await ctx.answerCallbackQuery();
  });
}
