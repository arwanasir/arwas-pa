import "node:process";
import { existsSync } from "node:fs";
import { loadConfig } from "./core/config.js";
import { openDb } from "./core/db.js";
import { logger, setLogLevel } from "./core/logger.js";
import { createBot } from "./bot.js";

async function main(): Promise<void> {
  // Read secrets from the private .env file (real environment variables win over it).
  if (existsSync(".env")) process.loadEnvFile(".env");
  const config = loadConfig();
  setLogLevel(config.logLevel);
  const db = openDb(config.dbPath);
  const { bot, tick } = createBot(config, db);

  // Every 30s: notice when a timed status ran out and send the welcome-back summary.
  const timer = setInterval(() => {
    tick().catch((e) => logger.error("Background tick failed", e instanceof Error ? e.message : e));
  }, 30_000);

  const stop = () => {
    logger.info("Shutting down");
    clearInterval(timer);
    void bot.stop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  await bot.api.setMyCommands([
    { command: "help", description: "Menu and help" },
    { command: "find", description: "Search notes, journal, tasks, reminders" },
    { command: "ask", description: "Ask about what you saved (needs AI)" },
    { command: "explain", description: "Explain a message" },
    { command: "translate", description: "Translate a message" },
    { command: "reply", description: "Suggest a reply" },
    { command: "rewrite", description: "Change a message's tone" },
    { command: "schedule", description: "Schedule a message (needs your OK)" },
    { command: "monitors", description: "Websites I watch" },
    { command: "focus", description: "Start a focus session" },
    { command: "status", description: "Show availability" },
    { command: "online", description: "Go online" },
    { command: "offline", description: "Go offline" },
    { command: "busy", description: "Set busy" },
    { command: "chatlang", description: "Reply in Arabic to chosen people" },
    { command: "class", description: "In class or an online session" },
    { command: "quiet", description: "Not in the mood to talk" },
    { command: "detox", description: "Off the internet for a while" },
    { command: "tasks", description: "Your open tasks" },
    { command: "briefing", description: "Daily briefing" },
    { command: "notes", description: "Find your notes" },
    { command: "journal", description: "Write a journal entry" },
    { command: "entries", description: "Read your journal" },
    { command: "overdue", description: "Overdue tasks" },
    { command: "remind", description: "Create a reminder" },
    { command: "reminders", description: "Your reminders" },
    { command: "missed", description: "Who wrote while I was away" },
    { command: "autoreply", description: "Turn auto-replies on/off" },
    { command: "chats", description: "Choose chats for auto-replies" },
  ]);
  await bot.start({
    // business_* updates are NOT delivered unless explicitly requested.
    allowed_updates: ["message", "callback_query", "business_connection", "business_message", "edited_business_message", "deleted_business_messages"],
    onStart: (me) => logger.info(`Assistant running as @${me.username}`),
  });
}

main().catch((e) => {
  logger.error("Fatal error", e instanceof Error ? e.message : e);
  process.exit(1);
});
