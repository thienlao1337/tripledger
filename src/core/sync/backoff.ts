export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_MAX_MS = 60_000;
/** After this many failed attempts an entry is parked as FAILED for manual action. */
export const MAX_RETRIES = 8;

/**
 * Exponential backoff with "equal jitter": min(base · 2^attempt, max) · (0.5 … 1.0).
 * Jitter stops a fleet of devices that came back online together from retrying in lockstep.
 */
export function backoffDelayMs(attempt: number, random: () => number): number {
  const ceiling = Math.min(BACKOFF_BASE_MS * 2 ** attempt, BACKOFF_MAX_MS);
  return Math.round(ceiling * (0.5 + random() * 0.5));
}
