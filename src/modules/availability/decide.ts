import type { Status } from "./statuses.js";

export interface ReplyContext {
  now: number;
  /** Master switch for auto replies (the kill switch). */
  autoReplyEnabled: boolean;
  status: Status;
  statusText: string | null;
  chatType: string;
  senderIsBot: boolean;
  senderIsOwner: boolean;
  chatRule: "exclude" | "include" | null;
  /** "all" = everyone except excluded; "selected" = only chats marked include. */
  mode: "all" | "selected";
  lastReplyAt: number | null;
  lastOwnerMsgAt: number | null;
  cooldownMs: number;
  /** If the owner wrote in this chat within this window, stay quiet. */
  ownerActiveWindowMs: number;
  /** Private chats: auto-replies already sent in this away period (undefined = old behaviour: cooldown only). */
  replyCount?: number;
  /** Private chats: the different message for the second reply, or null if follow-ups are off. */
  followUpText?: string | null;
  /** Groups only: Arwa explicitly allowed this group. */
  groupAllowed?: boolean;
  /** Groups only: the message mentions Arwa or replies to one of her messages. */
  addressedToOwner?: boolean;
}

export type Decision = { reply: true; text: string } | { reply: false; reason: string };

/** Pure decision function: easy to test, no side effects. */
export function decideAutoReply(c: ReplyContext): Decision {
  const no = (reason: string): Decision => ({ reply: false, reason });
  if (!c.autoReplyEnabled) return no("auto-reply disabled");
  const isGroup = c.chatType === "group" || c.chatType === "supergroup";
  if (c.chatType !== "private" && !isGroup) return no("not a private or group chat");
  if (c.senderIsBot) return no("sender is a bot");
  if (c.senderIsOwner) return no("message from owner");
  if (c.status === "online" || !c.statusText) return no("status is online");
  if (isGroup) {
    if (!c.groupAllowed) return no("group not allowed");
    if (!c.addressedToOwner) return no("not addressed to owner");
  } else {
    if (c.chatRule === "exclude") return no("chat excluded");
    if (c.mode === "selected" && c.chatRule !== "include") return no("chat not selected");
  }
  if (c.lastOwnerMsgAt !== null && c.now - c.lastOwnerMsgAt < c.ownerActiveWindowMs) {
    return no("owner active in this chat");
  }
  if (c.replyCount !== undefined && !isGroup) {
    // 1st message: the status text. 2nd (after a wait): a different follow-up. After that: silence.
    if (c.replyCount === 0) return { reply: true, text: c.statusText };
    if (c.replyCount === 1 && c.followUpText) {
      if (c.lastReplyAt !== null && c.now - c.lastReplyAt < c.cooldownMs) return no("cooldown");
      return { reply: true, text: c.followUpText };
    }
    return no(c.followUpText ? "already sent the follow-up" : "already replied (follow-ups off)");
  }
  if (c.lastReplyAt !== null && c.now - c.lastReplyAt < c.cooldownMs) return no("cooldown");
  return { reply: true, text: c.statusText };
}
