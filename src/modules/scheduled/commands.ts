import { InlineKeyboard, type Composer, type Context } from "grammy";
import { formatDuration } from "../../core/duration.js";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import { MAX_PENDING, type Scheduled, type ScheduledStore } from "./store.js";
import { parseSchedule, USAGE, type KnownChat } from "./parse.js";
import { deliver, type ScheduledJobDeps } from "./send.js";

interface Deps {
  store: ScheduledStore;
  chats: () => KnownChat[];
  /** true when the assistant is connected to your account with permission to send */
  canSend: () => boolean;
  now: () => number;
  tz: string;
  jobDeps: (ctx: Context) => ScheduledJobDeps;
}

const DAY = 24 * 3_600_000;
const short = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function registerScheduledCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now, tz } = d;

  const draftKeyboard = (id: number) =>
    new InlineKeyboard()
      .text("✅ Send automatically", `sch:auto:${id}`)
      .row()
      .text("🔔 Ask me first at that time", `sch:ask:${id}`)
      .row()
      .text("✖ Cancel", `sch:cancel:${id}`);

  const create = async (ctx: Context, input: string) => {
    if (!input.trim()) return ctx.reply(USAGE, { parse_mode: "HTML" });
    if (!d.canSend()) {
      return ctx.reply(
        "I can only send from your account through Telegram Business. I'm not connected yet, or I don't have permission to reply.\nIn Telegram: Settings → Business → Chatbots → pick me → allow \"Reply to messages\".",
      );
    }
    if (store.countOpen() >= MAX_PENDING) return ctx.reply(`You already have ${MAX_PENDING} waiting. Cancel some with /scheduled first.`);
    const p = parseSchedule(input, now(), tz, d.chats());
    if (!p.ok) return ctx.reply(p.error, { parse_mode: "HTML" });
    const m = store.create(p.chat.chat_id, p.chat.name, p.text, p.sendAt, now());
    const gap = p.sendAt - p.chat.last_seen;
    const warn =
      gap > DAY
        ? `\n\n⚠️ Telegram lets me send only in chats where the person wrote in the last 24 hours. ${esc(p.chat.name)} last wrote ${formatDuration(now() - p.chat.last_seen)} ago, so at ${formatWhen(p.sendAt, now(), tz)} this will probably fail unless they write again before then. If it fails I'll message you the text.`
        : "";
    return ctx.reply(
      `📅 <b>Please check this carefully</b>\nTo: <b>${esc(p.chat.name)}</b>\nWhen: ${formatWhen(p.sendAt, now(), tz)}\nMessage:\n${esc(p.text)}\n\n` +
        `It would be sent <b>from your own account, as you</b>. Nothing is sent unless you approve it below.${warn}`,
      { parse_mode: "HTML", reply_markup: draftKeyboard(m.id) },
    );
  };
  owner.command("schedule", (ctx) => create(ctx, ctx.match));

  const listView = () => {
    const ms = store.listPending();
    if (!ms.length) return { text: "Nothing is scheduled. Add one with /schedule", kb: undefined };
    const kb = new InlineKeyboard();
    const lines = ms.map((m: Scheduled) => {
      kb.text(`✖ Cancel #${m.id}`, `sch:cancel:${m.id}`).row();
      const how = m.state === "asking" ? "waiting for your OK" : m.mode === "auto" ? "automatic" : "I'll ask first";
      return `<b>#${m.id}</b> to <b>${esc(m.chat_name)}</b> · ${formatWhen(m.send_at, now(), tz)} · <i>${how}</i>\n${esc(short(m.text))}`;
    });
    return { text: `📅 <b>Scheduled messages</b>\n\n${lines.join("\n\n")}`, kb };
  };
  owner.command("scheduled", (ctx) => {
    const v = listView();
    return ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb });
  });

  const id = (ctx: Context) => Number((ctx.match as unknown as string[])[1]);

  owner.callbackQuery(/^sch:(auto|ask):(\d+)$/, async (ctx) => {
    const [, mode, mid] = ctx.match as unknown as [string, "auto" | "ask", string];
    const ok = store.move(Number(mid), "draft", "approved", { mode });
    await ctx.answerCallbackQuery(ok ? "Approved" : "Not available any more");
    if (!ok) return ctx.editMessageText("This draft has expired or was already handled.").catch(() => undefined);
    const m = store.get(Number(mid))!;
    await ctx.editMessageText(
      `✅ Approved. ${mode === "auto" ? "I'll send" : "I'll ask you before sending"} your message to <b>${esc(m.chat_name)}</b> on ${formatWhen(m.send_at, now(), tz)}.\nChange your mind any time with /scheduled.`,
      { parse_mode: "HTML" },
    );
  });

  owner.callbackQuery(/^sch:cancel:(\d+)$/, async (ctx) => {
    const m = store.get(id(ctx));
    const done = !!m && (store.move(m.id, "draft", "cancelled") || store.move(m.id, "approved", "cancelled") || store.move(m.id, "asking", "cancelled"));
    if (done) store.finish(m!.id, "cancelled", now());
    await ctx.answerCallbackQuery(done ? "Cancelled" : "Already handled");
    if (done) await ctx.reply(`✖ Cancelled the message to ${esc(m!.chat_name)}. I deleted its text.`, { parse_mode: "HTML" });
  });

  owner.callbackQuery(/^sch:send:(\d+)$/, async (ctx) => {
    const m = store.get(id(ctx));
    await ctx.answerCallbackQuery(m?.state === "asking" ? "Sending…" : "Already handled");
    if (m?.state === "asking") await deliver(d.jobDeps(ctx), m, "asking");
  });

  owner.callbackQuery(/^sch:skip:(\d+)$/, async (ctx) => {
    const m = store.get(id(ctx));
    const ok = !!m && store.move(m.id, "asking", "skipped");
    if (ok) store.finish(m!.id, "skipped", now());
    await ctx.answerCallbackQuery(ok ? "Skipped" : "Already handled");
    if (ok) await ctx.reply(`⏭ Skipped. Nothing was sent to ${esc(m!.chat_name)}.`, { parse_mode: "HTML" });
  });
}
