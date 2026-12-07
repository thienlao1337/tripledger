import { and, eq, inArray, or } from 'drizzle-orm';

import type { SyncEntityType } from '@/core/db/enums';
import { expenses, expenseSplits, participants, syncQueue, trips } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';
import { err, ok, type Result } from '@/shared/lib/result';

import type { RemoteChange } from './contracts';
import { entriesForEntity, removeEntry } from './outbox';
import { refreshRowSyncState, writeSnapshot } from './snapshots';

/**
 * "Discard" for an outbox entry the server will never accept: throw away this device's
 * unsynced changes to one entity and fall back to the server's truth.
 *
 * - The server has a copy → every queued version of the entity is dropped and the server's
 *   copy is written over the local row (no LWW: discarding means the local version loses).
 * - The server never received it → the row is deleted locally, with whatever only exists
 *   because of it. A trip takes its participants and expenses along (the server rejects
 *   children of a trip it does not know, so none of them can be on the server either).
 *   A participant still used by an expense is refused: discard that expense first.
 *
 * Both run inside one transaction and leave the `PENDING` ⇔ outbox invariant intact.
 */

export type DiscardOutcome = 'RESTORED' | 'REMOVED';

export type DiscardError =
  | { readonly code: 'NOT_FOUND' }
  | { readonly code: 'NOT_FAILED' }
  | { readonly code: 'OFFLINE' }
  | { readonly code: 'UNAVAILABLE'; readonly message: string }
  | { readonly code: 'IN_USE'; readonly expenseCount: number }
  | { readonly code: 'NEEDS_SYNC'; readonly message: string };

export function restoreServerCopy(db: DbExecutor, change: RemoteChange): void {
  const { entityType } = change.snapshot;
  const id = change.snapshot.data.id;
  for (const entry of entriesForEntity(db, entityType, id)) removeEntry(db, entry.id);
  writeSnapshot(db, change.snapshot, change.serverUpdatedAt);
  refreshRowSyncState(db, entityType, id);
}

export function removeNeverSynced(
  db: DbExecutor,
  entityType: SyncEntityType,
  id: string,
): Result<void, Extract<DiscardError, { code: 'IN_USE' }>> {
  switch (entityType) {
    case 'EXPENSE':
      removeExpenses(db, [id]);
      return ok(undefined);
    case 'PARTICIPANT': {
      const users = expensesUsing(db, id);
      if (users.length > 0) return err({ code: 'IN_USE', expenseCount: users.length });
      dropEntries(db, 'PARTICIPANT', [id]);
      db.delete(participants).where(eq(participants.id, id)).run();
      return ok(undefined);
    }
    case 'TRIP': {
      const expenseIds = db
        .select({ id: expenses.id })
        .from(expenses)
        .where(eq(expenses.tripId, id))
        .all()
        .map((r) => r.id);
      removeExpenses(db, expenseIds);
      const participantIds = db
        .select({ id: participants.id })
        .from(participants)
        .where(eq(participants.tripId, id))
        .all()
        .map((r) => r.id);
      dropEntries(db, 'PARTICIPANT', participantIds);
      db.delete(participants).where(eq(participants.tripId, id)).run();
      dropEntries(db, 'TRIP', [id]);
      db.delete(trips).where(eq(trips.id, id)).run();
      return ok(undefined);
    }
  }
}

/** Expenses (tombstoned ones included: the foreign key does not care) that reference a participant. */
function expensesUsing(db: DbExecutor, participantId: string): string[] {
  const asSplit = db
    .select({ id: expenseSplits.expenseId })
    .from(expenseSplits)
    .where(eq(expenseSplits.participantId, participantId));
  return db
    .select({ id: expenses.id })
    .from(expenses)
    .where(or(eq(expenses.payerId, participantId), inArray(expenses.id, asSplit)))
    .all()
    .map((r) => r.id);
}

function removeExpenses(db: DbExecutor, ids: readonly string[]): void {
  if (ids.length === 0) return;
  dropEntries(db, 'EXPENSE', ids);
  db.delete(expenses)
    .where(inArray(expenses.id, [...ids]))
    .run(); // splits cascade
}

function dropEntries(db: DbExecutor, entityType: SyncEntityType, ids: readonly string[]): void {
  if (ids.length === 0) return;
  db.delete(syncQueue)
    .where(and(eq(syncQueue.entityType, entityType), inArray(syncQueue.entityId, [...ids])))
    .run();
}
