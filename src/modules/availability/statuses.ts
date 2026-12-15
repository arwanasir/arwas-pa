export const STATUSES = ["online", "offline", "busy", "studying", "working", "sleeping", "vacation"] as const;
export type Status = (typeof STATUSES)[number];

export const STATUS_EMOJI: Record<Status, string> = {
  online: "🟢",
  offline: "⚫",
  busy: "🔴",
  studying: "📚",
  working: "💼",
  sleeping: "😴",
  vacation: "🏖️",
};

/** Online sends no auto-reply, so it has no message. */
export const DEFAULT_MESSAGES: Record<Exclude<Status, "online">, string> = {
  offline:
    "Hello! Arwa is currently offline at the moment. Please leave your message, and she'll get back to you when she's available. Thank you for your patience!",
  busy: "Hello! Arwa is busy right now. Please leave your message and she'll reply as soon as she can. Thank you!",
  studying:
    "Hello! Arwa is studying at the moment. Please leave your message and she'll get back to you after her study session. Thank you!",
  working:
    "Hello! Arwa is working right now. Please leave your message and she'll reply once she's done. Thank you for your patience!",
  sleeping: "Hello! Arwa is sleeping right now. Please leave your message and she'll reply when she wakes up. Thank you!",
  vacation:
    "Hello! Arwa is on vacation and may take a while to reply. Please leave your message and she'll get back to you when she returns. Thank you!",
};

export function isStatus(s: string): s is Status {
  return (STATUSES as readonly string[]).includes(s);
}
