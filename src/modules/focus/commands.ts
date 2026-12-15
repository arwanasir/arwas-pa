import { InlineKeyboard, type Api, type Composer, type Context } from "grammy";
import { formatDuration } from "../../core/duration.js";
import { addLocalDays, formatWhen, startOfDay } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { AvailabilityStore } from "../availability/store.js";
import { focusKeyboard } from "./notify.js";
import { parseFocusArgs } from "./parse.js";
import type { FocusSession, FocusStats, FocusStore } from "./store.js";

interface Deps {
  store: FocusStore;
  availability: AvailabilityStore;
  now: () => number;
  tz: string;
  /** Called after your status changed, so away tracking stays in sync. */
  afterStatusChange: (api: Api) => Promise<void>;
}

export function registerFocusCommands(owner: Composer<Context>, d: Deps): void {
  const { store, availability, now, tz } = d;

  const statsLine = (name: string, s: FocusStats) =>
    s.sessions
      ? `${name}: <b>${formatDuration(s.totalMs)}</b> in ${s.sessions} session${s.sessions === 1 ? "" : "s"}`
      : `${name}: nothing yet`;
  const statsText = (): string => {
    const t = now();
    const day = startOfDay(t, tz);
    const tomorrow = addLocalDays(day, 1, tz);
    const today = store.stats(day, tomorrow);
    const week = store.stats(addLocalDays(day, -6, tz), tomorrow);
    const all = store.stats(0, tomorrow);
    const lines = ["📊 <b>Your focus time</b>", statsLine("Today", today), statsLine("Last 7 days", week), statsLine("All time", all)];
    if (week.sessions) lines.push(`Longest session this week: ${formatDuration(week.longestMs)}`);
    if (week.topLabels.length) lines.push("", "Most focused on (7 days):", ...week.topLabels.map((l) => `• ${esc(l.label)}: ${formatDuration(l.ms)}`));
    return lines.join("\n");
  };

  const activeText = (s: FocusSession): string => {
    const end = s.started_at + s.planned_ms;
    const what = s.label ? ` on <b>${esc(s.label)}</b>` : "";
    return `🎯 Focusing${what}: <b>${formatDuration(Math.max(60_000, end - now()))}</b> left (ends ${formatWhen(end, now(), tz)}).`;
  };
  const stopKb = () => new InlineKeyboard().text("⏹ Stop", "focus:stop");

  /** Puts your status back to online, but only if it is still the busy status this session set. */
  const releaseStatus = (s: FocusSession) => {
    if (s.status_since === null) return;
    const st = availability.getState(now());
    if (st.status === "busy" && st.since === s.status_since) availability.setStatus("online", now(), null);
  };

  const start = async (ctx: Context, input: string) => {
    const cur = store.active();
    if (cur) return ctx.reply(`${activeText(cur)}\nStop it first to start a new one.`, { parse_mode: "HTML", reply_markup: stopKb() });
    const a = parseFocusArgs(input);
    if (!a.ok) return ctx.reply(a.error);
    const t = now();
    const wasOnline = availability.getState(t).status === "online";
    const setBusy = wasOnline && !a.quiet;
    if (setBusy) availability.setStatus("busy", t, a.durationMs);
    const s = store.start(a.label, a.durationMs, t, setBusy ? t : null);
    const note = setBusy
      ? "I set you to <b>busy</b> so your auto-reply tells people you're focusing. Reminders still reach you."
      : a.quiet
        ? "I left your status as it is."
        : "I kept your current status.";
    await ctx.reply(`${activeText(s)}\n${note}\nYou can do it! 💪`, { parse_mode: "HTML", reply_markup: stopKb() });
    await d.afterStatusChange(ctx.api);
  };

  const stop = async (ctx: Context) => {
    const cur = store.active();
    if (!cur) return ctx.reply("You're not in a focus session right now. Start one with /focus 25m");
    const done = store.finish(cur.id, "stopped", now())!;
    releaseStatus(cur);
    await ctx.reply(
      `⏹ Stopped. You focused for <b>${formatDuration(done.actual_ms ?? 0)}</b>${done.label ? ` on ${esc(done.label)}` : ""}. Nice work, Arwa!`,
      { parse_mode: "HTML", reply_markup: focusKeyboard() },
    );
    await d.afterStatusChange(ctx.api);
  };

  owner.command("focus", async (ctx) => {
    const arg = ctx.match.trim();
    const w = arg.toLowerCase();
    if (w === "stop" || w === "end" || w === "cancel") return stop(ctx);
    if (w === "stats" || w === "statistics") return ctx.reply(statsText(), { parse_mode: "HTML" });
    if (!arg) {
      const cur = store.active();
      if (cur) return ctx.reply(activeText(cur), { parse_mode: "HTML", reply_markup: stopKb() });
    }
    return start(ctx, arg);
  });

  owner.callbackQuery("focus:stop", async (ctx) => {
    await ctx.answerCallbackQuery();
    await stop(ctx);
  });
  owner.callbackQuery("focus:again", async (ctx) => {
    await ctx.answerCallbackQuery();
    await start(ctx, "25m");
  });
  owner.callbackQuery("focus:stats", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(statsText(), { parse_mode: "HTML" });
  });
}
