import { Bot, InlineKeyboard, type Api } from "grammy";
import type { Update } from "grammy/types";
import { ReminderStore } from "./modules/reminders/store.js";
import { registerReminderCommands } from "./modules/reminders/commands.js";
import { runScheduledJobs } from "./core/jobs.js";
import { TaskStore } from "./modules/tasks/store.js";
import { registerTaskCommands } from "./modules/tasks/commands.js";
import { NoteStore } from "./modules/notes/store.js";
import { registerNoteCommands } from "./modules/notes/commands.js";
import { BriefingStore } from "./modules/briefing/store.js";
import { buildBriefing } from "./modules/briefing/build.js";
import { briefingKeyboard, registerBriefingCommands } from "./modules/briefing/commands.js";
import { JournalStore } from "./modules/journal/store.js";
import { registerJournalCommands } from "./modules/journal/commands.js";
import { AwayStore, type AwaySession } from "./modules/away/store.js";
import { CATEGORY_LABEL, formatChatList, formatSummary } from "./modules/away/summary.js";
import type { Config } from "./core/config.js";
import type { Db } from "./core/db.js";
import { logger } from "./core/logger.js";
import { formatDuration, parseDuration } from "./core/duration.js";
import { AvailabilityStore } from "./modules/availability/store.js";
import { handleGroupMessage } from "./modules/availability/group.js";
import { handleBusinessMessage } from "./modules/availability/business.js";
import { FocusStore } from "./modules/focus/store.js";
import { registerFocusCommands } from "./modules/focus/commands.js";
import { MonitorStore } from "./modules/monitor/store.js";
import { httpCheck } from "./modules/monitor/check.js";
import { registerMonitorCommands } from "./modules/monitor/commands.js";
import { ScheduledStore } from "./modules/scheduled/store.js";
import { registerScheduledCommands } from "./modules/scheduled/commands.js";
import type { ScheduledJobDeps } from "./modules/scheduled/send.js";
import { createAiProvider } from "./modules/assistant/ai.js";
import { registerMessageAssistant } from "./modules/msgassist/commands.js";
import { registerSearch } from "./modules/search/commands.js";
import { registerAssistantCommands } from "./modules/assistant/commands.js";
import { STATUSES, STATUS_EMOJI, isStatus, type ChatLang, type Status } from "./modules/availability/statuses.js";

