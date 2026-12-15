import type { Monitor, MonitorState } from "./store.js";

export interface CheckResult {
  ok: boolean;
  /** e.g. "HTTP 200 in 120 ms", "HTTP 503", "timed out" */
  detail: string;
}
export type Checker = (url: string) => Promise<CheckResult>;

const TIMEOUT_MS = 10_000;

/** Asks the website for its page and looks only at the answer code. The page itself is never read or stored. */
export const httpCheck: Checker = async (url) => {
  const started = Date.now();
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "arwas-pa-monitor/1.0" },
    });
    void res.body?.cancel();
    const ms = Date.now() - started;
    return { ok: res.status < 400, detail: `HTTP ${res.status} in ${ms} ms` };
  } catch (e) {
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError") return { ok: false, detail: `no answer after ${TIMEOUT_MS / 1000}s` };
    const cause = e instanceof Error && e.cause instanceof Error ? e.cause.message : e instanceof Error ? e.message : "unknown error";
    return { ok: false, detail: cause.slice(0, 120) };
  }
};

export interface Transition {
  state: MonitorState;
  failCount: number;
  /** "down": just declared down. "up": back up after being down. null: nothing to tell. */
  alert: "down" | "up" | null;
}

/** A site must fail twice in a row before it is declared down (avoids false alarms from one hiccup). */
export function nextState(m: Pick<Monitor, "state" | "fail_count">, ok: boolean): Transition {
  if (ok) return { state: "up", failCount: 0, alert: m.state === "down" ? "up" : null };
  const failCount = m.fail_count + 1;
  if (m.state === "down") return { state: "down", failCount, alert: null };
  if (failCount >= 2) return { state: "down", failCount, alert: "down" };
  return { state: m.state, failCount, alert: null };
}

/** Accepts "example.com", "http://x.org/path". Only http/https, no passwords inside the link. */
export function normalizeUrl(input: string): { ok: true; url: string } | { ok: false; error: string } {
  let s = input.trim().replace(/^<|>$/g, "");
  if (!s) return { ok: false, error: "Which website? Example: /monitor add https://example.com" };
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { ok: false, error: "That doesn't look like a web address. Example: https://example.com" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "I can only watch http:// and https:// addresses." };
  if (u.username || u.password) return { ok: false, error: "Please don't put a username or password in the link. I won't store those." };
  if (!u.hostname.includes(".") && u.hostname !== "localhost") return { ok: false, error: "That doesn't look like a web address. Example: https://example.com" };
  return { ok: true, url: u.toString() };
}
