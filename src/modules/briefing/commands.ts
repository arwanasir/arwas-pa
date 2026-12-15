import { InlineKeyboard, type Composer, type Context } from "grammy";
import { SECTIONS, SECTION_LABEL, parseTimeOfDay, type BriefingStore } from "./store.js";

interface Deps {
  store: BriefingStore;
  build: (now: number) => string;
  now: () => number;
}

export const briefingKeyboard = (): InlineKeyboard => new InlineKeyboard().text("⚙️ Briefing settings", "brf:menu");

export function registerBriefingCommands(owner: Composer<Context>, d: Deps): void {
  const { store } = d;

  const menu = () => {
    const c = store.getConfig();
    const kb = new InlineKeyboard().text(c.enabled ? "🔔 Turn OFF" : "🔕 Turn ON", "brf:toggle").row();
    for (const s of SECTIONS) kb.text(`${c.sections.includes(s) ? "✅" : "⬜"} ${SECTION_LABEL[s]}`, `brf:sec:${s}`).row();
    for (const t of ["07:00", "08:00", "09:00"]) kb.text(`${c.time === t ? "● " : ""}${t}`, `brf:time:${t}`);
    kb.row().text("👀 Preview now", "brf:now");
    const text =
      `☀️ <b>Daily briefing</b>: ${c.enabled ? `ON, every day at <b>${c.time}</b>` : "OFF"}\n` +
      `Tap to choose what it contains. For another time use <code>/briefing time 6:45</code>.`;
    return { text, kb };
  };

  /** /briefing (settings) · /briefing now · /briefing on|off · /briefing time 7:30 */
  owner.command("briefing", async (ctx) => {
    const [cmd, ...rest] = ctx.match.trim().split(/\s+/);
    const arg = (cmd ?? "").toLowerCase();
    if (arg === "now") return ctx.reply(d.build(d.now()), { parse_mode: "HTML" });
    if (arg === "on" || arg === "off") {
      const c = store.getConfig();
      store.saveConfig({ ...c, enabled: arg === "on" });
      return ctx.reply(arg === "on" ? `☀️ Daily briefing is ON. I'll send it every day at ${c.time}.` : "Daily briefing is OFF.");
    }
    if (arg === "time") {
      const t = parseTimeOfDay(rest.join(" "));
      if (!t) return ctx.reply("Give me a time like 7:30, 07:30 or 7am. Example: /briefing time 6:45");
      store.saveConfig({ ...store.getConfig(), time: t });
      return ctx.reply(`Okay! Your briefing will arrive at ${t}.`);
    }
    const v = menu();
    return ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb });
  });

  const refresh = async (ctx: Context, answer: string) => {
    const v = menu();
    await ctx.editMessageText(v.text, { parse_mode: "HTML", reply_markup: v.kb }).catch(() => {});
    await ctx.answerCallbackQuery(answer);
  };
  owner.callbackQuery("brf:menu", async (ctx) => {
    const v = menu();
    await ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb });
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("brf:toggle", async (ctx) => {
    const c = store.getConfig();
    store.saveConfig({ ...c, enabled: !c.enabled });
    await refresh(ctx, c.enabled ? "Briefing off" : "Briefing on");
  });
  owner.callbackQuery(/^brf:sec:(\w+)$/, async (ctx) => {
    const s = (ctx.match as unknown as string[])[1]!;
    if ((SECTIONS as readonly string[]).includes(s)) store.toggleSection(s as (typeof SECTIONS)[number]);
    await refresh(ctx, "Saved");
  });
  owner.callbackQuery(/^brf:time:(\d\d:\d\d)$/, async (ctx) => {
    store.saveConfig({ ...store.getConfig(), time: (ctx.match as unknown as string[])[1]! });
    await refresh(ctx, "Saved");
  });
  owner.callbackQuery("brf:now", async (ctx) => {
    await ctx.reply(d.build(d.now()), { parse_mode: "HTML" });
    await ctx.answerCallbackQuery();
  });
}
