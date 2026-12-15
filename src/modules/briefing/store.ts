import type { Db } from "../../core/db.js";

export const SECTIONS = ["status", "reminders", "tasks", "overdue", "deadlines", "notes"] as const;
export type Section = (typeof SECTIONS)[number];

export const SECTION_LABEL: Record<Section, string> = {
  status: "Your current status",
  reminders: "Today's reminders",
  tasks: "Tasks due today",
  overdue: "Overdue tasks",
  deadlines: "Deadlines this week",
  notes: "Important notes (pinned)",
};

export interface BriefingConfig {
  enabled: boolean;
  /** local time "HH:MM" */
  time: string;
  sections: Section[];
}

export const DEFAULT_CONFIG: BriefingConfig = { enabled: false, time: "08:00", sections: [...SECTIONS] };

/** Accepts 7, 7:30, 07:30, 7am, 7:30pm, 19:00. Returns "HH:MM" or null. */
export function parseTimeOfDay(input: string): string | null {
  const m = input.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3] === "pm" ? 12 : 0);
  }
  if (h > 23 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export class BriefingStore {
  constructor(private db: Db) {}

  private get(key: string): string | null {
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? null;
  }
  private set(key: string, value: string): void {
    this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  getConfig(): BriefingConfig {
    const raw = this.get("briefing_config");
    if (!raw) return { ...DEFAULT_CONFIG, sections: [...DEFAULT_CONFIG.sections] };
    const p = JSON.parse(raw) as Partial<BriefingConfig>;
    return {
      enabled: p.enabled ?? false,
      time: p.time && parseTimeOfDay(p.time) ? p.time : DEFAULT_CONFIG.time,
      sections: (p.sections ?? DEFAULT_CONFIG.sections).filter((s): s is Section => (SECTIONS as readonly string[]).includes(s)),
    };
  }
  saveConfig(c: BriefingConfig): void {
    this.set("briefing_config", JSON.stringify(c));
  }
  toggleSection(s: Section): BriefingConfig {
    const c = this.getConfig();
    c.sections = c.sections.includes(s) ? c.sections.filter((x) => x !== s) : SECTIONS.filter((x) => x === s || c.sections.includes(x));
    this.saveConfig(c);
    return c;
  }

  /** Local date ("2026-12-15") of the last briefing that was sent or deliberately skipped. */
  lastSentDate(): string | null {
    return this.get("briefing_last_date");
  }
  setLastSentDate(date: string): void {
    this.set("briefing_last_date", date);
  }
}
