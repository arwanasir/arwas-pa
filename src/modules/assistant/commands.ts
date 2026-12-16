import { InlineKeyboard, type Composer, type Context } from "grammy";
import { detectIntent } from "./intents.js";
import { greeting, intro, thanks } from "./persona.js";
import { localParts } from "../../core/time.js";

interface Deps {
  name: string;
  now: () => number;
  tz: string;
  /** Runs a slash command as if Arwa had typed it (used for plain-sentence requests). */
  runCommand: (ctx: Context, command: string) => Promise<void>;
}

const PAGES: Record<string, { label: string; text: string }> = {
  status: {
    label: "📶 Availability",
    text:
      "<b>Availability and auto-replies</b>\n" +
      "/online /offline /busy /studying /class /working /sleeping /quiet /detox /vacation, add a time like <code>/studying 2h</code>\n" +
      "Each status has its own auto-reply: busy, studying, in class or an online session (/class), working, sleeping, not in the mood to talk (/quiet), off the internet (/detox), offline, vacation. Change any with /setmsg.\n" +
      "Or say: <i>I'm studying for 2 hours</i>, <i>I'm in class</i>, <i>I'm not in the mood to talk</i>, <i>I'm taking an internet break</i>, <i>I'm back</i>\n" +
      "/status · /autoreply on|off (kill switch) · /setmsg &lt;status&gt; &lt;text&gt; · /resetmsg · /followup · /setfollowup &lt;status&gt; &lt;text&gt; · /chatlang (Arabic or Arabic + English for chosen people) · /setarabic &lt;status&gt; &lt;text&gt; · /cooldown · /mode all|selected · /chats\n" +
      "/missed · /tag: who wrote while you were away",
  },
  reminders: {
    label: "⏰ Reminders",
    text:
      "<b>Reminders</b>\n/remind &lt;when and what&gt; or just write: <i>remind me tomorrow at 10 AM to call the bank</i>\n" +
      "Repeating: <i>remind me every Monday at 8 to ...</i>\n/reminders to see, complete, edit or delete",
  },
  tasks: {
    label: "✅ Tasks",
    text:
      "<b>Tasks</b>\n/task &lt;what, by when, #category&gt; or write: <i>add task finish the report by friday #work</i>\n" +
      "/tasks (category, done, categories) · /overdue · /done &lt;id&gt; · /taskedit &lt;id&gt; &lt;changes&gt;\nSay: <i>show my tasks</i>, <i>what's overdue</i>",
  },
  notes: {
    label: "📝 Notes & journal",
    text:
      "<b>Notes and journal</b>\n/note &lt;text #category&gt; or write: <i>remember that I want to learn Redis</i>\n" +
      "/notes (#category, last week, search words) · /noteedit · /pin &lt;id&gt; · /unpin &lt;id&gt;\n" +
      "/journal &lt;thought&gt; (or /journal on to save everything you write) · /entries (yesterday, words)\n" +
      "Say: <i>find notes about redis</i>",
  },
  focus: {
    label: "🎯 Focus",
    text:
      "<b>Focus mode</b>\n/focus 25m physics starts a session (default 25 minutes). I set you to busy so your auto-reply tells people you are focusing, and tell you when time is up.\n" +
      "Add <code>quiet</code> to keep your status as it is: <code>/focus 1h thesis quiet</code>\n/focus (time left) · /focus stop · /focus stats\nSay: <i>focus for 45 minutes</i>, <i>stop focus</i>",
  },
  monitor: {
    label: "🌐 Websites",
    text:
      "<b>Website monitoring</b>\n/monitor add example.com (checks every 5 minutes)\n/monitor add https://myblog.com every 10m My blog\n/monitors to see them, pause, resume, check now or remove\n" +
      "I message you when a site goes down (after 2 failed checks in a row) and when it is back.\nSay: <i>monitor example.com</i>, <i>are my websites up?</i>",
  },
  schedule: {
    label: "📅 Scheduled",
    text:
      "<b>Scheduled messages</b>\n/schedule tomorrow at 9am to Sara: Good luck with your exam!\n" +
      "I show you the exact message, person and time. <b>Nothing is sent unless you approve it.</b> You choose: send automatically at that time, or ask you first.\n" +
      "/scheduled to see or cancel them.\n" +
      "Telegram only lets me send in chats where the person wrote to you in the last 24 hours. If a send fails I message you the text.",
  },
  messages: {
    label: "💬 Messages",
    text:
      "<b>Message helper</b>\nForward me a message and tap what you want: explain, translate, suggest a reply, or rewrite in another tone.\n" +
      "Or reply to a message with /explain, /translate Arabic:, /reply, /rewrite formal. Or type the text after the command.\n" +
      "/translate alone turns English into Arabic and anything else into English. /lang Arabic fixes one language, /lang auto goes back.\n" +
      "I only look at messages you give me, I never send replies for you, and I forget forwarded texts after an hour. Needs an AI helper (see the README).",
  },
  search: {
    label: "🔎 Search",
    text:
      "<b>Smart search</b>\n/find redis streams: looks through your notes, journal, tasks and reminders at once (stems words, so <i>exam</i> finds <i>exams</i>).\n" +
      "Add a time: /find exam last week\nOr just say: <i>find anything about redis</i>, <i>where did I put the wifi password</i>\n" +
      "/ask what was my project idea? gives a short answer from what you saved (needs the AI helper; only the best few matches are given to it, and with Ollama they never leave your computer).",
  },
  briefing: {
    label: "☀️ Briefing",
    text: "<b>Daily briefing</b>\n/briefing for settings (time and sections), /briefing on|off, /briefing now\nSay: <i>what's my day look like?</i>",
  },
  groups: {
    label: "👥 Groups",
    text: "<b>Groups</b>\n/groups choose which groups I may reply in (or send /allowhere inside a group)\n/groupcooldown &lt;minutes&gt;\nIn allowed groups I reply only when someone mentions you or replies to you, and you're not online.",
  },
};

