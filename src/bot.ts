import { Bot, InlineKeyboard } from "grammy";
import type { Config } from "./core/config.js";
import type { Db } from "./core/db.js";
import { logger } from "./core/logger.js";
import { formatDuration, parseDuration } from "./core/duration.js";
import { AvailabilityStore } from "./modules/availability/store.js";
import { handleGroupMessage } from "./modules/availability/group.js";
import { handleBusinessMessage } from "./modules/availability/business.js";
import { STATUSES, STATUS_EMOJI, isStatus, type Status } from "./modules/availability/statuses.js";

export function createBot(config: Config, db: Db): Bot {
  const bot = new Bot(config.botToken);
  const store = new AvailabilityStore(db);
  const now = () => Date.now();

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
      await handleBusinessMessage(
        {
          businessConnectionId: m.business_connection_id!,
          chat: m.chat,
          from: m.from,
        },
        {
          store,
          ownerId: config.ownerId,
          now,
          sendReply: async (connId, chatId, text) => {
            await ctx.api.sendMessage(chatId, text, { business_connection_id: connId });
          },
        },
      );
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
      `Auto-replies: *${auto}* · Mode: *${store.getMode()}* · Reply at most once per *${formatDuration(store.getCooldownMs())}* per chat` +
      (msg ? `\n\nCurrent auto-reply:\n_${msg.replace(/[_*`\[]/g, "\\$&")}_` : "")
    );
  };

  owner.command("start", (ctx) =>
    ctx.reply(
      "Hi Arwa! 👋 I'm your personal assistant.\n\n" +
        "*Availability*\n/online /offline /busy /studying /working /sleeping /vacation — add a duration like `/studying 2h`\n" +
        "/status — see where things stand\n/autoreply on|off — instant kill switch\n" +
        "/setmsg <status> <text> — customise a reply\n/resetmsg <status>\n" +
        "/cooldown <minutes> — how often one chat may get an auto-reply\n" +
        "/mode all|selected — who gets replies\n/chats — choose which private chats get replies\n/groups — choose which groups get replies (or send /allowhere inside a group)\n/groupcooldown <minutes>\n\n" +
        "More features are coming soon.",
      { parse_mode: "Markdown" },
    ),
  );

  for (const s of STATUSES) {
    owner.command(s, async (ctx) => {
      const arg = ctx.match.trim();
      let duration: number | null = null;
      if (arg) {
        duration = parseDuration(arg);
        if (duration === null) return ctx.reply("I couldn't read that duration, Arwa. Try `2h`, `30m` or `1d`.", { parse_mode: "Markdown" });
      }
      store.setStatus(s, now(), duration);
      return ctx.reply(`${STATUS_EMOJI[s]} Done! You're now *${s}*${duration ? ` for ${formatDuration(duration)}` : ""}.`, {
        parse_mode: "Markdown",
      });
    });
  }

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
      return ctx.reply("Usage: `/setmsg busy I'll reply tonight!`\nStatuses: offline, busy, studying, working, sleeping, vacation", {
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
    return ctx.reply(`Okay! Each chat gets at most one auto-reply every ${formatDuration(n * 60_000)}.`);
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

  bot.catch((err) => logger.error("Unhandled bot error", err.message));
  return bot;
}

export type { Status };
