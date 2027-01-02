import { createHash } from "node:crypto";

const WINDOW_MS = 15 * 60 * 1000;
const MAX_ENTRIES = 10_000;

type Entry = { count: number; resetAt: number };
class Limiter {
  private counts = new Map<string, Entry>();
  private lastSweep = 0;
  constructor(private max: number) {}

  allow(value: string, now: number): boolean {
    const key = createHash("sha256").update(value).digest("hex");
    const current = this.counts.get(key);
    if (current && current.resetAt > now) {
      if (current.count >= this.max) return false;
      current.count++;
      return true;
    }
    if (current) this.counts.delete(key);
    if (this.counts.size >= MAX_ENTRIES) {
      if (now - this.lastSweep >= 60_000) {
        this.lastSweep = now;
        for (const [k, v] of this.counts) {
          if (v.resetAt <= now) this.counts.delete(k);
        }
      }
      if (this.counts.size >= MAX_ENTRIES) return false;
    }
    this.counts.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return true;
  }
}

// Best-effort, per-instance limits. Durable shared limiting is a follow-up.
const ips = new Limiter(20);
const emails = new Limiter(5);

export function allowMagicLinkRequest(ip: string, email: string, now = Date.now()): boolean {
  return ips.allow(ip, now) && emails.allow(email, now);
}
