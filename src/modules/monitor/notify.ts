import { InlineKeyboard } from "grammy";
import { formatDuration } from "../../core/duration.js";
import { esc } from "../away/summary.js";
import { nextState, type Checker } from "./check.js";
import type { Monitor, MonitorStore } from "./store.js";

export interface MonitorJobDeps {
  store: MonitorStore;
  check: Checker;
  now: () => number;
  send: (html: string, keyboard: InlineKeyboard) => Promise<void>;
}

export const monitorKeyboard = (id: number) => new InlineKeyboard().text("🔄 Check now", `mon:check:${id}`);

export function alertMessage(m: Monitor, kind: "down" | "up", detail: string, now: number): string {
  if (kind === "down") {
    return `🔴 <b>${esc(m.name)}</b> looks DOWN, Arwa.\n${esc(m.url)}\nProblem: ${esc(detail)}\nI'll tell you when it's back.`;
  }
  const since = m.last_change ? ` after ${formatDuration(now - m.last_change)}` : "";
  return `🟢 <b>${esc(m.name)}</b> is back up${since}.\n${esc(m.url)}\n${esc(detail)}`;
}

/** Checks the monitors that are due. Tells you first, then saves, so a failed message is retried next time. Returns the number of alerts. */
export async function runMonitorChecks(d: MonitorJobDeps): Promise<number> {
  const now = d.now();
  const due = d.store.due(now);
  if (!due.length) return 0;
  const results = await Promise.all(due.map(async (m) => ({ m, r: await d.check(m.url) })));
  let alerts = 0;
  for (const { m, r } of results) {
    const t = nextState(m, r.ok);
    if (t.alert) {
      await d.send(alertMessage(m, t.alert, r.detail, now), monitorKeyboard(m.id));
      alerts++;
    }
    d.store.save(m.id, t.state, t.failCount, now, r.detail, t.state !== m.state ? now : null);
  }
  return alerts;
}
