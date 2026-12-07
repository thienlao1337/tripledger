const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now" · "5 min ago" · "3 h ago" · "2 days ago"; future times (clock skew) read as "just now". */
export function formatRelativeTime(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed < MINUTE) return 'just now';
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)} min ago`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)} h ago`;
  const days = Math.floor(elapsed / DAY);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}

/** "in 4 s" / "in 2 min" for backoff timers. */
export function formatCountdown(at: number, now: number): string {
  const remaining = Math.max(0, at - now);
  if (remaining < MINUTE) return `in ${Math.ceil(remaining / 1000)} s`;
  return `in ${Math.ceil(remaining / MINUTE)} min`;
}
