import { InlineKeyboard, type Composer, type Context } from "grammy";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import { renderTaskList } from "./format.js";
import { normalizeCategory, parseTask } from "./parse.js";
import { DAY_MS, type Task, type TaskStore } from "./store.js";

interface Deps {
  store: TaskStore;
  now: () => number;
  tz: string;
}

const HELP =
  "Add a task, Arwa. For example:\n" +
  "• <code>add task finish the internship report by friday 5pm #work</code>\n" +
  "• <code>/task buy a notebook #personal</code>\n" +
  "See them with /tasks, /tasks work, /overdue, /tasks done";

export function registerTaskCommands(owner: Composer<Context>, d: Deps): void {
  const { store, now, tz } = d;
  const due = (t: Task) => (t.due_at === null ? "no deadline" : formatWhen(t.due_at, now(), tz));

  const listView = (category?: string) => {
    const tasks = store.listOpen(category);
    if (!tasks.length) return { text: category ? `No open tasks in "${esc(category)}". 🎉` : "No open tasks. Enjoy! 🎉", kb: undefined };
    const kb = new InlineKeyboard();
    for (const t of tasks.slice(0, 15)) kb.text(`✅ #${t.id}`, `tl:done:${t.id}:${category ?? ""}`).text(`🗑 #${t.id}`, `task:del:${t.id}`).row();
    const head = category ? `📌 <b>Open tasks: ${esc(category)}</b>` : "📌 <b>Your open tasks</b>";
    return { text: `${head}\n\n${renderTaskList(tasks, now(), tz)}\n\nEdit: <code>/taskedit 3 by monday #work</code>`, kb };
  };

  const create = async (ctx: Context, input: string) => {
    const res = parseTask(input, now(), tz);
    if (!res.ok) return ctx.reply(res.error);
    const { title, category, dueAt } = res.value;
    const t = store.create(title, category ?? "general", dueAt, now());
    return ctx.reply(
      `📝 Added, Arwa: <b>${esc(t.title)}</b>\nCategory: ${esc(t.category)} · Deadline: ${due(t)}  <i>(#${t.id})</i>`,
      { parse_mode: "HTML", reply_markup: new InlineKeyboard().text("✅ Done", `task:done:${t.id}`).text("🗑 Delete", `task:del:${t.id}`) },
    );
  };

  owner.command("task", (ctx) => {
    const input = ctx.match.trim();
    return input ? create(ctx, input) : ctx.reply(HELP, { parse_mode: "HTML" });
  });

  owner.command("tasks", (ctx) => {
    const arg = ctx.match.trim();
    if (arg.toLowerCase() === "done") {
      const done = store.listDone();
      return ctx.reply(done.length ? `✅ <b>Recently completed</b>\n${done.map((t) => `#${t.id} ${esc(t.title)}`).join("\n")}` : "Nothing completed yet.", { parse_mode: "HTML" });
    }
    if (arg.toLowerCase() === "categories") {
      const cats = store.categories();
      return ctx.reply(cats.length ? cats.map((c) => `📂 ${esc(c.category)} — ${c.open} open`).join("\n") : "No categories yet. Add one with #name in a task.", { parse_mode: "HTML" });
    }
    const v = listView(arg ? normalizeCategory(arg) : undefined);
    return ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb });
  });

  owner.command("overdue", (ctx) => {
    const overdue = store.listOverdue(now());
    if (!overdue.length) return ctx.reply("Nothing is overdue. 🌟");
    return ctx.reply(renderTaskList(overdue, now(), tz), { parse_mode: "HTML" });
  });

  owner.command("done", (ctx) => {
    const id = Number(ctx.match.trim().replace("#", ""));
    const t = Number.isInteger(id) ? store.get(id) : null;
    if (!t) return ctx.reply("Usage: /done 3  (see the numbers in /tasks)");
    store.markDone(t.id, now());
    return ctx.reply(`🎉 Nice work! Completed: ${esc(t.title)}`, { parse_mode: "HTML" });
  });

  owner.command("taskedit", (ctx) => {
    const m = ctx.match.trim().match(/^#?(\d+)\s+([\s\S]+)$/);
    if (!m) return ctx.reply("Usage: /taskedit 3 by friday #work   (new wording replaces the title; /taskedit 3 nodue removes the deadline)");
    const old = store.get(Number(m[1]));
    if (!old) return ctx.reply("I can't find that task. Check /tasks for the number.");
    if (/^\s*(nodue|no deadline)\s*$/i.test(m[2]!)) {
      store.update(old.id, old.title, old.category, null, now());
      return ctx.reply(`Removed the deadline from #${old.id}.`);
    }
    const res = parseTask(m[2]!, now(), tz, old.title);
    if (!res.ok) return ctx.reply(res.error);
    const { title, category, dueAt } = res.value;
    store.update(old.id, title, category ?? old.category, dueAt ?? old.due_at, now());
    const t = store.get(old.id)!;
    return ctx.reply(`✏️ Updated #${t.id}: <b>${esc(t.title)}</b> · ${esc(t.category)} · ${due(t)}`, { parse_mode: "HTML" });
  });

  // Plain sentences: "add task ...", "new task ...", "todo ..."
  owner.on("message:text", (ctx, next) => {
    if (/^\s*(please\s+)?(add\s+(a\s+|an\s+)?(new\s+)?task|new\s+task|add\s+to\s*do|to\s*do\b|task\s*:)/i.test(ctx.msg.text)) return create(ctx, ctx.msg.text);
    return next();
  });

  // ---- buttons ----
  const completeFrom = async (ctx: Context, id: number) => {
    const t = store.get(id);
    if (!t) return false;
    store.markDone(id, now());
    return true;
  };
  owner.callbackQuery(/^task:done:(\d+)$/, async (ctx) => {
    const ok = await completeFrom(ctx, Number((ctx.match as unknown as string[])[1]));
    await ctx.answerCallbackQuery(ok ? "Done! 🎉" : "That task no longer exists.");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });
  owner.callbackQuery(/^tl:done:(\d+):(.*)$/, async (ctx) => {
    const [, id, cat] = ctx.match as unknown as [string, string, string];
    const ok = await completeFrom(ctx, Number(id));
    const v = listView(cat || undefined);
    await ctx.editMessageText(v.text, { parse_mode: "HTML", reply_markup: v.kb }).catch(() => {});
    await ctx.answerCallbackQuery(ok ? "Done! 🎉" : "That task no longer exists.");
  });
  owner.callbackQuery(/^task:push:(\d+)$/, async (ctx) => {
    store.push(Number((ctx.match as unknown as string[])[1]), DAY_MS, now());
    await ctx.answerCallbackQuery("Pushed the deadline by one day.");
    await ctx.editMessageReplyMarkup({ reply_markup: undefined }).catch(() => {});
  });
  owner.callbackQuery(/^task:del:(\d+)$/, async (ctx) => {
    const t = store.get(Number((ctx.match as unknown as string[])[1]));
    if (!t) return ctx.answerCallbackQuery("Already gone.");
    await ctx.answerCallbackQuery();
    await ctx.reply(`Delete task #${t.id} "${esc(t.title)}"? This can't be undone.`, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("Yes, delete", `task:delyes:${t.id}`).text("Keep it", "task:keep"),
    });
  });
  owner.callbackQuery(/^task:delyes:(\d+)$/, async (ctx) => {
    store.delete(Number((ctx.match as unknown as string[])[1]));
    await ctx.editMessageText("🗑 Deleted.");
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("task:keep", async (ctx) => {
    await ctx.editMessageText("Okay, I'll keep it.");
    await ctx.answerCallbackQuery();
  });
}
