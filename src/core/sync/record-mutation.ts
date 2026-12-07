import type { SyncEntityType, SyncOperation } from '@/core/db/enums';
import type { DbExecutor } from '@/core/db/types';

import { enqueueMutation, type EnqueueOutcome } from './outbox';
import { loadSnapshot, refreshRowSyncState } from './snapshots';

export type MutationContext = {
  /** Id for a new outbox entry (idempotency key). */
  readonly nextId: () => string;
  /** Wall-clock for bookkeeping (created_at of the entry). */
  readonly now: number;
};

/**
 * The second half of every local write: snapshot the aggregate as it now stands, put it in
 * the outbox, restore the sync_state invariant. Must run in the same transaction as the write.
 */
export function recordMutation(
  db: DbExecutor,
  ctx: MutationContext,
  entityType: SyncEntityType,
  entityId: string,
  operation: SyncOperation,
): EnqueueOutcome {
  const snapshot = loadSnapshot(db, entityType, entityId);
  if (!snapshot) throw new Error(`recordMutation: ${entityType} ${entityId} does not exist`);
  const outcome = enqueueMutation(db, {
    id: ctx.nextId(),
    entityType,
    entityId,
    operation,
    payload: snapshot.data,
    clientTimestamp: snapshot.data.updatedAt,
    now: ctx.now,
  });
  refreshRowSyncState(db, entityType, entityId);
  return outcome;
}
