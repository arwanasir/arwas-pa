import type { Composer, Context } from "grammy";
import type { Db } from "../../core/db.js";
import { extractPeriod, formatWhen } from "../../core/time.js";
import type { AiProvider } from "../assistant/ai.js";
import { esc } from "../away/summary.js";
import type { JournalStore } from "../journal/store.js";
import type { NoteStore } from "../notes/store.js";
import { askJob } from "./ask.js";
import { searchAll, type Hit } from "./search.js";

interface Deps {
  db: Db;
  notes: NoteStore;
  journal: JournalStore;
  ai: AiProvider;
  now: () => number;
  tz: string;
}

const short = (s: string, n = 160) => (s.replace(/\s+/g, " ").length > n ? s.replace(/\s+/g, " ").slice(0, n - 1) + "…" : s.replace(/\s+/g, " "));
const ICON = { note: "🗒 Notes", journal: "📖 Journal", task: "✅ Tasks", reminder: "⏰ Reminders" } as const;
const ORDER = ["note", "journal", "task", "reminder"] as const;

export function registerSearch(owner: Composer<Context>, d: Deps): void {
  const { now, tz } = d;
  const stamp = (ms: number) => formatWhen(ms, now(), tz).replace(" at ", ", ");

  const line = (h: Hit) => {
    const bits = [stamp(h.at)];
    if (h.kind === "note" && h.extra) bits.push(h.extra);
    if (h.kind === "task" && h.due) bits.push(`due ${stamp(h.due)}`);
    if (h.kind === "reminder" && h.due) bits.push(`for ${stamp(h.due)}`);
    const mark = h.kind === "task" || h.kind === "reminder" ? (h.done ? "✔ " : "• ") : "• ";
    return `${mark}<b>#${h.id}</b> ${esc(short(h.text))}\n   <i>${esc(bits.join(" · "))}</i>`;
  };

  /** Splits "redis streams last week" into words and a time range. */
  const parse = (arg: string) => {
    const p = extractPeriod(arg, now(), tz);
    return { text: (p?.rest ?? arg).trim(), range: p ? { from: p.from, to: p.to } : {}, label: p?.label };
  };

  owner.command("find", async (ctx) => {
    const arg = ctx.match.trim();
    if (!arg) return void (await ctx.reply("What should I look for? Try: /find redis streams\nI search your notes, journal, tasks and reminders. You can add a time: /find exam last week"));
    const { text, range, label } = parse(arg);
    const hits = searchAll(d, text, range);
    const what = `“${esc(text)}”${label ? ` · ${label}` : ""}`;
    if (!hits.length) return void (await ctx.reply(`I found nothing for ${what} in your notes, journal, tasks or reminders.`, { parse_mode: "HTML" }));
    const blocks = ORDER.map((k) => {
      const hs = hits.filter((h) => h.kind === k);
      return hs.length ? `<b>${ICON[k]}</b>\n${hs.map(line).join("\n")}` : "";
    }).filter(Boolean);
    await ctx.reply(`🔎 <b>${what}</b>\n\n${blocks.join("\n\n")}\n\n<i>Want an answer instead of a list? /ask your question</i>`, { parse_mode: "HTML" });
  });

  owner.command("ask", async (ctx) => {
    const q = ctx.match.trim();
    if (!q) return void (await ctx.reply("Ask me about what you saved, e.g. /ask what was my project idea?"));
    if (!d.ai.available)
      return void (await ctx.reply(
        "/ask needs the AI helper, which is off right now. /find works without it.\nTo turn it on, see “Choosing the AI helper” in the README (free with Ollama).",
      ));
    const { text, range } = parse(q);
    const hits = searchAll(d, text, range, 4);
    if (!hits.length) return void (await ctx.reply("I found nothing saved that matches that, so I have nothing to answer from. Try /find with other words."));
    await ctx.reply("🔎 Reading your saved items…");
    try {
      const job = askJob(q, hits);
      const answer = await d.ai.complete(job.prompt, { system: job.system, maxTokens: 400 });
      if (!answer?.trim()) return void (await ctx.reply("The AI helper gave no answer. Try again, or use /find."));
      const sources = hits.map((h, i) => `[${i + 1}] ${h.kind} #${h.id}`).join(" · ");
      await ctx.reply(`${esc(answer.trim())}\n\n<i>Sources: ${esc(sources)}</i>`, { parse_mode: "HTML" });
    } catch (e) {
      await ctx.reply(`Sorry, the AI helper failed: ${esc(e instanceof Error ? e.message : "unknown error")}\nYou can still use /find.`, { parse_mode: "HTML" });
    }
  });
}
