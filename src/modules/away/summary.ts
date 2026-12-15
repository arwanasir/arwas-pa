import { formatDuration } from "../../core/duration.js";
import type { AwayChat, AwaySession, Category } from "./store.js";

export const CATEGORY_LABEL: Record<Category, string> = { personal: "👤 personal", work: "💼 work-related", other: "❓ other" };

export const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A conversation needs attention if it is unhandled and is a group mention, work-related, or busy. */
export function needsAttention(c: AwayChat): boolean {
  return !c.handled && (c.kind === "group" || c.category === "work" || c.count >= 3);
}

/** Link that opens the original conversation (we never copy the messages). */
export function chatLink(c: Pick<AwayChat, "chat_id" | "kind" | "username" | "last_message_id">): string | null {
  if (c.kind === "private") return c.username ? `https://t.me/${c.username}` : `tg://user?id=${c.chat_id}`;
  const id = String(c.chat_id);
  if (id.startsWith("-100") && c.last_message_id) return `https://t.me/c/${id.slice(4)}/${c.last_message_id}`;
  return null;
}

export function formatSummary(session: AwaySession, chats: AwayChat[], now: number): string {
  const end = session.ended_at ?? now;
  const total = chats.reduce((n, c) => n + c.count, 0);
  const away = formatDuration(end - session.started_at);
  if (total === 0) return `Welcome back, Arwa! 👋\nYou were away for ${away} and nobody wrote to you. Enjoy the quiet! ✨`;

  const by = (cat: Category) => chats.filter((c) => c.category === cat).length;
  const attention = chats.filter(needsAttention).length;
  const lines = [
    "Welcome back, Arwa! 👋",
    `You were away for ${away} and received <b>${total}</b> message${total === 1 ? "" : "s"} in ${chats.length} conversation${chats.length === 1 ? "" : "s"}.`,
    "",
    "Here's your summary:",
    `• ${by("personal")} personal`,
    `• ${by("work")} work-related`,
    `• ${by("other")} other`,
  ];
  lines.push("", attention ? `⚠️ ${attention} conversation${attention === 1 ? "" : "s"} may need your attention.` : "Nothing looks urgent. 🌿");
  return lines.join("\n");
}

export function formatChatList(chats: AwayChat[], tz: string): string {
  if (!chats.length) return "No messages were tracked.";
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz });
  return chats
    .sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)) || b.last_at - a.last_at)
    .map((c) => {
      const link = chatLink(c);
      const name = link ? `<a href="${esc(link)}">${esc(c.name)}</a>` : esc(c.name);
      const flag = c.handled ? "✅" : needsAttention(c) ? "⚠️" : "•";
      const where = c.kind === "group" ? " (group mention)" : "";
      return `${flag} ${name}${where} — ${c.count} msg, last ${time.format(c.last_at)}, ${c.category}`;
    })
    .join("\n");
}
