import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import { exchangeRates } from '@/core/db/schema';
import type { AppDatabase } from '@/core/db/types';

import { BACKOFF_MAX_MS, backoffDelayMs, MAX_RETRIES } from './backoff';
import { parseEntitySnapshot, type RemoteApi, RemoteUnavailableError } from './contracts';
import { type DiscardError, type DiscardOutcome, removeNeverSynced, restoreServerCopy } from './discard';
import { findEntry, markFailed, markInFlight, nextEntry, queueCounts, resetInFlight, scheduleRetry } from './outbox';
import { attachToServer } from './reattach';
import { acknowledgePush, reconcileRemote } from './reconcile';
import { refreshRowSyncState } from './snapshots';
import { err, ok, type Result } from '@/shared/lib/result';

export type SyncOutcome =
  /** Queue drained and pull completed. */
  | 'SYNCED'
  /** Not attempted: no connectivity. */
  | 'OFFLINE'
  /** A retryable failure: the head of the queue is backing off. */
  | 'RETRY_SCHEDULED';

export type SyncReport = {
  readonly outcome: SyncOutcome;
  readonly pushed: number;
  readonly rejected: number;
  readonly pulled: number;
  readonly nextAttemptAt: number | null;
  readonly error: string | null;
};

export type SyncEvent =
  | { readonly type: 'started' }
  | { readonly type: 'finished'; readonly report: SyncReport }
  | { readonly type: 'crashed'; readonly error: string };

export type SyncEngineDeps = {
  readonly db: AppDatabase;
  readonly remote: RemoteApi;
  /** Wall clock: backoff scheduling and bookkeeping (not LWW stamps). */
  readonly now: () => number;
  readonly deviceId: string;
  /** Ids for outbox entries when everything is queued again for a new server. */
  readonly nextId: () => string;
  /** Trips this device was invited to but does not have yet: access is requested before each pull. */
  readonly pendingJoins?: () => readonly string[];
  /** Effective connectivity: NetInfo && !simulateOffline. */
  readonly isOnline: () => boolean;
  readonly random?: () => number;
  /** Timer used to wake up when the head entry's backoff expires. */
  readonly setTimer?: (callback: () => void, ms: number) => () => void;
  readonly onEvent?: (event: SyncEvent) => void;
  readonly pullPageSize?: number;
  readonly maxRetries?: number;
  /** Rates older than this are refreshed after a successful sync. */
  readonly ratesMaxAgeMs?: number;
};

