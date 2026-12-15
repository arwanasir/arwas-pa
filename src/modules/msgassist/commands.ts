import { InlineKeyboard, type Composer, type Context } from "grammy";
import type { Db } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { esc } from "../away/summary.js";
import type { AiProvider } from "../assistant/ai.js";
import { TextCache } from "./cache.js";
import { explainJob, isTone, replyJob, rewriteJob, translateJob, TONES, MAX_INPUT, type Job, type Tone } from "./prompts.js";

interface Deps {
  ai: AiProvider;
  db: Db;
  cache?: TextCache;
}

const SETUP =
  "I need an AI helper for this, Arwa, and none is set up yet. Everything else I do works without one.\n\n" +
  "Free and private option: install <b>Ollama</b> (ollama.com) on this computer, run <code>ollama pull qwen2.5:3b</code>, " +
  "then put <code>AI_PROVIDER=ollama</code> in .env and restart me. Nothing leaves your computer that way. " +
  "More options are in the README (\"Message assistant\").";

const USAGE =
  "Forward me a message, or reply to one with a command:\n" +
  "• /explain: what does it mean?\n• /translate Arabic: (or just /translate: English becomes Arabic, anything else English)\n• /reply: suggest replies (add what you want to say: <code>/reply say I can't come</code>)\n" +
  "• /rewrite formal: change the tone of a message (tones: " + TONES.join(", ") + ")\n" +
  "You can also put the text right after the command, e.g. <code>/rewrite polite i cant come tmrw sorry</code>.";

const mainKeyboard = (key: string) =>
  new InlineKeyboard()
    .text("📖 Explain", `ma:x:${key}`)
    .text("🌍 Translate", `ma:t:${key}`)
    .row()
    .text("💬 Suggest reply", `ma:r:${key}`)
    .text("✏️ Rewrite tone", `ma:wm:${key}`);

const toneKeyboard = (key: string) => {
  const kb = new InlineKeyboard();
  TONES.forEach((t, i) => {
    kb.text(t, `ma:w:${t}:${key}`);
    if (i % 3 === 2) kb.row();
  });
  return kb.text("⬅️ Back", `ma:m:${key}`);
};

class LangStore {
  constructor(private db: Db) {}
  /** null = not chosen: translate English <-> Arabic. */
  get(): string | null {
    return (this.db.prepare("SELECT value FROM settings WHERE key = 'msg_lang'").get() as { value: string } | undefined)?.value ?? null;
  }
  clear(): void {
    this.db.prepare("DELETE FROM settings WHERE key = 'msg_lang'").run();
  }
  set(v: string): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES ('msg_lang', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v);
  }
}

