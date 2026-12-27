/**
 * Token bucket per key, in memory: each instance counts for itself, which is enough to stop a
 * runaway client. `now` is injected so tests do not wait.
 */
export class RateLimiter {
  private readonly buckets = new Map<string, { tokens: number; updatedAt: number }>();

  constructor(
    private readonly options: { readonly burst: number; readonly perMinute: number },
    private readonly now: () => number,
  ) {}

  /** Takes one token. Returns 0 if allowed, otherwise the seconds to wait. */
  take(key: string): number {
    const { burst, perMinute } = this.options;
    const now = this.now();
    if (this.buckets.size > 10_000) this.dropFull(now);
    const bucket = this.buckets.get(key) ?? { tokens: burst, updatedAt: now };
    const tokens = Math.min(burst, bucket.tokens + ((now - bucket.updatedAt) / 60_000) * perMinute);
    const allowed = tokens >= 1;
    this.buckets.set(key, { tokens: allowed ? tokens - 1 : tokens, updatedAt: now });
    return allowed ? 0 : Math.max(1, Math.ceil(((1 - tokens) / perMinute) * 60));
  }

  /** A bucket that has refilled says nothing a missing one would not. */
  private dropFull(now: number): void {
    const { burst, perMinute } = this.options;
    for (const [key, bucket] of this.buckets) {
      if (bucket.tokens + ((now - bucket.updatedAt) / 60_000) * perMinute >= burst) this.buckets.delete(key);
    }
  }
}
