/** Source of LWW timestamps. Injected so tests control time. */
export type Clock = { now(): number };

/**
 * Strictly increasing clock: `max(source(), last + 1)`.
 * Guarantees every local edit supersedes the previous one even if the wall clock steps
 * backwards (NTP correction, manual change), which LWW and the `updated_at >= created_at`
 * CHECK both rely on. Seed `floor` with the newest timestamp already stored.
 */
export function createMonotonicClock(source: () => number = Date.now, floor = 0): Clock {
  let last = floor;
  return {
    now() {
      last = Math.max(source(), last + 1);
      return last;
    },
  };
}
