import type { InlineKeyboard } from "grammy";
import { localParts } from "../../core/time.js";
import { localDateKey } from "./build.js";
import type { BriefingStore } from "./store.js";

/** If the bot was off at the delivery time, still send up to this much later; after that, skip today. */
export const LATE_GRACE_MS = 3 * 3_600_000;

export interface BriefingJobDeps {
  store: BriefingStore;
  build: (now: number) => string;
  now: () => number;
  tz: string;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
  keyboard: () => InlineKeyboard;
}

/** Sends today's briefing once, at the configured time. Returns true if one was sent. */
export async function maybeSendBriefing(d: BriefingJobDeps): Promise<boolean> {
  const cfg = d.store.getConfig();
  if (!cfg.enabled) return false;
  const now = d.now();
  const today = localDateKey(now, d.tz);
  if (d.store.lastSentDate() === today) return false;

  const [h, m] = cfg.time.split(":").map(Number) as [number, number];
  const p = localParts(now, d.tz);
  const minutesLate = p.hour * 60 + p.minute - (h * 60 + m);
  if (minutesLate < 0) return false; // not time yet
  if (minutesLate * 60_000 > LATE_GRACE_MS) {
    d.store.setLastSentDate(today); // missed it by too long: skip today rather than send a stale briefing
    return false;
  }
  await d.send(d.build(now), d.keyboard()); // a failed send is retried on the next tick
  d.store.setLastSentDate(today);
  return true;
}