export function helpKeyboard(): InlineKeyboard {
  const kb = new InlineKeyboard();
  const keys = Object.keys(PAGES);
  keys.forEach((k, i) => {
    kb.text(PAGES[k]!.label, `help:${k}`);
    if (i % 2 === 1) kb.row();
  });
  return kb;
}

export function registerAssistantCommands(owner: Composer<Context>, d: Deps): void {
  const menu = (ctx: Context) =>
    ctx.reply("What do you need help with, Arwa? Tap a topic:", { reply_markup: helpKeyboard() });

  owner.command("start", async (ctx) => {
    await ctx.reply(intro(d.name), { parse_mode: "HTML" });
    await menu(ctx);
  });
  owner.command("help", menu);

  owner.callbackQuery(/^help:(\w+)$/, async (ctx) => {
    const page = PAGES[(ctx.match as unknown as string[])[1]!];
    if (!page) return ctx.answerCallbackQuery();
    await ctx.editMessageText(page.text, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("⬅️ Back to menu", "help:menu"),
    });
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery("help:menu", async (ctx) => {
    await ctx.editMessageText("What do you need help with, Arwa? Tap a topic:", { reply_markup: helpKeyboard() });
    await ctx.answerCallbackQuery();
  });

  // Plain sentences. Anything we don't recognise falls through (journal mode, or silence).
  owner.on("message:text", async (ctx, next) => {
    const intent = detectIntent(ctx.msg.text);
    if (!intent) return next();
    if (intent.kind === "greeting") return void (await ctx.reply(greeting(d.name, localParts(d.now(), d.tz).hour)));
    if (intent.kind === "thanks") return void (await ctx.reply(thanks()));
    await d.runCommand(ctx, intent.command);
  });
}
