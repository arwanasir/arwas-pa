import * as chrono from "chrono-node";
import { tzOffsetMinutes, zonedToUtc } from "../../core/time.js";

export const MAX_TEXT = 2000;
const DEFAULT_HOUR = 9;
const MIN_LEAD_MS = 60_000;
const MAX_LEAD_MS = 365 * 86_400_000;

export interface KnownChat {
  chat_id: number;
  name: string;
  username: string | null;
  last_seen: number;
}

export type ParsedSchedule =
  | { ok: true; chat: KnownChat; text: string; sendAt: number }
  | { ok: false; error: string };

/** Splits "tomorrow at 9:30 to Sara: hello there" into head and message. A colon inside a time (9:30) is not a separator. */
export function splitHeadAndText(input: string): { head: string; text: string } | null {
  const m = input.match(/:\s+|\s+(?:saying|say|that says|with the message)\s+/i);
  if (!m || m.index === undefined) return null;
  const head = input.slice(0, m.index).trim();
  const text = input.slice(m.index + m[0].length).trim();
  return head && text ? { head, text } : null;
}

export function findChats(name: string, chats: KnownChat[]): KnownChat[] {
  const q = name.trim().toLowerCase().replace(/^@/, "");
  if (!q) return [];
  const exact = chats.filter((c) => c.name.toLowerCase() === q || c.username?.toLowerCase() === q);
  if (exact.length) return exact;
  return chats.filter((c) => c.name.toLowerCase().includes(q) || c.username?.toLowerCase().startsWith(q));
}

export const USAGE =
  "Tell me who, when and what, Arwa. For example:\n" +
  "• <code>/schedule tomorrow at 9am to Sara: Good luck with your exam!</code>\n" +
  "• <code>/schedule to Sara on friday at 6pm: See you at the party</code>\n" +
  "Nothing is sent until you approve it. See what's waiting with /scheduled.";

export function parseSchedule(input: string, now: number, tz: string, chats: KnownChat[]): ParsedSchedule {
  const parts = splitHeadAndText(input.replace(/^\s*(?:please\s+)?(?:schedule\s+)?(?:a\s+)?(?:message|text)?\s*/i, ""));
  if (!parts) return { ok: false, error: USAGE };
  if (parts.text.length > MAX_TEXT) return { ok: false, error: `That message is too long (max ${MAX_TEXT} characters).` };

  // "to <name>" ends where the time words start, or at the end of the head
  const nameRe = /\bto\s+(.+?)(?=\s+(?:at|on|in|tomorrow|today|tonight|next|this|after)\b|$)/i;
  const nm = parts.head.match(nameRe);
  if (!nm) return { ok: false, error: `Who should I send it to? Add "to <name>".\n\n${USAGE}` };
  const wanted = nm[1]!.trim();
  const whenText = (parts.head.slice(0, nm.index) + " " + parts.head.slice(nm.index! + nm[0].length)).trim();

  const ref = { instant: new Date(now), timezone: tzOffsetMinutes(now, tz) };
  const hit = chrono.parse(whenText, ref, { forwardDate: true })[0];
  if (!hit) return { ok: false, error: `When should I send it? Try "tomorrow at 9am".\n\n${USAGE}` };
  const s = hit.start;
  const hourKnown = s.isCertain("hour");
  const sendAt = zonedToUtc(s.get("year")!, s.get("month")!, s.get("day")!, hourKnown ? s.get("hour")! : DEFAULT_HOUR, hourKnown ? (s.get("minute") ?? 0) : 0, tz);
  if (sendAt < now + MIN_LEAD_MS) return { ok: false, error: "That time has already passed (or is too close). Give me a time at least a minute from now." };
  if (sendAt > now + MAX_LEAD_MS) return { ok: false, error: "That's more than a year away. Please pick a closer date." };

  const found = findChats(wanted, chats);
  if (!found.length) {
    const recent = chats.slice(0, 8).map((c) => c.name).join(", ");
    return { ok: false, error: `I don't know a chat called "${wanted}". I only know people who have written to you.${recent ? ` Recent chats: ${recent}.` : ""}` };
  }
  if (found.length > 1) return { ok: false, error: `More than one chat matches "${wanted}": ${found.slice(0, 5).map((c) => c.name).join(", ")}. Please use the full name.` };
  return { ok: true, chat: found[0]!, text: parts.text, sendAt };
}
