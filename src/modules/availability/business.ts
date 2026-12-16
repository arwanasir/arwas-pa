import type { AvailabilityStore } from "./store.js";
import { decideAutoReply } from "./decide.js";

/** The small slice of a Telegram business message that we need. */
export interface IncomingBusinessMessage {
  businessConnectionId: string;
  chat: { id: number; type: string; first_name?: string; last_name?: string; username?: string; title?: string };
  from?: { id: number; is_bot: boolean };
  messageId?: number;
}

export interface BusinessDeps {
  store: AvailabilityStore;
  ownerId: number;
  now: () => number;
  sendReply: (connectionId: string, chatId: number, text: string) => Promise<void>;
  /** Called for every message from someone else while Arwa is away (counts only, no text). */
  track?: (chatId: number, kind: "private", messageId: number | null) => void;
}

export type Outcome = { replied: boolean; reason?: string };

export async function handleBusinessMessage(msg: IncomingBusinessMessage, d: BusinessDeps): Promise<Outcome> {
  const now = d.now();
  const { store } = d;
  const chatId = msg.chat.id;

  // Only act through a connection that belongs to the owner.
  const conn = store.getConnections().find((c) => c.id === msg.businessConnectionId);
  if (!conn || conn.user_id !== d.ownerId || !conn.is_enabled) {
    return { replied: false, reason: "unknown or foreign connection" };
  }

  const senderIsOwner = msg.from?.id === d.ownerId;
  if (senderIsOwner) {
    // You wrote in this chat yourself: remember it so we don't talk over you.
    store.markOwnerMessage(chatId, now);
    return { replied: false, reason: "message from owner" };
  }

  if (msg.chat.type === "private") {
    const name = [msg.chat.first_name, msg.chat.last_name].filter(Boolean).join(" ") || msg.chat.username || String(chatId);
    store.touchChat(chatId, name, msg.chat.username ?? null, now);
  }

  const state = store.getState(now);
  if (msg.chat.type === "private" && !(msg.from?.is_bot ?? false) && state.status !== "online") {
    d.track?.(chatId, "private", msg.messageId ?? null);
  }
  const stage = store.replyStage(chatId, state.since);
  const decision = decideAutoReply({
    now,
    autoReplyEnabled: store.isAutoReplyEnabled(),
    status: state.status,
    statusText: store.getMessage(state.status),
    chatType: msg.chat.type,
    senderIsBot: msg.from?.is_bot ?? false,
    senderIsOwner,
    chatRule: store.getRule(chatId),
    mode: store.getMode(),
    lastReplyAt: stage.lastAt,
    replyCount: stage.count,
    followUpText: store.getFollowUp(state.status),
    lastOwnerMsgAt: store.lastOwnerMsgAt(chatId),
    cooldownMs: store.getCooldownMs(),
    ownerActiveWindowMs: store.ownerActiveWindowMs,
  });
  if (!decision.reply) return { replied: false, reason: decision.reason };
  if (!conn.can_reply) return { replied: false, reason: "no permission to reply" };

  const text = store.localize(chatId, state.status, stage.count === 0 ? "message" : "followup", decision.text);
  await d.sendReply(msg.businessConnectionId, chatId, text);
  store.markReplied(chatId, now, state.since);
  return { replied: true };
}
