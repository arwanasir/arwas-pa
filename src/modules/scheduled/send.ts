import { InlineKeyboard } from "grammy";
import { formatWhen } from "../../core/time.js";
import { esc } from "../away/summary.js";
import type { Scheduled, ScheduledStore } from "./store.js";

export const LATE_AUTO_MS = 30 * 60_000; // an "automatic" message more than this late is asked about instead of sent
export const ASK_EXPIRES_MS = 24 * 3_600_000;
export const MAX_ATTEMPTS = 3;

export type Sender = (chatId: number, text: string) => Promise<void>;

export interface ScheduledJobDeps {
  store: ScheduledStore;
  sendMessage: Sender;
  now: () => number;
  tz: string;
  /** a message to Arwa */
  notify: (html: string, keyboard?: InlineKeyboard) => Promise<void>;
}

export const askKeyboard = (id: number) => new InlineKeyboard().text("📤 Send now", `sch:send:${id}`).text("⏭ Skip", `sch:skip:${id}`);

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Call to '\w+' failed! \(\d+: /, "").replace(/\)$/, "").slice(0, 200);

/** Sends one approved message and reports the outcome to Arwa. Never throws. Returns true if it was sent. */
export async function deliver(d: ScheduledJobDeps, m: Scheduled, from: "approved" | "asking"): Promise<boolean> {
  if (!d.store.move(m.id, from, "sending")) return false; // someone else (a double tap) already took it
  const text = m.text;
  try {
    await d.sendMessage(m.chat_id, text);
  } catch (e) {
    const tries = d.store.addAttempt(m.id);
    if (from === "approved" && tries < MAX_ATTEMPTS) {
      d.store.move(m.id, "sending", "approved"); // try again on the next heartbeat
      return false;
    }
    d.store.finish(m.id, "failed", d.now());
    await d.notify(
      `⚠️ I couldn't send your scheduled message to <b>${esc(m.chat_name)}</b>.\nReason: ${esc(reason(e))}\n\n` +
        `Telegram lets me send only in chats where the person wrote in the last 24 hours. Here is your text so you can send it yourself:\n\n${esc(text)}`,
    ).catch(() => undefined);
    return false;
  }
  d.store.finish(m.id, "sent", d.now());
  await d.notify(`✅ Sent your scheduled message to <b>${esc(m.chat_name)}</b>.`).catch(() => undefined);
  return true;
}

/** Heartbeat job. Returns the number of messages sent. Only approved messages are ever sent. */
export async function runScheduledSends(d: ScheduledJobDeps): Promise<number> {
  const now = d.now();
  d.store.purgeDrafts(now);
  let sent = 0;

  for (const m of d.store.dueApproved(now)) {
    const late = now - m.send_at > LATE_AUTO_MS;
    if (m.mode === "auto" && !late) {
      if (await deliver(d, m, "approved")) sent++;
      continue;
    }
    // "ask me first", or an automatic one we missed by too long (e.g. the bot was off): ask before sending
    const why = m.mode === "auto" ? "I was offline at the planned time, so I'm checking before sending it late." : "As you asked, I'm checking with you first.";
    await d.notify(
      `📅 <b>Scheduled message</b> for <b>${esc(m.chat_name)}</b> (planned ${formatWhen(m.send_at, now, d.tz)})\n${why}\n\n${esc(m.text)}`,
      askKeyboard(m.id),
    );
    d.store.move(m.id, "approved", "asking", { promptedAt: now });
  }

  for (const m of d.store.oldAsking(now - ASK_EXPIRES_MS)) {
    d.store.finish(m.id, "expired", now);
    await d.notify(`⌛ I didn't send your scheduled message to <b>${esc(m.chat_name)}</b> because it wasn't confirmed within a day. I deleted its text.`).catch(() => undefined);
  }
  return sent;
}
