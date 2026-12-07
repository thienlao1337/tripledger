import { and, asc, count, eq } from 'drizzle-orm';

import type { SyncEntityType } from '@/core/db/enums';
import { expenses, expenseSplits, participants, syncQueue, trips } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';

import type { EntitySnapshot, ExpenseSnapshot, ParticipantSnapshot, TripSnapshot } from './contracts';

/**
 * Row ⇄ snapshot mapping for the three sync aggregates. The only place that knows how an
 * aggregate is laid out across tables (an expense spans `expenses` + `expense_splits`).
 */

export function loadSnapshot(db: DbExecutor, entityType: SyncEntityType, id: string): EntitySnapshot | null {
  switch (entityType) {
    case 'TRIP': {
      const row = db.select().from(trips).where(eq(trips.id, id)).get();
      if (!row) return null;
      const { syncState: _s, serverUpdatedAt: _u, ...data } = row;
      return { entityType, data: data satisfies TripSnapshot };
    }
    case 'PARTICIPANT': {
      const row = db.select().from(participants).where(eq(participants.id, id)).get();
      if (!row) return null;
      const { syncState: _s, serverUpdatedAt: _u, ...data } = row;
      return { entityType, data: data satisfies ParticipantSnapshot };
    }
    case 'EXPENSE': {
      const row = db.select().from(expenses).where(eq(expenses.id, id)).get();
      if (!row) return null;
      const { syncState: _s, serverUpdatedAt: _u, ...expense } = row;
      const splits = db
        .select({
          id: expenseSplits.id,
          participantId: expenseSplits.participantId,
          inputValue: expenseSplits.inputValue,
          owedMinor: expenseSplits.owedMinor,
          owedBaseMinor: expenseSplits.owedBaseMinor,
        })
        .from(expenseSplits)
        .where(eq(expenseSplits.expenseId, id))
        .orderBy(asc(expenseSplits.participantId))
        .all();
      return { entityType, data: { ...expense, splits } satisfies ExpenseSnapshot };
    }
  }
}

/**
 * Upserts an aggregate from a snapshot (used when adopting a remote version).
 * `serverUpdatedAt` is recorded as the last acknowledged server time.
 * Call `refreshRowSyncState` afterwards to restore the row/outbox invariant.
 */
export function writeSnapshot(db: DbExecutor, snapshot: EntitySnapshot, serverUpdatedAt: number): void {
  switch (snapshot.entityType) {
    case 'TRIP': {
      const values = { ...snapshot.data, serverUpdatedAt };
      db.insert(trips).values(values).onConflictDoUpdate({ target: trips.id, set: values }).run();
      return;
    }
    case 'PARTICIPANT': {
      const values = { ...snapshot.data, serverUpdatedAt };
      db.insert(participants).values(values).onConflictDoUpdate({ target: participants.id, set: values }).run();
      return;
    }
    case 'EXPENSE': {
      const { splits, ...expense } = snapshot.data;
      const values = { ...expense, serverUpdatedAt };
      db.insert(expenses).values(values).onConflictDoUpdate({ target: expenses.id, set: values }).run();
      replaceSplits(db, expense.id, splits);
      return;
    }
  }
}

/** Splits belong to the expense aggregate: always replaced wholesale, never patched. */
export function replaceSplits(db: DbExecutor, expenseId: string, splits: ExpenseSnapshot['splits']): void {
  db.delete(expenseSplits).where(eq(expenseSplits.expenseId, expenseId)).run();
  if (splits.length > 0) {
    db.insert(expenseSplits)
      .values(splits.map((split) => ({ ...split, expenseId })))
      .run();
  }
}

/**
 * Restores the invariant  row.sync_state = 'PENDING'  ⇔  an outbox entry exists for the row.
 * Called in the same transaction as every outbox change.
 */
export function refreshRowSyncState(db: DbExecutor, entityType: SyncEntityType, id: string): void {
  const pending =
    (db
      .select({ n: count() })
      .from(syncQueue)
      .where(and(eq(syncQueue.entityType, entityType), eq(syncQueue.entityId, id)))
      .get()?.n ?? 0) > 0;
  const syncState = pending ? 'PENDING' : 'SYNCED';
  switch (entityType) {
    case 'TRIP':
      db.update(trips).set({ syncState }).where(eq(trips.id, id)).run();
      return;
    case 'PARTICIPANT':
      db.update(participants).set({ syncState }).where(eq(participants.id, id)).run();
      return;
    case 'EXPENSE':
      db.update(expenses).set({ syncState }).where(eq(expenses.id, id)).run();
      return;
  }
}