/**
 * The background replication worker.
 *
 * - **Single-flight:** one sync at a time. A request during a run sets `rerun`, so writes
 *   made mid-sync are picked up by an immediate second pass instead of being lost.
 * - **Connect:** the device introduces itself; an unknown server gets everything (`reattach.ts`).
 * - **Push:** strict FIFO over the outbox, one mutation per request. Retryable failures
 *   stop the pass (order is preserved) and arm a timer for the backoff deadline.
 *   Permanent rejections park the entry as FAILED and the pass continues.
 *   An unreachable or throttling server never parks an entry: that is not the entry's fault.
 * - **Pull:** pages of server changes after the stored cursor, merged with LWW; each
 *   page and its cursor are committed in one transaction.
 *
 * Triggers (NetInfo, AppState, local writes, manual) live outside: they call `requestSync()`.
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null;
  /** A discard in progress: a sync requested meanwhile starts after it. */
  private exclusive: Promise<unknown> | null = null;
  private rerun = false;
  /** Runs in a row that could not connect or pull: widens the backoff. */
  private failedRuns = 0;
  private cancelTimer: (() => void) | null = null;
  private readonly random: () => number;
  private readonly setTimer: (callback: () => void, ms: number) => () => void;
  private readonly pullPageSize: number;
  private readonly maxRetries: number;
  private readonly ratesMaxAgeMs: number;

  constructor(private readonly deps: SyncEngineDeps) {
    this.random = deps.random ?? Math.random;
    this.setTimer =
      deps.setTimer ??
      ((callback, ms) => {
        const handle = setTimeout(callback, ms);
        return () => clearTimeout(handle);
      });
    this.pullPageSize = deps.pullPageSize ?? 200;
    this.maxRetries = deps.maxRetries ?? MAX_RETRIES;
    this.ratesMaxAgeMs = deps.ratesMaxAgeMs ?? 6 * 60 * 60 * 1000;
  }

  /** Call once at startup, before the first sync: recovers entries orphaned by a killed app. */
  recover(): number {
    return this.deps.db.transaction((tx) => resetInFlight(tx));
  }

  requestSync(): Promise<SyncReport> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    // Start the loop in a microtask so `running` is assigned *before* any of its code runs:
    // a synchronous re-entrant requestSync() (e.g. from onEvent or a write made during the
    // first push) must see the run in progress, or two flushes would race and break FIFO.
    this.running = (this.exclusive ?? Promise.resolve())
      .catch(() => undefined)
      .then(() => this.loop())
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  /**
   * "Discard" in the Sync Inspector: drops this device's unsynced changes to the entity of a
   * FAILED entry and falls back to the server's copy (see `discard.ts`). Runs exclusively:
   * it waits for a sync in progress, and a sync requested meanwhile starts after it.
   */
  async discardFailed(entryId: string): Promise<Result<DiscardOutcome, DiscardError>> {
    while (this.running || this.exclusive) await (this.running ?? this.exclusive)?.catch(() => undefined);
    const operation = this.discardNow(entryId);
    this.exclusive = operation;
    try {
      return await operation;
    } finally {
      this.exclusive = null;
    }
  }

  private async discardNow(entryId: string): Promise<Result<DiscardOutcome, DiscardError>> {
    const { db } = this.deps;
    const entry = findEntry(db, entryId);
    if (!entry) return err({ code: 'NOT_FOUND' });
    if (entry.status !== 'FAILED') return err({ code: 'NOT_FAILED' });
    if (!this.deps.isOnline()) return err({ code: 'OFFLINE' });

    let serverCopy;
    try {
      serverCopy = await this.deps.remote.fetchEntity(entry.entityType, entry.entityId);
    } catch (error) {
      return err({ code: 'UNAVAILABLE', message: describe(error) });
    }

    try {
      return db.transaction((tx): Result<DiscardOutcome, DiscardError> => {
        if (serverCopy) {
          restoreServerCopy(tx, serverCopy);
          return ok('RESTORED');
        }
        const removed = removeNeverSynced(tx, entry.entityType, entry.entityId);
        return removed.ok ? ok('REMOVED') : removed;
      });
    } catch (error) {
      // The server's copy points at a row this device has not pulled yet (foreign key).
      return err({ code: 'NEEDS_SYNC', message: describe(error) });
    }
  }

  get isRunning(): boolean {
    return this.running !== null;
  }

  dispose(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  private async loop(): Promise<SyncReport> {
    this.deps.onEvent?.({ type: 'started' });
    try {
      let report: SyncReport;
      do {
        this.rerun = false;
        report = await this.runOnce();
      } while (this.rerun && report.outcome === 'SYNCED');
      this.deps.onEvent?.({ type: 'finished', report });
      return report;
    } catch (error) {
      const message = describe(error);
      this.deps.onEvent?.({ type: 'crashed', error: message });
      throw error;
    }
  }

  private async runOnce(): Promise<SyncReport> {
    const { db } = this.deps;
    let pushed = 0;
    let rejected = 0;

    if (!this.deps.isOnline()) return report('OFFLINE', { pushed, rejected });

    // ---- connect ------------------------------------------------------------
    try {
      const serverId = await this.deps.remote.connect();
      db.transaction((tx) => attachToServer(tx, { nextId: this.deps.nextId, now: this.deps.now() }, serverId));
    } catch (error) {
      return this.retryLater({ pushed, rejected }, error);
    }

    // ---- push ---------------------------------------------------------------
    for (;;) {
      const next = nextEntry(db, this.deps.now());
      if (next.kind === 'EMPTY') break;
      if (next.kind === 'BACKING_OFF') {
        this.armTimer(next.until);
        return report('RETRY_SCHEDULED', { pushed, rejected, nextAttemptAt: next.until, error: next.entry.lastError });
      }

      const entry = next.entry;
      const snapshot = parseEntitySnapshot(entry.entityType, entry.payload);
      if (!snapshot) {
        db.transaction((tx) => markFailed(tx, entry.id, 'Corrupt payload: failed schema validation'));
        rejected++;
        continue;
      }

      db.transaction((tx) => markInFlight(tx, entry.id));
      try {
        const result = await this.deps.remote.push({
          idempotencyKey: entry.id,
          operation: entry.operation,
          snapshot,
          clientTimestamp: entry.clientTimestamp,
          deviceId: this.deps.deviceId,
        });

        if (result.status === 'REJECTED') {
          db.transaction((tx) => {
            markFailed(tx, entry.id, `${result.reason}: ${result.message}`);
            refreshRowSyncState(tx, entry.entityType, entry.entityId);
          });
          rejected++;
          continue;
        }

        db.transaction((tx) => acknowledgePush(tx, entry.id, snapshot, result));
        pushed++;
      } catch (error) {
        const attempt = entry.retryCount + 1;
        const message = describe(error);
        if (attempt >= this.maxRetries && !isServerOutOfReach(error)) {
          db.transaction((tx) => markFailed(tx, entry.id, `Gave up after ${attempt} attempts: ${message}`, attempt));
          rejected++;
          continue;
        }
        const nextAttemptAt = this.deps.now() + backoffDelayMs(entry.retryCount, this.random);
        db.transaction((tx) => scheduleRetry(tx, entry.id, attempt, nextAttemptAt, message));
        this.armTimer(nextAttemptAt);
        return report('RETRY_SCHEDULED', { pushed, rejected, nextAttemptAt, error: message });
      }
    }

    // ---- pull ---------------------------------------------------------------
    let pulled = 0;
    try {
      for (const tripId of this.deps.pendingJoins?.() ?? []) await this.deps.remote.joinTrip(tripId);
      for (;;) {
        const cursor = getMeta(db, META_KEYS.pullCursor);
        const page = await this.deps.remote.pull(cursor, this.pullPageSize);
        db.transaction((tx) => {
          for (const change of page.changes) reconcileRemote(tx, change.snapshot, change.serverUpdatedAt);
          if (page.cursor !== null) setMeta(tx, META_KEYS.pullCursor, page.cursor);
        });
        pulled += page.changes.length;
        if (!page.hasMore) break;
      }
      await this.refreshRatesIfStale();
    } catch (error) {
      // Transient network errors and local apply failures alike: the page's transaction
      // rolled back and the cursor did not move, so retrying later is always safe.
      return this.retryLater({ pushed, rejected, pulled }, error);
    }

    this.failedRuns = 0;
    setMeta(db, META_KEYS.lastSyncedAt, String(this.deps.now()));
    return report('SYNCED', { pushed, rejected, pulled });
  }

  private retryLater(progress: { pushed: number; rejected: number; pulled?: number }, error: unknown): SyncReport {
    const nextAttemptAt = this.deps.now() + backoffDelayMs(this.failedRuns++, this.random);
    this.armTimer(nextAttemptAt);
    return report('RETRY_SCHEDULED', { ...progress, nextAttemptAt, error: describe(error) });
  }

  private async refreshRatesIfStale(): Promise<void> {
    const { db, now } = this.deps;
    const last = Number(getMeta(db, META_KEYS.ratesRefreshedAt) ?? 0);
    if (now() - last < this.ratesMaxAgeMs) return;
    const rates = await this.deps.remote.fetchRates();
    const fetchedAt = now();
    db.transaction((tx) => {
      for (const rate of rates) {
        const values = { ...rate, fetchedAt, origin: 'REMOTE' as const };
        tx.insert(exchangeRates)
          .values(values)
          .onConflictDoUpdate({ target: [exchangeRates.baseCurrency, exchangeRates.quoteCurrency], set: values })
          .run();
      }
      setMeta(tx, META_KEYS.ratesRefreshedAt, String(fetchedAt));
    });
  }

  private armTimer(at: number): void {
    this.cancelTimer?.();
    const delay = Math.min(Math.max(0, at - this.deps.now()), BACKOFF_MAX_MS);
    this.cancelTimer = this.setTimer(() => {
      this.cancelTimer = null;
      void this.requestSync().catch(() => undefined);
    }, delay);
  }

  /** Convenience for the status badge and tests. */
  counts() {
    return queueCounts(this.deps.db);
  }
}

function report(
  outcome: SyncOutcome,
  parts: { pushed: number; rejected: number; pulled?: number; nextAttemptAt?: number; error?: string | null },
): SyncReport {
  return {
    outcome,
    pushed: parts.pushed,
    rejected: parts.rejected,
    pulled: parts.pulled ?? 0,
    nextAttemptAt: parts.nextAttemptAt ?? null,
    error: parts.error ?? null,
  };
}

/** The request never got a verdict: no route to the server, or it asked us to slow down. */
function isServerOutOfReach(error: unknown): boolean {
  return error instanceof RemoteUnavailableError && (error.kind === 'OFFLINE' || error.kind === 'RATE_LIMITED');
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
