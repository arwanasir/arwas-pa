import { InlineKeyboard, type Composer, type Context } from "grammy";
import { formatDuration } from "../../core/duration.js";
import { esc } from "../away/summary.js";
import { httpCheck, type Checker } from "./check.js";
import { parseAddArgs } from "./parse.js";
import { MAX_MONITORS, type Monitor, type MonitorStore } from "./store.js";

interface Deps {
  store: MonitorStore;
  now: () => number;
  check?: Checker;
}

const ICON = { up: "🟢", down: "🔴", unknown: "⚪" } as const;
const HELP =
  "Tell me which website to watch, Arwa:\n" +
  "• <code>/monitor add example.com</code>\n" +
  "• <code>/monitor add https://myblog.com every 10m My blog</code>\n" +
  "I check every 5 minutes by default and message you when it goes down and when it's back.\n" +
  "See them with /monitors.";

export function registerMonitorCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now } = d;
  const check = d.check ?? httpCheck;

  const line = (m: Monitor) => {
    const icon = m.enabled ? ICON[m.state] : "⏸";
    const when = m.last_checked ? `checked ${formatDuration(now() - m.last_checked)} ago` : "not checked yet";
    const detail = m.enabled && m.last_detail ? ` · ${esc(m.last_detail)}` : m.enabled ? "" : " · paused";
    return `${icon} <b>#${m.id} ${esc(m.name)}</b>\n${esc(m.url)}\nevery ${formatDuration(m.interval_min * 60_000)} · ${when}${detail}`;
  };
  const listView = () => {
    const ms = store.list();
    if (!ms.length) return { text: `You're not watching any websites yet.\n\n${HELP}`, kb: undefined };
    const kb = new InlineKeyboard();
    for (const m of ms) {
      kb.text(`🔄 #${m.id}`, `mon:check:${m.id}`)
        .text(m.enabled ? "⏸ Pause" : "▶️ Resume", `mon:${m.enabled ? "pause" : "resume"}:${m.id}`)
        .text("🗑", `mon:del:${m.id}`)
        .row();
    }
    return { text: `🌐 <b>Your websites</b>\n\n${ms.map(line).join("\n\n")}`, kb };
  };
  const showList = (ctx: Context) => {
    const v = listView();
    return ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb, link_preview_options: { is_disabled: true } });
  };

  const add = async (ctx: Context, input: string) => {
    const a = parseAddArgs(input);
    if (!a.ok) return ctx.reply(a.error);
    if (store.findByUrl(a.url)) return ctx.reply("I'm already watching that address. See /monitors.");
    if (store.count() >= MAX_MONITORS) return ctx.reply(`That's the maximum of ${MAX_MONITORS} websites. Remove one first with /monitors.`);
    const m = store.add(a.name, a.url, a.intervalMin, now());
    await ctx.reply(`🌐 Watching <b>${esc(m.name)}</b> (${esc(m.url)}) every ${formatDuration(m.interval_min * 60_000)}. First check in a moment…`, {
      parse_mode: "HTML",
      link_preview_options: { is_disabled: true },
    });
  };

  /** Manual check: shows the answer right away. It does not trigger alerts, the heartbeat handles those. */
  const checkNow = async (ctx: Context, m: Monitor) => {
    const r = await check(m.url);
    await ctx.reply(`${r.ok ? "🟢" : "🔴"} <b>${esc(m.name)}</b>: ${esc(r.detail)}`, { parse_mode: "HTML" });
  };

  owner.command("monitors", (ctx) => showList(ctx));
  owner.command("monitor", async (ctx) => {
    const arg = ctx.match.trim();
    const [sub = "", ...restParts] = arg.split(/\s+/);
    const rest = restParts.join(" ");
    const w = sub.toLowerCase();
    if (!arg || w === "list") return showList(ctx);
    if (w === "add") return add(ctx, rest);
    if (w === "check") {
      const ms = rest ? [store.get(Number(rest.replace("#", "")))].filter((x): x is Monitor => !!x) : store.list();
      if (!ms.length) return ctx.reply("I couldn't find that website. See /monitors.");
      for (const m of ms) await checkNow(ctx, m);
      return;
    }
    if (w === "remove" || w === "delete") {
      const m = store.get(Number(rest.replace("#", "")));
      if (!m) return ctx.reply("Usage: /monitor remove 2 (numbers are in /monitors)");
      return ctx.reply(`Stop watching <b>${esc(m.name)}</b>?`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("Yes, remove", `mon:delyes:${m.id}`).text("Keep it", "mon:keep"),
      });
    }
    return add(ctx, arg); // /monitor example.com
  });

  const id = (ctx: Context) => Number((ctx.match as unknown as string[])[1]);
  owner.callbackQuery(/^mon:check:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery("Checking…");
    const m = store.get(id(ctx));
    if (m) await checkNow(ctx, m);
  });
  owner.callbackQuery(/^mon:(pause|resume):(\d+)$/, async (ctx) => {
    const [, action, mid] = ctx.match as unknown as [string, string, string];
    store.setEnabled(Number(mid), action === "resume");
    const v = listView();
    await ctx.editMessageText(v.text, { parse_mode: "HTML", reply_markup: v.kb, link_preview_options: { is_disabled: true } });
    await ctx.answerCallbackQuery(action === "resume" ? "Resumed" : "Paused");
  });
  owner.callbackQuery(/^mon:del:(\d+)$/, async (ctx) => {
    const m = store.get(id(ctx));
    await ctx.answerCallbackQuery();
    if (!m) return;
    await ctx.reply(`Stop watching <b>${esc(m.name)}</b>?`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Yes, remove", `mon:delyes:${m.id}`).text("Keep it", "mon:keep"),
    });
  });
  owner.callbackQuery(/^mon:delyes:(\d+)$/, async (ctx) => {
    store.remove(id(ctx));
    await ctx.editMessageText("Removed. I'm no longer watching it.");
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("mon:keep", async (ctx) => {
    await ctx.editMessageText("Okay, keeping it. 👍");
    await ctx.answerCallbackQuery();
  });
}
