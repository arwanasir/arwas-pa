import type { AiConfig } from "../modules/assistant/ai.js";

export interface Config {
  botToken: string;
  ownerId: number;
  dbPath: string;
  /** IANA time zone used to show times and (later) schedule reminders, e.g. Africa/Addis_Ababa */
  timezone: string;
  /** Name the assistant uses for itself. */
  assistantName: string;
  /** Optional AI helper for the message assistant. Default: none. */
  ai: AiConfig;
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
    timezone: env.TIMEZONE?.trim() || Intl.DateTimeFormat().resolvedOptions().timeZone,
    dbPath: env.DB_PATH?.trim() || "./data/assistant.db",
    assistantName: env.ASSISTANT_NAME?.trim() || "Nova",
    ai: {
      provider: env.AI_PROVIDER?.trim().toLowerCase() || "none",
      model: env.AI_MODEL?.trim() || "",
      baseUrl: env.AI_BASE_URL?.trim() || "",
      apiKey: env.AI_API_KEY?.trim() || "",
      cloudOk: /^(yes|true|1)$/i.test(env.AI_CLOUD_OK?.trim() ?? ""),
    },
    logLevel: ["debug", "info", "warn", "error"].includes(level) ? level : "info",
  };
}
