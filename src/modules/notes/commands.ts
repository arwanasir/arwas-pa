import { InlineKeyboard, type Composer, type Context } from "grammy";
import { extractPeriod, formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import { NOTE_INTENT, extractCategory, parseNote } from "./parse.js";
import type { Note, NoteStore } from "./store.js";

interface Deps {
  store: NoteStore;
  now: () => number;
  tz: string;
}

const MAX_NOTE = 4000;
const short = (s: string, n = 220) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function registerNoteCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now, tz } = d;
  const stamp = (ms: number) => formatWhen(ms, now(), tz).replace(" at ", ", ");
  const line = (n: Note) => `${n.pinned ? "📌 " : ""}<b>#${n.id}</b> <i>${esc(n.category)} · ${stamp(n.created_at)}</i>\n${esc(short(n.text))}`;

  const create = async (ctx: Context, input: string) => {
    const p = parseNote(input);
    if (!p) return ctx.reply("What should I remember? Try: remember that I want to learn Redis Streams");
    if (p.text.length > MAX_NOTE) return ctx.reply(`That note is too long (max ${MAX_NOTE} characters).`);
    const n = store.create(p.text, p.category ?? "general", now());
    return ctx.reply(`📝 Saved, Arwa! <i>(#${n.id}, ${esc(n.category)})</i>\n${esc(short(n.text, 300))}`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("📌 Pin", `note:pin:${n.id}`).text("🗑 Delete", `note:del:${n.id}`),
    });
  };

  const setPinned = (ctx: Context, pinned: boolean) => {
    const id = Number(ctx.match?.toString().trim().replace("#", ""));
    const n = Number.isInteger(id) ? store.get(id) : null;
    if (!n) return ctx.reply(`Usage: /${pinned ? "pin" : "unpin"} 3  (numbers are shown in /notes)`);
    store.setPinned(n.id, pinned);
    return ctx.reply(pinned ? `📌 Pinned #${n.id}. It will appear in your daily briefing.` : `Unpinned #${n.id}.`);
  };
  owner.command("pin", (ctx) => setPinned(ctx, true));
  owner.command("unpin", (ctx) => setPinned(ctx, false));
  owner.callbackQuery(/^note:pin:(\d+)$/, async (ctx) => {
    store.setPinned(Number((ctx.match as unknown as string[])[1]), true);
    await ctx.answerCallbackQuery("Pinned! It will appear in your daily briefing.");
  });

  owner.command("note", (ctx) => {
    const input = ctx.match.trim();
    if (!input) return ctx.reply("Write the note after the command, e.g. /note Learn Redis Streams #learning\nOr just say: remember that I want to learn Redis Streams");
    return create(ctx, `note ${input}`);
  });

  /** /notes  ·  /notes #work  ·  /notes last week  ·  /notes redis streams  ·  /notes categories */
  owner.command("notes", (ctx) => {
    const arg = ctx.match.trim();
    if (arg.toLowerCase() === "categories") {
      const cats = store.categories();
      return ctx.reply(cats.length ? cats.map((c) => `📂 ${esc(c.category)} — ${c.count}`).join("\n") : "No notes yet.", { parse_mode: "HTML" });
    }
    const period = extractPeriod(arg, now(), tz);
    const { category, rest } = extractCategory(period?.rest ?? arg);
    const filter = { category: category ?? undefined, from: period?.from, to: period?.to, limit: 10 };
    const results = rest ? store.search(rest, filter) : store.list(filter);
    const what = [rest && `“${esc(rest)}”`, category && `#${esc(category)}`, period?.label].filter(Boolean).join(" · ");
    if (!results.length) return ctx.reply(what ? `I couldn't find any notes for ${what.replace(/<[^>]+>/g, "")}.` : "You haven't saved any notes yet. Try: remember that ...", { parse_mode: undefined });
    const kb = new InlineKeyboard();
    for (const n of results) kb.text(`🗑 #${n.id}`, `note:del:${n.id}`);
    return ctx.reply(`🗒 <b>Notes${what ? `: ${what}` : ""}</b>\n\n${results.map(line).join("\n\n")}\n\nEdit: <code>/noteedit 3 new text #category</code>`, {
      parse_mode: "HTML",
      reply_markup: kb,
    });
  });

  owner.command("noteedit", (ctx) => {
    const m = ctx.match.trim().match(/^#?(\d+)\s+([\s\S]+)$/);
    if (!m) return ctx.reply("Usage: /noteedit 3 new wording #category   (only #category changes the category and keeps the text)");
    const old = store.get(Number(m[1]));
    if (!old) return ctx.reply("I can't find that note. Check /notes for the number.");
    const { category, rest } = extractCategory(m[2]!);
    const text = rest ? rest[0]!.toUpperCase() + rest.slice(1) : old.text;
    if (text.length > MAX_NOTE) return ctx.reply(`That note is too long (max ${MAX_NOTE} characters).`);
    store.update(old.id, text, category ?? old.category, now());
    return ctx.reply(`✏️ Updated #${old.id}.`);
  });

  owner.on("message:text", (ctx, next) => (NOTE_INTENT.test(ctx.msg.text) ? create(ctx, ctx.msg.text) : next()));

  owner.callbackQuery(/^note:del:(\d+)$/, async (ctx) => {
    const n = store.get(Number((ctx.match as unknown as string[])[1]));
    if (!n) return ctx.answerCallbackQuery("Already gone.");
    await ctx.answerCallbackQuery();
    await ctx.reply(`Delete note #${n.id} "${esc(short(n.text, 80))}"? This can't be undone.`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Yes, delete", `note:delyes:${n.id}`).text("Keep it", "note:keep"),
    });
  });
  owner.callbackQuery(/^note:delyes:(\d+)$/, async (ctx) => {
    store.delete(Number((ctx.match as unknown as string[])[1]));
    await ctx.editMessageText("🗑 Deleted.");
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("note:keep", async (ctx) => {
    await ctx.editMessageText("Okay, I'll keep it.");
    await ctx.answerCallbackQuery();
  });
}
