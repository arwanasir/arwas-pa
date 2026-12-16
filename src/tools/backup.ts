import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

/** A consistent copy of the database, safe to take while the bot is running (SQLite VACUUM INTO). */
export function backupDb(dbPath: string, dir: string, keep = 14, now = new Date()): string {
  if (!existsSync(dbPath)) throw new Error(`No database found at ${dbPath}`);
  mkdirSync(dir, { recursive: true });
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  const out = join(dir, `assistant-${stamp}.db`);
  if (existsSync(out)) rmSync(out);
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    db.prepare("VACUUM INTO ?").run(out);
  } finally {
    db.close();
  }
  // Keep only the newest backups (names sort by time).
  const all = readdirSync(dir).filter((f) => /^assistant-\d{8}-\d{6}\.db$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) rmSync(join(dir, old));
  return out;
}

// Run directly: npm run backup
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (existsSync(".env")) process.loadEnvFile(".env");
  const dbPath = process.env.DB_PATH || "./data/assistant.db";
  const dir = process.env.BACKUP_DIR || join(dirname(dbPath), "..", "backups");
  const keep = Number(process.env.BACKUP_KEEP) || 14;
  try {
    console.log(`Backup saved: ${backupDb(dbPath, dir, keep)}`);
  } catch (e) {
    console.error("Backup failed:", e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
