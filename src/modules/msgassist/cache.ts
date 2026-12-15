import { randomBytes } from "node:crypto";

const TTL_MS = 60 * 60_000;
const MAX_ITEMS = 20;

/** Keeps forwarded texts in memory only, for one hour. Nothing is written to disk. */
export class TextCache {
  private items = new Map<string, { text: string; at: number }>();
  constructor(private now: () => number = Date.now) {}

  put(text: string): string {
    this.sweep();
    const key = randomBytes(4).toString("hex");
    this.items.set(key, { text, at: this.now() });
    while (this.items.size > MAX_ITEMS) this.items.delete(this.items.keys().next().value as string);
    return key;
  }
  get(key: string): string | null {
    this.sweep();
    return this.items.get(key)?.text ?? null;
  }
  private sweep(): void {
    const t = this.now();
    for (const [k, v] of this.items) if (t - v.at > TTL_MS) this.items.delete(k);
  }
}
