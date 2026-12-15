import "node:process";
import { loadConfig } from "./core/config.js";
import { openDb } from "./core/db.js";
import { logger, setLogLevel } from "./core/logger.js";
import { createBot } from "./bot.js";

async function main(): Promise<void> {
  const config = loadConfig();
  setLogLevel(config.logLevel);
  const db = openDb(config.dbPath);
  const bot = createBot(config, db);

  const stop = () => {
    logger.info("Shutting down");
    void bot.stop();
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);

  await bot.api.setMyCommands([
    { command: "status", description: "Show availability" },
    { command: "online", description: "Go online" },
    { command: "offline", description: "Go offline" },
    { command: "busy", description: "Set busy" },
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
