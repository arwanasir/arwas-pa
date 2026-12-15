export interface Config {
  botToken: string;
  ownerId: number;
  dbPath: string;
  logLevel: "debug" | "info" | "warn" | "error";
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const botToken = env.BOT_TOKEN?.trim();
  const ownerRaw = env.OWNER_ID?.trim();
  if (!botToken) throw new Error("BOT_TOKEN is missing. See .env.example");
  if (!ownerRaw || !/^\d+$/.test(ownerRaw)) {
    throw new Error("OWNER_ID must be your numeric Telegram user id. See .env.example");
  }
  const level = (env.LOG_LEVEL ?? "info") as Config["logLevel"];
  return {
    botToken,
    ownerId: Number(ownerRaw),
    dbPath: env.DB_PATH?.trim() || "./data/assistant.db",
    logLevel: ["debug", "info", "warn", "error"].includes(level) ? level : "info",
  };
}
