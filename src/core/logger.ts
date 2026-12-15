const order = { debug: 0, info: 1, warn: 2, error: 3 } as const;
type Level = keyof typeof order;
let threshold: Level = "info";

export function setLogLevel(level: Level): void {
  threshold = level;
}

function log(level: Level, msg: string, extra?: unknown): void {
  if (order[level] < order[threshold]) return;
  const line = `${new Date().toISOString()} ${level.toUpperCase()} ${msg}`;
  // Never pass message contents here: we avoid logging private text on purpose.
  if (extra === undefined) console.log(line);
  else console.log(line, extra);
}

export const logger = {
  debug: (m: string, e?: unknown) => log("debug", m, e),
  info: (m: string, e?: unknown) => log("info", m, e),
  warn: (m: string, e?: unknown) => log("warn", m, e),
  error: (m: string, e?: unknown) => log("error", m, e),
};