export function registerMessageAssistant(owner: Composer<Context>, d: Deps): void {
  const { ai } = d;
  const cache = d.cache ?? new TextCache();
  const lang = new LangStore(d.db);
  let busy = false;

  /** Runs one AI job and shows the answer. Never sends anything to anyone. */
  const run = async (ctx: Context, action: string, job: Job, keyboard?: InlineKeyboard): Promise<void> => {
    if (!ai.available) {
      await ctx.reply(SETUP, { parse_mode: "HTML" });
      return;
    }
    if (busy) {
      await ctx.reply("One moment, Arwa, I'm still working on the last one. 🙂");
      return;
    }
    busy = true;
    try {
      await ctx.replyWithChatAction("typing").catch(() => undefined);
      const out = await ai.complete(job.prompt, { system: job.system, maxTokens: job.maxTokens });
      logger.info(`Message helper: ${action}`); // never log the message itself
      const note = action === "reply" ? "\n\n<i>I never send these for you. Copy the one you like.</i>" : "";
      await ctx.reply(`${esc((out ?? "").slice(0, 3500))}${note}`, { parse_mode: "HTML", reply_markup: keyboard });
    } catch (e) {
      logger.warn(`Message helper failed: ${action}`);
      await ctx.reply(`Sorry Arwa, that didn't work: ${esc(e instanceof Error ? e.message : "unknown problem")}.`, { parse_mode: "HTML" });
    } finally {
      busy = false;
    }
  };

  // ---- forwarded messages: show the action buttons (checked before any other text handling) ----
  owner.on("message", async (ctx, next) => {
    const m = ctx.msg;
    if (!m.forward_origin) return next();
    const text = (m.text ?? m.caption ?? "").trim();
    if (!text) return void (await ctx.reply("I can read text (or a photo's caption) only, Arwa. Forward me a text message."));
    if (!ai.available) return void (await ctx.reply(SETUP, { parse_mode: "HTML" }));
    if (text.length > MAX_INPUT) return void (await ctx.reply(`That message is too long for me (max ${MAX_INPUT} characters).`));
    const key = cache.put(text);
    await ctx.reply("Got it. What should I do with this message?", { reply_markup: mainKeyboard(key) });
  });

  const withText = async (ctx: Context, key: string, fn: (text: string) => Promise<void>) => {
    const text = cache.get(key);
    await ctx.answerCallbackQuery();
    if (!text) return void (await ctx.reply("That message is no longer in my memory (I forget forwarded messages after an hour). Please forward it again."));
    await fn(text);
  };
  owner.callbackQuery(/^ma:x:(\w+)$/, (ctx) => withText(ctx, (ctx.match as unknown as string[])[1]!, (t) => run(ctx, "explain", explainJob(t), mainKeyboard((ctx.match as unknown as string[])[1]!))));
  owner.callbackQuery(/^ma:t:(\w+)$/, (ctx) => withText(ctx, (ctx.match as unknown as string[])[1]!, (t) => run(ctx, "translate", translateJob(t, lang.get()), mainKeyboard((ctx.match as unknown as string[])[1]!))));
  owner.callbackQuery(/^ma:r:(\w+)$/, (ctx) => withText(ctx, (ctx.match as unknown as string[])[1]!, (t) => run(ctx, "reply", replyJob(t), mainKeyboard((ctx.match as unknown as string[])[1]!))));
  owner.callbackQuery(/^ma:w:(\w+):(\w+)$/, (ctx) => {
    const [, tone, key] = ctx.match as unknown as [string, string, string];
    return withText(ctx, key, (t) => (isTone(tone) ? run(ctx, "rewrite", rewriteJob(t, tone), mainKeyboard(key)) : Promise.resolve()));
  });
  owner.callbackQuery(/^ma:wm:(\w+)$/, async (ctx) => {
    const key = (ctx.match as unknown as string[])[1]!;
    await ctx.editMessageText("Which tone?", { reply_markup: toneKeyboard(key) });
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery(/^ma:m:(\w+)$/, async (ctx) => {
    await ctx.editMessageText("What should I do with this message?", { reply_markup: mainKeyboard((ctx.match as unknown as string[])[1]!) });
    await ctx.answerCallbackQuery();
  });

  // ---- commands: reply to a message, or put the text after the command ----
  const repliedText = (ctx: Context): string | null => {
    const r = ctx.msg?.reply_to_message;
    return ((r?.text ?? r?.caption) || "").trim() || null;
  };
  const tooLong = (ctx: Context, t: string) => (t.length > MAX_INPUT ? ctx.reply(`That message is too long for me (max ${MAX_INPUT} characters).`) : null);

  owner.command("explain", async (ctx) => {
    const text = repliedText(ctx) ?? ctx.match.trim();
    if (!text) return void (await ctx.reply(USAGE, { parse_mode: "HTML" }));
    if (await tooLong(ctx, text)) return;
    await run(ctx, "explain", explainJob(text));
  });

  owner.command("translate", async (ctx) => {
    let arg = ctx.match.trim();
    let target: string | null = lang.get();
    const m = arg.match(/^(?:to\s+)?([A-Za-z][A-Za-z ]{1,24}):\s*([\s\S]*)$/);
    if (m) {
      target = m[1]!.trim();
      arg = m[2]!.trim();
    }
    const text = repliedText(ctx) ?? arg;
    if (!text) return void (await ctx.reply(USAGE, { parse_mode: "HTML" }));
    if (await tooLong(ctx, text)) return;
    await run(ctx, "translate", translateJob(text, target));
  });

  owner.command("lang", async (ctx) => {
    const v = ctx.match.trim();
    const cur = lang.get();
    if (!v)
      return void (await ctx.reply(
        cur
          ? `I translate into <b>${esc(cur)}</b> by default. Change it with /lang Arabic, or /lang auto to go back to English ↔ Arabic.`
          : "By default I translate English into Arabic, and anything else into English. To always use one language: /lang Arabic",
        { parse_mode: "HTML" },
      ));
    if (v.toLowerCase() === "auto") {
      lang.clear();
      return void (await ctx.reply("Okay: English becomes Arabic, anything else becomes English."));
    }
    if (!/^[A-Za-z][A-Za-z ]{1,24}$/.test(v)) return void (await ctx.reply("Please give me a language name, e.g. /lang Arabic"));
    lang.set(v);
    await ctx.reply(`Okay, I'll translate into ${esc(v)} by default.`);
  });

  owner.command("reply", async (ctx) => {
    const replied = repliedText(ctx);
    const text = replied ?? ctx.match.trim();
    const hint = replied ? ctx.match.trim() : undefined;
    if (!text) return void (await ctx.reply(USAGE, { parse_mode: "HTML" }));
    if (await tooLong(ctx, text)) return;
    await run(ctx, "reply", replyJob(text, hint));
  });

  owner.command("rewrite", async (ctx) => {
    let arg = ctx.match.trim();
    let tone: Tone = "friendly";
    const first = arg.split(/\s+/)[0]?.toLowerCase().replace(/:$/, "") ?? "";
    if (isTone(first)) {
      tone = first as Tone;
      arg = arg.slice(arg.indexOf(first) + first.length).replace(/^:?\s*/, "");
    }
    const text = repliedText(ctx) ?? arg;
    if (!text) return void (await ctx.reply(USAGE, { parse_mode: "HTML" }));
    if (await tooLong(ctx, text)) return;
    await run(ctx, "rewrite", rewriteJob(text, tone));
  });
}