export function createBot(config: Config, db: Db): { bot: Bot; tick: () => Promise<void> } {
  const bot = new Bot(config.botToken);
  const store = new AvailabilityStore(db);
  const away = new AwayStore(db, store);
  const reminders = new ReminderStore(db);
  const tasks = new TaskStore(db);
  const notes = new NoteStore(db);
  const journal = new JournalStore(db);
  const briefing = new BriefingStore(db);
  const focus = new FocusStore(db);
  const monitors = new MonitorStore(db);
  const scheduled = new ScheduledStore(db);
  /** Your own business connection, if the assistant is connected with permission to reply. */
  const ownConnection = () => store.getConnections().find((c) => c.user_id === config.ownerId && c.is_enabled && c.can_reply);
  /** Sends a message as you. Only used for scheduled messages that you approved. */
  const sendAsOwner = async (api: Api, chatId: number, text: string): Promise<void> => {
    const c = ownConnection();
    if (!c) throw new Error("I am not connected to your account with permission to reply");
    await api.sendMessage(chatId, text, { business_connection_id: c.id });
  };
  const scheduledDeps = (api: Api): ScheduledJobDeps => ({
    store: scheduled,
    sendMessage: (chatId, text) => sendAsOwner(api, chatId, text),
    now,
    tz: config.timezone,
    notify: async (html, keyboard) => {
      await api.sendMessage(config.ownerId, html, { parse_mode: "HTML", reply_markup: keyboard });
    },
  });
  const now = () => Date.now();
  const buildNow = (at: number): string =>
    buildBriefing({ reminders, tasks, notes, status: (t) => store.getState(t) }, briefing.getConfig(), at, config.timezone);

  // ---- Welcome-back summary ----
  const sendSummary = async (api: Api, session: AwaySession): Promise<void> => {
    const chats = away.chatsFor(session.id);
    const kb = chats.length ? new InlineKeyboard().text("📋 Show conversations", `away:list:${session.id}`) : undefined;
    await api.sendMessage(config.ownerId, formatSummary(session, chats, now()), { parse_mode: "HTML", reply_markup: kb });
  };
  /** Keeps away-sessions in sync (also catches timed statuses that ran out) and sends the summary when you are back. */
  const tick = async (api: Api): Promise<void> => {
    const closed = away.sync(now());
    if (closed) await sendSummary(api, closed);
    await runScheduledJobs({
      reminders,
      tasks,
      focus,
      monitor: { store: monitors, check: httpCheck },
      scheduled: { store: scheduled, sendMessage: (chatId, text) => sendAsOwner(api, chatId, text) },
      briefing: { store: briefing, build: buildNow, keyboard: briefingKeyboard },
      now,
      tz: config.timezone,
      send: async (html, keyboard) => {
        await api.sendMessage(config.ownerId, html, { parse_mode: "HTML", reply_markup: keyboard });
      },
    });
  };

  const listView = (sessionId: number) => {
    const chats = away.chatsFor(sessionId);
    const kb = new InlineKeyboard();
    for (const c of chats.filter((x) => !x.handled).slice(0, 10)) {
      kb.text(`✅ Handled: ${c.name.slice(0, 20)}`, `away:done:${sessionId}:${c.chat_id}`).row();
    }
    return { text: formatChatList(chats, config.timezone), kb };
  };

  // ---- Business updates (messages people send to Arwa's personal account) ----
  bot.on("business_connection", async (ctx) => {
    const c = ctx.businessConnection;
    if (c.user.id !== config.ownerId) {
      logger.warn("Ignoring business connection from a non-owner account");
      return;
    }
    const canReply = c.rights?.can_reply ?? (c as { can_reply?: boolean }).can_reply ?? false;
    store.saveConnection(c.id, c.user.id, canReply, c.is_enabled);
    logger.info(`Business connection ${c.is_enabled ? "enabled" : "disabled"}`);
    await ctx.api.sendMessage(
      config.ownerId,
      c.is_enabled
        ? canReply
          ? "✅ Connected to your Telegram account, Arwa! I can now send your auto-replies."
          : "⚠️ Connected, but I don't have permission to reply. In Telegram: Settings → Business → Chatbots → enable \"Reply to messages\"."
        : "Business connection disabled. I won't touch your chats.",
    );
  });

  bot.on("business_message", async (ctx) => {
    const m = ctx.businessMessage;
    try {
      // If the bot was off when you connected it, we never heard about the connection.
      // Ask Telegram about it so auto-replies work without reconnecting.
      const connId = m.business_connection_id;
      if (connId && !store.getConnections().some((x) => x.id === connId)) {
        try {
          const c = await ctx.api.getBusinessConnection(connId);
          if (c?.user?.id === config.ownerId) {
            const canReply = c.rights?.can_reply ?? (c as { can_reply?: boolean }).can_reply ?? false;
            store.saveConnection(c.id, c.user.id, canReply, c.is_enabled);
            logger.info(`Learned about your business connection from a message (can reply: ${canReply})`);
          }
        } catch (e) {
          logger.warn("Could not look up the business connection", e instanceof Error ? e.message : e);
        }
      }
      const outcome = await handleBusinessMessage(
        {
          businessConnectionId: m.business_connection_id!,
          chat: m.chat,
          from: m.from,
          messageId: m.message_id,
        },
        {
          store,
          ownerId: config.ownerId,
          now,
          track: (chatId, kind, messageId) => away.record(now(), chatId, kind, messageId),
          sendReply: async (connId, chatId, text) => {
            await ctx.api.sendMessage(chatId, text, { business_connection_id: connId });
          },
        },
      );
      // No message text is logged, only the decision.
      logger.info(outcome.replied ? "Business message: auto-reply sent" : `Business message: no reply (${outcome.reason ?? "unknown"})`);
    } catch (e) {
      logger.error("Failed to handle business message", e instanceof Error ? e.message : e);
    }
  });

  // ---- Groups (the bot itself replies, only in groups Arwa allowed) ----
  const groups = bot.chatType(["group", "supergroup"]);
  groups.command(["allowhere", "blockhere"], async (ctx) => {
    if (ctx.from?.id !== config.ownerId) return; // silently ignore everyone else
    const allow = ctx.msg.text.startsWith("/allowhere");
    store.touchGroup(ctx.chat.id, ctx.chat.title, now());
    store.setGroupAllowed(ctx.chat.id, allow);
    await ctx.reply(
      allow
        ? "✅ Okay! I'll answer here for Arwa when she's away and gets mentioned or replied to."
        : "🚫 I'll stay silent in this group.",
    );
  });
  groups.on("message", async (ctx) => {
    const m = ctx.msg;
    try {
      await handleGroupMessage(
        {
          chat: ctx.chat,
          messageId: m.message_id,
          from: m.from,
          text: m.text ?? m.caption,
          entities: m.entities ?? m.caption_entities,
          replyToUserId: m.reply_to_message?.from?.id,
        },
        {
          store,
          ownerId: config.ownerId,
          now,
          track: (chatId, kind, messageId) => away.record(now(), chatId, kind, messageId),
          sendReply: async (chatId, text, replyTo) => {
            await ctx.api.sendMessage(chatId, text, {
              reply_parameters: { message_id: replyTo, allow_sending_without_reply: true },
            });
          },
        },
      );
    } catch (e) {
      logger.error("Failed to handle group message", e instanceof Error ? e.message : e);
    }
  });

  // ---- Everything below: owner-only private chat with the bot ----
  const owner = bot.filter((ctx) => ctx.from?.id === config.ownerId && ctx.chat?.type === "private");
  owner.use(async (ctx, next) => {
    store.setOwnerUsername(ctx.from?.username ?? null); // needed to spot @mentions of you in groups
    await next();
  });

  const groupsView = () => {
    const gs = store.listGroups();
    if (!gs.length) return { text: "I haven't seen any groups yet. Add me to a group and send a message there.", kb: undefined };
    const kb = new InlineKeyboard();
    const lines = gs.map((g) => {
      const icon = g.allowed ? "✅" : "🚫";
      kb.text(`${icon} ${g.title.slice(0, 28)}`, `grp:${g.allowed ? "block" : "allow"}:${g.chat_id}`).row();
      return `${icon} ${g.title}`;
    });
    return {
      text: `Groups (tap to toggle):\n${lines.join("\n")}\n\nIn allowed groups I reply only when someone mentions you or replies to you, and you're not online.`,
      kb,
    };
  };
  owner.command("groups", (ctx) => {
    const v = groupsView();
    return ctx.reply(v.text, { reply_markup: v.kb });
  });
  owner.callbackQuery(/^grp:(allow|block):(-?\d+)$/, async (ctx) => {
    const [, action, id] = ctx.match as unknown as [string, string, string];
    store.setGroupAllowed(Number(id), action === "allow");
    const v = groupsView();
    await ctx.editMessageText(v.text, { reply_markup: v.kb });
    await ctx.answerCallbackQuery("Saved");
  });
  owner.command("groupcooldown", (ctx) => {
    const n = Number(ctx.match.trim());
    if (!Number.isInteger(n) || n < 1 || n > 10080) return ctx.reply("Give me minutes, e.g. /groupcooldown 30");
    store.setGroupCooldownMinutes(n);
    return ctx.reply(`Okay! I'll reply at most once every ${formatDuration(n * 60_000)} per group.`);
  });

  const statusText = (): string => {
    const s = store.getState(now());
    const until = s.until ? ` (for another ${formatDuration(s.until - now())})` : "";
    const auto = store.isAutoReplyEnabled() ? "ON" : "OFF";
    const msg = store.getMessage(s.status);
    return (
      `${STATUS_EMOJI[s.status]} You are *${s.status}*${until}\n` +
      `Auto-replies: *${auto}* · Mode: *${store.getMode()}* · Follow-up after *${formatDuration(store.getCooldownMs())}*: *${store.isFollowUpEnabled() ? "ON" : "OFF"}*` +
      (msg ? `\n\nCurrent auto-reply:\n_${msg.replace(/[_*`\[]/g, "\\$&")}_` : "")
    );
  };

  for (const s of STATUSES) {
    owner.command(s, async (ctx) => {
      const arg = ctx.match.trim();
      let duration: number | null = null;
      if (arg) {
        duration = parseDuration(arg);
        if (duration === null) return ctx.reply("I couldn't read that duration, Arwa. Try `2h`, `30m` or `1d`.", { parse_mode: "Markdown" });
      }
      store.setStatus(s, now(), duration);
      await ctx.reply(`${STATUS_EMOJI[s]} Done! You're now *${s}*${duration ? ` for ${formatDuration(duration)}` : ""}.`, {
        parse_mode: "Markdown",
      });
      await tick(ctx.api); // opens an away-session, or sends your welcome-back summary
    });
  }

  owner.command("missed", async (ctx) => {
    await tick(ctx.api);
    const s = away.currentSession() ?? away.lastClosedSession();
    if (!s) return ctx.reply("You haven't been away yet, Arwa, so there's nothing to show.");
    const v = listView(s.id);
    const head = s.ended_at ? "Your last time away:" : `You're ${s.status} right now. So far:`;
    return ctx.reply(`${head}\n\n${v.text}\n\nTap a name to open the chat. I only keep counts and times, never the messages themselves.`, {
      parse_mode: "HTML",
      reply_markup: v.kb,
      link_preview_options: { is_disabled: true },
    });
  });
  owner.callbackQuery(/^away:list:(\d+)$/, async (ctx) => {
    const v = listView(Number((ctx.match as unknown as string[])[1]));
    await ctx.reply(v.text, { parse_mode: "HTML", reply_markup: v.kb, link_preview_options: { is_disabled: true } });
    await ctx.answerCallbackQuery();
  });
  owner.callbackQuery(/^away:done:(\d+):(-?\d+)$/, async (ctx) => {
    const [, sid, cid] = ctx.match as unknown as [string, string, string];
    away.setHandled(Number(sid), Number(cid), true);
    const v = listView(Number(sid));
    await ctx.editMessageText(v.text, { parse_mode: "HTML", reply_markup: v.kb, link_preview_options: { is_disabled: true } });
    await ctx.answerCallbackQuery("Marked as handled");
  });

  const tagView = () => {
    const kb = new InlineKeyboard();
    const items = [
      ...store.recentChats(10).map((c) => ({ id: c.chat_id, name: c.name })),
      ...store.listGroups(5).filter((g) => g.allowed).map((g) => ({ id: g.chat_id, name: g.title })),
    ];
    if (!items.length) return { text: "No chats yet. Once people write to you I'll list them here.", kb: undefined };
    for (const i of items) kb.text(`${CATEGORY_LABEL[away.getCategory(i.id)]} · ${i.name.slice(0, 22)}`, `tag:${i.id}`).row();
    return { text: "Tap a chat to switch its category: personal → work → other. This is used in your welcome-back summary.", kb };
  };
  owner.command("tag", (ctx) => {
    const v = tagView();
    return ctx.reply(v.text, { reply_markup: v.kb });
  });
  owner.callbackQuery(/^tag:(-?\d+)$/, async (ctx) => {
    away.cycleCategory(Number((ctx.match as unknown as string[])[1]));
    const v = tagView();
    await ctx.editMessageText(v.text, { reply_markup: v.kb });
    await ctx.answerCallbackQuery("Saved");
  });

  owner.command("status", (ctx) => ctx.reply(statusText(), { parse_mode: "Markdown" }));

  owner.command("autoreply", (ctx) => {
    const a = ctx.match.trim().toLowerCase();
    if (a !== "on" && a !== "off") return ctx.reply("Use `/autoreply on` or `/autoreply off`.", { parse_mode: "Markdown" });
    store.setAutoReplyEnabled(a === "on");
    return ctx.reply(a === "on" ? "✅ Auto-replies are ON." : "🛑 Auto-replies are OFF. I won't send anything to anyone.");
  });

  owner.command("setmsg", (ctx) => {
    const [name, ...rest] = ctx.match.trim().split(/\s+/);
    const text = rest.join(" ").trim();
    if (!name || !isStatus(name) || name === "online" || !text) {
      return ctx.reply("Usage: `/setmsg busy I'll reply tonight!`\nStatuses: offline, busy, studying, class, working, sleeping, quiet, detox, vacation", {
        parse_mode: "Markdown",
      });
    }
    if (text.length > 1000) return ctx.reply("That message is a bit long. Please keep it under 1000 characters.");
    store.setMessage(name, text);
    return ctx.reply(`Saved your *${name}* auto-reply. ✨`, { parse_mode: "Markdown" });
  });

  owner.command("resetmsg", (ctx) => {
    const name = ctx.match.trim();
    if (!isStatus(name) || name === "online") return ctx.reply("Usage: `/resetmsg busy`", { parse_mode: "Markdown" });
    store.resetMessage(name);
    return ctx.reply(`Restored the default *${name}* message.`, { parse_mode: "Markdown" });
  });

  owner.command("cooldown", (ctx) => {
    const n = Number(ctx.match.trim());
    if (!Number.isInteger(n) || n < 1 || n > 10080) return ctx.reply("Give me minutes between 1 and 10080, e.g. `/cooldown 360`.", { parse_mode: "Markdown" });
    store.setCooldownMinutes(n);
    return ctx.reply(`Okay! If someone writes again at least ${formatDuration(n * 60_000)} after my first reply, they get the follow-up message (and groups get at most one reply per ${formatDuration(n * 60_000)}).`);
  });

  // The second, different message for someone who writes again while you are still away.
  owner.command("followup", (ctx) => {
    const a = ctx.match.trim().toLowerCase();
    if (a === "on" || a === "off") {
      store.setFollowUpEnabled(a === "on");
      return ctx.reply(a === "on" ? "Follow-up messages are ON. Each person gets your status message first, and later one different follow-up. Never more than two." : "Follow-up messages are OFF. Each person gets only the first auto-reply.");
    }
    const s = store.getState(now());
    const cur = s.status === "online" ? null : store.getFollowUp(s.status);
    return ctx.reply(
      `Follow-ups are ${store.isFollowUpEnabled() ? "ON" : "OFF"}. If the same person writes again (at least ${formatDuration(store.getCooldownMs())} after my first reply, see /cooldown) while your status stays the same, I send one different message, then stay quiet.` +
        (cur ? `\n\nCurrent follow-up for ${s.status}:\n${cur}` : "") +
        "\n\n/followup on|off · /setfollowup <status> <text> · /resetfollowup <status>",
    );
  });
  owner.command("setfollowup", (ctx) => {
    const [name, ...rest] = ctx.match.trim().split(/\s+/);
    const text = rest.join(" ").trim();
    if (!name || !isStatus(name) || name === "online" || !text) return ctx.reply("Usage: /setfollowup busy Arwa is still busy, I'll remind her to reply!\nStatuses: offline, busy, studying, class, working, sleeping, quiet, detox, vacation");
    if (text.length > 1000) return ctx.reply("That message is a bit long. Please keep it under 1000 characters.");
    store.setFollowUp(name, text);
    return ctx.reply(`Saved your ${name} follow-up message. ✨`);
  });
  owner.command("resetfollowup", (ctx) => {
    const name = ctx.match.trim();
    if (!isStatus(name) || name === "online") return ctx.reply("Usage: /resetfollowup busy");
    store.resetFollowUp(name);
    return ctx.reply(`Restored the default ${name} follow-up message.`);
  });

  // ---- who gets Arabic (or Arabic then English) ----
  const LANG_NEXT: Record<ChatLang, ChatLang> = { en: "ar_en", ar_en: "ar", ar: "en" };
  const LANG_LABEL: Record<ChatLang, string> = { en: "🇬🇧 English", ar_en: "🌍 Arabic + English", ar: "🇸🇦 Arabic" };
  const langView = (filter = "") => {
    const f = filter.toLowerCase();
    const chats = store.recentChats(30).filter((c) => !f || c.name.toLowerCase().includes(f) || (c.username ?? "").toLowerCase().includes(f)).slice(0, 10);
    if (!chats.length) return { text: filter ? `I don't know anyone called "${filter}" yet. They need to have messaged you at least once.` : "No chats yet. Someone has to message you first, Arwa.", kb: undefined };
    const langs = store.chatLangs();
    const kb = new InlineKeyboard();
    const lines = chats.map((c) => {
      const l = langs.get(c.chat_id) ?? "en";
      kb.text(`${c.name.slice(0, 16)} · ${LANG_LABEL[l]}`, `lang:${c.chat_id}`).row();
      return `${c.name}: ${LANG_LABEL[l]}`;
    });
    return { text: `Which language should my auto-replies use for each person? Tap a name to change it.\n\n${lines.join("\n")}\n\nEveryone else gets English. Change the Arabic text with /setarabic.`, kb };
  };
  owner.command("chatlang", (ctx) => {
    const v = langView(ctx.match.trim());
    return ctx.reply(v.text, { reply_markup: v.kb });
  });
  owner.callbackQuery(/^lang:(-?\d+)$/, async (ctx) => {
    const id = Number((ctx.match as unknown as string[])[1]);
    const next = LANG_NEXT[store.getChatLang(id)];
    store.setChatLang(id, next);
    const v = langView();
    await ctx.editMessageText(v.text, { reply_markup: v.kb });
    await ctx.answerCallbackQuery(LANG_LABEL[next]);
  });
  // /setarabic busy <text>  ·  /setarabic followup busy <text>
  owner.command("setarabic", (ctx) => {
    const parts = ctx.match.trim().split(/\s+/);
    const kind = parts[0] === "followup" ? "followup" : "message";
    if (parts[0] === "followup") parts.shift();
    const [name, ...rest] = parts;
    const text = rest.join(" ").trim();
    if (!name || !isStatus(name) || name === "online" || !text) return ctx.reply("Usage: /setarabic busy <Arabic text>\nFor the follow-up: /setarabic followup busy <Arabic text>\nStatuses: " + STATUSES.filter((s) => s !== "online").join(", "));
    if (text.length > 1000) return ctx.reply("That message is a bit long. Please keep it under 1000 characters.");
    store.setArabic(kind, name, text);
    return ctx.reply(`Saved your Arabic ${kind === "followup" ? "follow-up" : "auto-reply"} for ${name}. ✨`);
  });
  owner.command("resetarabic", (ctx) => {
    const parts = ctx.match.trim().split(/\s+/);
    const kind = parts[0] === "followup" ? "followup" : "message";
    if (parts[0] === "followup") parts.shift();
    const name = parts[0] ?? "";
    if (!isStatus(name) || name === "online") return ctx.reply("Usage: /resetarabic busy  or  /resetarabic followup busy");
    store.resetArabic(kind, name);
    return ctx.reply(`Restored the default Arabic ${kind === "followup" ? "follow-up" : "auto-reply"} for ${name}.`);
  });

  owner.command("mode", (ctx) => {
    const m = ctx.match.trim();
    if (m !== "all" && m !== "selected") return ctx.reply("Use `/mode all` (everyone except excluded) or `/mode selected` (only chats you include via /chats).", { parse_mode: "Markdown" });
    store.setMode(m);
    return ctx.reply(`Mode set to *${m}*.`, { parse_mode: "Markdown" });
  });

  const chatsView = () => {
    const chats = store.recentChats();
    if (!chats.length) return { text: "No chats yet. Someone has to message you first, Arwa.", kb: undefined };
    const kb = new InlineKeyboard();
    const lines = chats.map((c) => {
      const tag = c.rule === "exclude" ? "⛔" : c.rule === "include" ? "✅" : "▫️";
      kb.text(`⛔ ${c.name.slice(0, 12)}`, `rule:exclude:${c.chat_id}`)
        .text("✅", `rule:include:${c.chat_id}`)
        .text("↺", `rule:reset:${c.chat_id}`)
        .row();
      return `${tag} ${c.name}`;
    });
    return { text: `Recent chats (mode: ${store.getMode()}):\n${lines.join("\n")}\n\n⛔ exclude · ✅ include · ↺ reset`, kb };
  };
  owner.command("chats", (ctx) => {
    const v = chatsView();
    return ctx.reply(v.text, { reply_markup: v.kb });
  });
  owner.callbackQuery(/^rule:(exclude|include|reset):(-?\d+)$/, async (ctx) => {
    const [, action, id] = ctx.match as unknown as [string, string, string];
    store.setRule(Number(id), action === "reset" ? null : (action as "exclude" | "include"));
    const v = chatsView();
    await ctx.editMessageText(v.text, { reply_markup: v.kb });
    await ctx.answerCallbackQuery("Saved");
  });

  // Forwarded messages must be handled before the reminder/task/note sentence rules see them.
  const ai = createAiProvider(config.ai);
  registerMessageAssistant(owner, { ai, db });
  registerSearch(owner, { db, notes, journal, ai, now, tz: config.timezone });
  registerTaskCommands(owner, { store: tasks, now, tz: config.timezone });
  registerReminderCommands(owner, { store: reminders, now, tz: config.timezone });
  registerNoteCommands(owner, { store: notes, now, tz: config.timezone });
  registerBriefingCommands(owner, { store: briefing, build: buildNow, now });
  registerFocusCommands(owner, { store: focus, availability: store, now, tz: config.timezone, afterStatusChange: tick });
  registerMonitorCommands(owner, { store: monitors, now });
  registerScheduledCommands(owner, {
    store: scheduled,
    chats: () => store.knownChats(),
    canSend: () => !!ownConnection(),
    now,
    tz: config.timezone,
    jobDeps: (ctx) => scheduledDeps(ctx.api),
  });
  registerAssistantCommands(owner, {
    name: config.assistantName,
    now,
    tz: config.timezone,
    // Runs a slash command for a plain sentence by feeding it back through the bot as if typed.
    runCommand: async (ctx, command) => {
      const msg = ctx.msg;
      if (!msg) return;
      const word = command.split(" ")[0]!;
      await bot.handleUpdate(({
        ...ctx.update,
        message: { ...msg, text: command, entities: [{ type: "bot_command", offset: 0, length: word.length }] },
      }) as Update);
    },
  });
  // Journal mode catches every remaining plain message, so it must be registered last.
  registerJournalCommands(owner, { store: journal, now, tz: config.timezone });

  bot.catch((err) => logger.error("Unhandled bot error", err.message));
  return { bot, tick: () => tick(bot.api) };
}

export type { Status };
