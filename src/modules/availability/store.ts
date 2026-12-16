import type { Db } from "../../core/db.js";
import { ARABIC_FOLLOWUPS, ARABIC_MESSAGES, DEFAULT_FOLLOWUPS, DEFAULT_MESSAGES, isStatus, type ChatLang, type Status } from "./statuses.js";

export interface StatusState {
  status: Status;
  since: number;
  /** When set, status reverts to online at this time. */
  until: number | null;
}

const DEFAULT_COOLDOWN_MIN = 10; // private chats: wait this long before the follow-up message (groups: between replies)
const OWNER_ACTIVE_WINDOW_MS = 30 * 60_000;

export class AvailabilityStore {
  constructor(private db: Db) {}

  private getSetting(key: string): string | null {
    const r = this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
    return r?.value ?? null;
  }
  private setSetting(key: string, value: string): void {
    this.db
      .prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, value);
  }

  // ---- status ----
  getState(now: number): StatusState {
    const raw = this.getSetting("status_state");
    let state: StatusState = { status: "online", since: now, until: null };
    if (raw) {
      const p = JSON.parse(raw) as StatusState;
      if (isStatus(p.status)) state = p;
    }
    if (state.until !== null && now >= state.until) {
      state = { status: "online", since: state.until, until: null };
      this.setSetting("status_state", JSON.stringify(state));
    }
    return state;
  }
  setStatus(status: Status, now: number, durationMs: number | null): StatusState {
    const state: StatusState = { status, since: now, until: durationMs ? now + durationMs : null };
    this.setSetting("status_state", JSON.stringify(state));
    return state;
  }

  // ---- messages ----
  getMessage(status: Status): string | null {
    if (status === "online") return null;
    const r = this.db.prepare("SELECT text FROM status_messages WHERE status = ?").get(status) as
      | { text: string }
      | undefined;
    return r?.text ?? DEFAULT_MESSAGES[status];
  }
  setMessage(status: Exclude<Status, "online">, text: string): void {
    this.db
      .prepare("INSERT INTO status_messages (status, text) VALUES (?, ?) ON CONFLICT(status) DO UPDATE SET text = excluded.text")
      .run(status, text);
  }
  resetMessage(status: Exclude<Status, "online">): void {
    this.db.prepare("DELETE FROM status_messages WHERE status = ?").run(status);
  }

  // ---- switches / options ----
  isAutoReplyEnabled(): boolean {
    return this.getSetting("auto_reply_enabled") !== "0";
  }
  setAutoReplyEnabled(on: boolean): void {
    this.setSetting("auto_reply_enabled", on ? "1" : "0");
  }
  getMode(): "all" | "selected" {
    return this.getSetting("mode") === "selected" ? "selected" : "all";
  }
  setMode(m: "all" | "selected"): void {
    this.setSetting("mode", m);
  }
  getCooldownMs(): number {
    const v = Number(this.getSetting("cooldown_min") ?? DEFAULT_COOLDOWN_MIN);
    return (Number.isFinite(v) ? v : DEFAULT_COOLDOWN_MIN) * 60_000;
  }
  setCooldownMinutes(min: number): void {
    this.setSetting("cooldown_min", String(min));
  }
  get ownerActiveWindowMs(): number {
    return OWNER_ACTIVE_WINDOW_MS;
  }

  // ---- chats ----
  getRule(chatId: number): "exclude" | "include" | null {
    const r = this.db.prepare("SELECT rule FROM chat_rules WHERE chat_id = ?").get(chatId) as
      | { rule: "exclude" | "include" }
      | undefined;
    return r?.rule ?? null;
  }
  setRule(chatId: number, rule: "exclude" | "include" | null): void {
    if (rule === null) this.db.prepare("DELETE FROM chat_rules WHERE chat_id = ?").run(chatId);
    else
      this.db
        .prepare("INSERT INTO chat_rules (chat_id, rule) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET rule = excluded.rule")
        .run(chatId, rule);
  }
  touchChat(chatId: number, name: string, username: string | null, now: number): void {
    this.db
      .prepare(
        `INSERT INTO known_chats (chat_id, name, username, last_seen) VALUES (?, ?, ?, ?)
         ON CONFLICT(chat_id) DO UPDATE SET name = excluded.name, username = excluded.username, last_seen = excluded.last_seen`,
      )
      .run(chatId, name, username, now);
  }
  recentChats(limit = 10): { chat_id: number; name: string; username: string | null; rule: string | null }[] {
    return this.db
      .prepare(
        `SELECT k.chat_id, k.name, k.username, r.rule FROM known_chats k
         LEFT JOIN chat_rules r ON r.chat_id = k.chat_id ORDER BY k.last_seen DESC LIMIT ?`,
      )
      .all(limit) as never;
  }
  /** Every private chat that has written to you, newest first, with the time of the last incoming message. */
  knownChats(limit = 200): { chat_id: number; name: string; username: string | null; last_seen: number }[] {
    return this.db.prepare("SELECT chat_id, name, username, last_seen FROM known_chats ORDER BY last_seen DESC LIMIT ?").all(limit) as never;
  }
  lastReplyAt(chatId: number): number | null {
    const r = this.db.prepare("SELECT last_reply_at AS t FROM auto_reply_log WHERE chat_id = ?").get(chatId) as
      | { t: number }
      | undefined;
    return r?.t ?? null;
  }
  /** How many auto-replies this chat got in the current away period (a new status starts a new period). */
  replyStage(chatId: number, episode: number): { count: number; lastAt: number | null } {
    const r = this.db.prepare("SELECT last_reply_at AS t, reply_count AS n, episode AS e FROM auto_reply_log WHERE chat_id = ?").get(chatId) as
      | { t: number; n: number; e: number }
      | undefined;
    return r && r.e === episode ? { count: r.n, lastAt: r.t } : { count: 0, lastAt: r?.t ?? null };
  }
  markReplied(chatId: number, now: number, episode = 0): void {
    this.db
      .prepare(
        `INSERT INTO auto_reply_log (chat_id, last_reply_at, reply_count, episode) VALUES (?, ?, 1, ?)
         ON CONFLICT(chat_id) DO UPDATE SET last_reply_at = excluded.last_reply_at,
           reply_count = CASE WHEN auto_reply_log.episode = excluded.episode THEN auto_reply_log.reply_count + 1 ELSE 1 END,
           episode = excluded.episode`,
      )
      .run(chatId, now, episode);
  }

  // ---- reply language per person ----
  getChatLang(chatId: number): ChatLang {
    const r = this.db.prepare("SELECT lang FROM chat_lang WHERE chat_id = ?").get(chatId) as { lang: ChatLang } | undefined;
    return r?.lang ?? "en";
  }
  setChatLang(chatId: number, lang: ChatLang): void {
    if (lang === "en") this.db.prepare("DELETE FROM chat_lang WHERE chat_id = ?").run(chatId);
    else this.db.prepare("INSERT INTO chat_lang (chat_id, lang) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET lang = excluded.lang").run(chatId, lang);
  }
  chatLangs(): Map<number, ChatLang> {
    const rows = this.db.prepare("SELECT chat_id, lang FROM chat_lang").all() as { chat_id: number; lang: ChatLang }[];
    return new Map(rows.map((r) => [r.chat_id, r.lang]));
  }
  getArabic(kind: "message" | "followup", status: Exclude<Status, "online">): string {
    const r = this.db.prepare("SELECT text FROM status_texts_ar WHERE kind = ? AND status = ?").get(kind, status) as { text: string } | undefined;
    return r?.text ?? (kind === "message" ? ARABIC_MESSAGES[status] : ARABIC_FOLLOWUPS[status]);
  }
  setArabic(kind: "message" | "followup", status: Exclude<Status, "online">, text: string): void {
    this.db.prepare("INSERT INTO status_texts_ar (kind, status, text) VALUES (?, ?, ?) ON CONFLICT(kind, status) DO UPDATE SET text = excluded.text").run(kind, status, text);
  }
  resetArabic(kind: "message" | "followup", status: Exclude<Status, "online">): void {
    this.db.prepare("DELETE FROM status_texts_ar WHERE kind = ? AND status = ?").run(kind, status);
  }
  /** Turns the English text we were going to send into this person's language (Arabic, or Arabic then English). */
  localize(chatId: number, status: Status, kind: "message" | "followup", english: string): string {
    if (status === "online") return english;
    const lang = this.getChatLang(chatId);
    if (lang === "en") return english;
    const ar = this.getArabic(kind, status);
    return lang === "ar" ? ar : `${ar}\n\n${english}`;
  }

  // ---- follow-up messages ----
  isFollowUpEnabled(): boolean {
    return this.getSetting("followup_enabled") !== "0";
  }
  setFollowUpEnabled(on: boolean): void {
    this.setSetting("followup_enabled", on ? "1" : "0");
  }
  getFollowUp(status: Status): string | null {
    if (status === "online" || !this.isFollowUpEnabled()) return null;
    return this.customFollowUp(status) ?? DEFAULT_FOLLOWUPS[status];
  }
  customFollowUp(status: Exclude<Status, "online">): string | null {
    return (this.db.prepare("SELECT text FROM status_followups WHERE status = ?").get(status) as { text: string } | undefined)?.text ?? null;
  }
  setFollowUp(status: Exclude<Status, "online">, text: string): void {
    this.db.prepare("INSERT INTO status_followups (status, text) VALUES (?, ?) ON CONFLICT(status) DO UPDATE SET text = excluded.text").run(status, text);
  }
  resetFollowUp(status: Exclude<Status, "online">): void {
    this.db.prepare("DELETE FROM status_followups WHERE status = ?").run(status);
  }
  lastOwnerMsgAt(chatId: number): number | null {
    const r = this.db.prepare("SELECT last_owner_msg_at AS t FROM owner_activity WHERE chat_id = ?").get(chatId) as
      | { t: number }
      | undefined;
    return r?.t ?? null;
  }
  markOwnerMessage(chatId: number, now: number): void {
    this.db
      .prepare("INSERT INTO owner_activity (chat_id, last_owner_msg_at) VALUES (?, ?) ON CONFLICT(chat_id) DO UPDATE SET last_owner_msg_at = excluded.last_owner_msg_at")
      .run(chatId, now);
  }

  // ---- groups ----
  touchGroup(chatId: number, title: string, now: number): void {
    this.db
      .prepare(
        `INSERT INTO group_chats (chat_id, title, allowed, last_seen) VALUES (?, ?, 0, ?)
         ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title, last_seen = excluded.last_seen`,
      )
      .run(chatId, title, now);
  }
  setGroupAllowed(chatId: number, allowed: boolean): void {
    this.db.prepare("UPDATE group_chats SET allowed = ? WHERE chat_id = ?").run(allowed ? 1 : 0, chatId);
  }
  isGroupAllowed(chatId: number): boolean {
    const r = this.db.prepare("SELECT allowed FROM group_chats WHERE chat_id = ?").get(chatId) as
      | { allowed: number }
      | undefined;
    return r?.allowed === 1;
  }
  listGroups(limit = 10): { chat_id: number; title: string; allowed: number }[] {
    return this.db
      .prepare("SELECT chat_id, title, allowed FROM group_chats ORDER BY last_seen DESC LIMIT ?")
      .all(limit) as never;
  }
  getGroupCooldownMs(): number {
    const v = Number(this.getSetting("group_cooldown_min") ?? 30);
    return (Number.isFinite(v) ? v : 30) * 60_000;
  }
  setGroupCooldownMinutes(min: number): void {
    this.setSetting("group_cooldown_min", String(min));
  }
  getOwnerUsername(): string | null {
    return this.getSetting("owner_username");
  }
  setOwnerUsername(u: string | null): void {
    if (u) this.setSetting("owner_username", u.toLowerCase());
  }

  // ---- business connection ----
  saveConnection(id: string, userId: number, canReply: boolean, enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO business_connections (id, user_id, can_reply, is_enabled) VALUES (?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET user_id = excluded.user_id, can_reply = excluded.can_reply, is_enabled = excluded.is_enabled`,
      )
      .run(id, userId, canReply ? 1 : 0, enabled ? 1 : 0);
  }
  getConnections(): { id: string; user_id: number; can_reply: number; is_enabled: number }[] {
    return this.db.prepare("SELECT * FROM business_connections").all() as never;
  }
}
