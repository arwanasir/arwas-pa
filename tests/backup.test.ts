import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, describe, expect, it } from "vitest";
import { openDb } from "../src/core/db.js";
import { backupDb } from "../src/tools/backup.js";

const tmp = mkdtempSync(join(tmpdir(), "pa-backup-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("backupDb", () => {
  it("copies the data and keeps only the newest backups", () => {
    const dbPath = join(tmp, "assistant.db");
    const db = openDb(dbPath);
    db.prepare("INSERT INTO notes (text, category, created_at, updated_at, pinned) VALUES ('hello', 'general', 1, 1, 0)").run();
    const dir = join(tmp, "backups");
    for (let i = 0; i < 4; i++) backupDb(dbPath, dir, 3, new Date(2026, 0, 1, 10, 0, i));
    expect(readdirSync(dir).sort()).toEqual(["assistant-20260101-100001.db", "assistant-20260101-100002.db", "assistant-20260101-100003.db"]);
    const copy = new DatabaseSync(join(dir, "assistant-20260101-100003.db"));
    expect((copy.prepare("SELECT text FROM notes").get() as { text: string }).text).toBe("hello");
    copy.close();
    db.close();
  });
  it("says clearly when there is no database", () => {
    expect(() => backupDb(join(tmp, "nope.db"), join(tmp, "b2"))).toThrow(/No database found/);
    expect(existsSync(join(tmp, "b2"))).toBe(false);
  });
});
