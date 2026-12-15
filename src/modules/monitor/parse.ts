import { parseLooseDuration } from "../../core/duration.js";
import { normalizeUrl } from "./check.js";
import { DEFAULT_INTERVAL_MIN, MAX_INTERVAL_MIN, MIN_INTERVAL_MIN } from "./store.js";

export type AddArgs = { ok: true; url: string; name: string; intervalMin: number } | { ok: false; error: string };

/** "example.com", "https://example.com every 10m My blog", "example.com blog every 2 hours" */
export function parseAddArgs(input: string): AddArgs {
  const parts = input.trim().split(/\s+/);
  const first = parts.shift() ?? "";
  const u = normalizeUrl(first);
  if (!u.ok) return u;
  let rest = parts.join(" ");
  let intervalMin = DEFAULT_INTERVAL_MIN;
  if (/(?:^|\s)every\s+\d+\s*(?:s|secs?|seconds?)\b/i.test(rest)) return { ok: false, error: "The shortest check interval is 1 minute." };
  const m = rest.match(/(?:^|\s)every\s+((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m)\b\s*(?:and\s+)?)+|\d+(?!\w))/i);
  if (m) {
    const ms = parseLooseDuration(m[1]!.trim());
    if (!ms) return { ok: false, error: "I couldn't read that interval. Try: every 10m" };
    intervalMin = Math.round(ms / 60_000);
    rest = rest.replace(m[0], " ");
  }
  if (intervalMin < MIN_INTERVAL_MIN || intervalMin > MAX_INTERVAL_MIN) return { ok: false, error: "The check interval must be between 1 minute and 24 hours." };
  const name = rest.trim().slice(0, 60) || new URL(u.url).hostname;
  return { ok: true, url: u.url, name, intervalMin };
}
