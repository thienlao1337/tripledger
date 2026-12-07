import { and, asc, count, desc, eq, max, ne } from 'drizzle-orm';

import type { SyncEntityType, SyncOperation, SyncQueueStatus } from '@/core/db/enums';
import { type SyncQueueRow, syncQueue } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';

/**
 * Persistent outbox operations. All functions are synchronous and take a `DbExecutor`,
 * so callers compose them inside the same transaction as the entity write.
 */

export type EnqueueParams = {
  readonly id: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly operation: SyncOperation;
  readonly payload: unknown;
  readonly clientTimestamp: number;
  readonly now: number;
};

export type EnqueueOutcome =
  | { readonly kind: 'APPENDED'; readonly id: string }
  | { readonly kind: 'COMPACTED'; readonly id: string; readonly operation: SyncOperation }
  | { readonly kind: 'CANCELLED' };

/**
 * Appends a mutation, compacting against an existing PENDING entry for the same entity:
 *
 *   CREATE + UPDATE → CREATE (new snapshot)     UPDATE + UPDATE → UPDATE (new snapshot)
 *   CREATE + DELETE → nothing (never reached the server)
 *   UPDATE + DELETE → DELETE
 *
 * IN_FLIGHT and FAILED entries are never rewritten: a new entry is appended after them.
 * Snapshots are full state, so keeping only the newest is always correct.
 */
export function enqueueMutation(db: DbExecutor, params: EnqueueParams): EnqueueOutcome {
  const existing = db
    .select()
    .from(syncQueue)
    .where(
      and(
        eq(syncQueue.entityType, params.entityType),
        eq(syncQueue.entityId, params.entityId),
        eq(syncQueue.status, 'PENDING'),
      ),
    )
    .orderBy(desc(syncQueue.seq))
    .get();

  if (existing) {
    if (existing.operation === 'CREATE' && params.operation === 'DELETE') {
      db.delete(syncQueue).where(eq(syncQueue.id, existing.id)).run();
      return { kind: 'CANCELLED' };
    }
    const operation: SyncOperation = existing.operation === 'CREATE' ? 'CREATE' : params.operation;
    db.update(syncQueue)
      .set({ operation, payload: params.payload, clientTimestamp: params.clientTimestamp, nextAttemptAt: 0 })
      .where(eq(syncQueue.id, existing.id))
      .run();
    return { kind: 'COMPACTED', id: existing.id, operation };
  }

  const seq =
    (db
      .select({ value: max(syncQueue.seq) })
      .from(syncQueue)
      .get()?.value ?? 0) + 1;
  db.insert(syncQueue)
    .values({
      id: params.id,
      seq,
      entityType: params.entityType,
      entityId: params.entityId,
      operation: params.operation,
      payload: params.payload,
      clientTimestamp: params.clientTimestamp,
      createdAt: params.now,
    })
    .run();
  return { kind: 'APPENDED', id: params.id };
}

export type NextEntry =
  | { readonly kind: 'READY'; readonly entry: SyncQueueRow }
  | { readonly kind: 'BACKING_OFF'; readonly entry: SyncQueueRow; readonly until: number }
  | { readonly kind: 'EMPTY' };

/**
 * Strict FIFO over PENDING entries: the lowest `seq` goes first, and if it is backing off,
 * everything behind it waits too (a child must never overtake its parent).
 * FAILED entries are parked and do not block the queue.
 */
export function nextEntry(db: DbExecutor, now: number): NextEntry {
  const head = db
    .select()
    .from(syncQueue)
    .where(eq(syncQueue.status, 'PENDING'))
    .orderBy(asc(syncQueue.seq))
    .limit(1)
    .get();
  if (!head) return { kind: 'EMPTY' };
  if (head.nextAttemptAt > now) return { kind: 'BACKING_OFF', entry: head, until: head.nextAttemptAt };
  return { kind: 'READY', entry: head };
}

export function markInFlight(db: DbExecutor, id: string): void {
  db.update(syncQueue).set({ status: 'IN_FLIGHT' }).where(eq(syncQueue.id, id)).run();
}

export function removeEntry(db: DbExecutor, id: string): void {
  db.delete(syncQueue).where(eq(syncQueue.id, id)).run();
}

export function scheduleRetry(
  db: DbExecutor,
  id: string,
  retryCount: number,
  nextAttemptAt: number,
  error: string,
): void {
  db.update(syncQueue)
    .set({ status: 'PENDING', retryCount, nextAttemptAt, lastError: error })
    .where(eq(syncQueue.id, id))
    .run();
}

export function markFailed(db: DbExecutor, id: string, error: string, retryCount?: number): void {
  db.update(syncQueue)
    .set({ status: 'FAILED', lastError: error, ...(retryCount === undefined ? {} : { retryCount }) })
    .where(eq(syncQueue.id, id))
    .run();
}

/** Crash recovery: an entry left IN_FLIGHT by a killed app is simply sent again (idempotency key). */
export function resetInFlight(db: DbExecutor): number {
  return countChanges(db.update(syncQueue).set({ status: 'PENDING' }).where(eq(syncQueue.status, 'IN_FLIGHT')).run());
}

/** "Retry" in the Sync Inspector. Without ids: every FAILED entry. */
export function retryFailed(db: DbExecutor, id?: string): number {
  const where =
    id === undefined ? eq(syncQueue.status, 'FAILED') : and(eq(syncQueue.status, 'FAILED'), eq(syncQueue.id, id));
  return countChanges(
    db
      .update(syncQueue)
      .set({ status: 'PENDING', retryCount: 0, nextAttemptAt: 0, lastError: null })
      .where(where)
      .run(),
  );
}

export function findEntry(db: DbExecutor, id: string): SyncQueueRow | null {
  return db.select().from(syncQueue).where(eq(syncQueue.id, id)).get() ?? null;
}

export function listEntries(db: DbExecutor): SyncQueueRow[] {
  return db.select().from(syncQueue).orderBy(asc(syncQueue.seq)).all();
}

export function entriesForEntity(db: DbExecutor, entityType: SyncEntityType, entityId: string): SyncQueueRow[] {
  return db
    .select()
    .from(syncQueue)
    .where(and(eq(syncQueue.entityType, entityType), eq(syncQueue.entityId, entityId)))
    .orderBy(asc(syncQueue.seq))
    .all();
}

export type QueueCounts = Record<SyncQueueStatus, number> & { total: number };

export function queueCounts(db: DbExecutor): QueueCounts {
  const counts: QueueCounts = { PENDING: 0, IN_FLIGHT: 0, FAILED: 0, total: 0 };
  for (const row of db
    .select({ status: syncQueue.status, n: count() })
    .from(syncQueue)
    .groupBy(syncQueue.status)
    .all()) {
    counts[row.status] = row.n;
    counts.total += row.n;
  }
  return counts;
}

/** Entries for an entity that are not currently being sent. */
export function settledEntriesForEntity(db: DbExecutor, entityType: SyncEntityType, entityId: string): SyncQueueRow[] {
  return db
    .select()
    .from(syncQueue)
    .where(
      and(eq(syncQueue.entityType, entityType), eq(syncQueue.entityId, entityId), ne(syncQueue.status, 'IN_FLIGHT')),
    )
    .all();
}

/** Both drivers report affected rows, under different shapes. */
function countChanges(result: unknown): number {
  if (typeof result === 'object' && result !== null && 'changes' in result) {
    const changes = (result as { changes: unknown }).changes;
    if (typeof changes === 'number') return changes;
  }
  return 0;
}
