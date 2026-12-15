import { parseLooseDuration } from "../../core/duration.js";

export const DEFAULT_FOCUS_MS = 25 * 60_000;
export const MIN_FOCUS_MS = 60_000;
export const MAX_FOCUS_MS = 12 * 3_600_000;

export type FocusArgs =
  | { ok: true; durationMs: number; label: string; quiet: boolean }
  | { ok: false; error: string };

const DUR = /^(?:for\s+)?((?:\d+\s*(?:d|days?|h|hrs?|hours?|m|mins?|minutes?)\s*(?:and\s+)?)+|\d+|an?\s+hour|half\s+an\s+hour)\b\s*/i;

/** "25m physics", "for 2 hours on thesis", "45", "" (default 25 min), "1h quiet". */
export function parseFocusArgs(input: string): FocusArgs {
  let rest = input.trim();
  let durationMs = DEFAULT_FOCUS_MS;
  const m = rest.match(DUR);
  if (m) {
    const d = parseLooseDuration(m[1]!);
    if (!d) return { ok: false, error: "I couldn't read that time. Try /focus 25m or /focus 1h30m physics." };
    durationMs = d;
    rest = rest.slice(m[0].length);
  }
  let quiet = false;
  rest = rest.replace(/(^|\s)(?:quiet|nostatus|no status)\s*$/i, () => { quiet = true; return ""; });
  const label = rest.replace(/^(?:on|for|to|-|:)\s+/i, "").trim().slice(0, 80);
  if (durationMs < MIN_FOCUS_MS) return { ok: false, error: "A focus session must be at least 1 minute." };
  if (durationMs > MAX_FOCUS_MS) return { ok: false, error: "That's long! Please keep a session under 12 hours." };
  return { ok: true, durationMs, label, quiet };
}
