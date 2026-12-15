/** Parses "30m", "2h", "1d", "1h30m", "90" (minutes). Returns milliseconds or null. */
export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  if (/^\d+$/.test(s)) return Number(s) * 60_000;
  const re = /(\d+)(d|h|m)/g;
  let total = 0;
  let consumed = 0;
  for (const m of s.matchAll(re)) {
    const n = Number(m[1]);
    total += n * (m[2] === "d" ? 86_400_000 : m[2] === "h" ? 3_600_000 : 60_000);
    consumed += m[0].length;
  }
  return consumed === s.length && total > 0 ? total : null;
}

export function formatDuration(ms: number): string {
  const mins = Math.max(1, Math.round(ms / 60_000));
  const d = Math.floor(mins / 1440);
  const h = Math.floor((mins % 1440) / 60);
  const m = mins % 60;
  return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(" ");
}

/** Like parseDuration but also understands words: "25 minutes", "2 hours", "an hour", "half an hour", "1h 30m". */
export function parseLooseDuration(input: string): number | null {
  let d = input.toLowerCase().trim();
  d = d.replace(/\bhalf an hour\b/g, "30m").replace(/\ban?\s+hour\b/g, "1h");
  d = d.replace(/(\d+)\s*(?:hours?|hrs?)\b/g, "$1h").replace(/(\d+)\s*(?:minutes?|mins?)\b/g, "$1m").replace(/(\d+)\s*days?\b/g, "$1d");
  d = d.replace(/\band\b/g, "");
  return parseDuration(d);
}
