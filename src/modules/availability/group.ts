import type { AvailabilityStore } from "./store.js";
import { decideAutoReply } from "./decide.js";

export interface IncomingGroupMessage {
  chat: { id: number; type: string; title?: string };
  messageId: number;
  from?: { id: number; is_bot: boolean };
  /** Text is used only to find @mentions; it is never stored. */
  text?: string;
  entities?: { type: string; offset: number; length: number; user?: { id: number } }[];
  replyToUserId?: number;
}

export interface GroupDeps {
  store: AvailabilityStore;
  ownerId: number;
  now: () => number;
  sendReply: (chatId: number, text: string, replyToMessageId: number) => Promise<void>;
  /** Called when someone addresses Arwa in an allowed group while she is away (counts only). */
  track?: (chatId: number, kind: "group", messageId: number) => void;
}

export function isAddressedToOwner(m: IncomingGroupMessage, ownerId: number, ownerUsername: string | null): boolean {
  if (m.replyToUserId === ownerId) return true;
  for (const e of m.entities ?? []) {
    if (e.type === "text_mention" && e.user?.id === ownerId) return true;
    if (e.type === "mention" && ownerUsername && m.text) {
      const mention = m.text.slice(e.offset, e.offset + e.length).toLowerCase();
      if (mention === `@${ownerUsername}`) return true;
    }
  }
  return false;
}

export async function handleGroupMessage(m: IncomingGroupMessage, d: GroupDeps): Promise<{ replied: boolean; reason?: string }> {
  const now = d.now();
  const { store } = d;
  const chatId = m.chat.id;

  // Remember the group so Arwa can allow it later (title only, no message content).
  store.touchGroup(chatId, m.chat.title ?? String(chatId), now);

  if (m.from?.id === d.ownerId) {
    store.markOwnerMessage(chatId, now);
    return { replied: false, reason: "message from owner" };
  }

  const state = store.getState(now);
  const addressed = isAddressedToOwner(m, d.ownerId, store.getOwnerUsername());
  if (addressed && !(m.from?.is_bot ?? false) && state.status !== "online" && store.isGroupAllowed(chatId)) {
    d.track?.(chatId, "group", m.messageId);
  }
  const decision = decideAutoReply({
    now,
    autoReplyEnabled: store.isAutoReplyEnabled(),
    status: state.status,
    statusText: store.getMessage(state.status),
    chatType: m.chat.type,
    senderIsBot: m.from?.is_bot ?? false,
    senderIsOwner: false,
    chatRule: null,
    mode: "all",
    lastReplyAt: store.lastReplyAt(chatId),
    lastOwnerMsgAt: store.lastOwnerMsgAt(chatId),
    cooldownMs: store.getGroupCooldownMs(),
    ownerActiveWindowMs: store.ownerActiveWindowMs,
    groupAllowed: store.isGroupAllowed(chatId),
    addressedToOwner: addressed,
  });
  if (!decision.reply) return { replied: false, reason: decision.reason };

  await d.sendReply(chatId, decision.text, m.messageId);
  store.markReplied(chatId, now);
  return { replied: true };
}
