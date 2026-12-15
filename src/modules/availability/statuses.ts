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

/** Sent once if the same person writes again while you are still in the same status. */
export const DEFAULT_FOLLOWUPS: Record<Exclude<Status, "online">, string> = {
  offline: "Arwa is still offline. I've noted that you wrote again, and I'll remind her to reply when she's back.",
  busy: "Arwa is still busy. I've noted that you wrote again, and I'll remind her to reply when she's back.",
  studying: "Arwa is still studying. I've noted that you wrote again, and I'll remind her to reply when she's done.",
  working: "Arwa is still working. I've noted that you wrote again, and I'll remind her to reply when she's done.",
  sleeping: "Arwa is still asleep. I've noted that you wrote again, and I'll remind her to reply when she wakes up.",
  vacation: "Arwa is still on vacation. I've noted that you wrote again, and I'll remind her to reply when she's back.",
};

export function isStatus(s: string): s is Status {
  return (STATUSES as readonly string[]).includes(s);
}
