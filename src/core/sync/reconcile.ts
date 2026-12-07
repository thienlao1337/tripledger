import type { DbExecutor } from '@/core/db/types';

import { type EntitySnapshot, parseEntitySnapshot, type PushAccepted } from './contracts';
import { compareStamps, pickWinner, winsOver } from './lww';
import { removeEntry, settledEntriesForEntity } from './outbox';
import { loadSnapshot, refreshRowSyncState, writeSnapshot } from './snapshots';

export type ReconcileOutcome = 'INSERTED' | 'ADOPTED_REMOTE' | 'KEPT_LOCAL';

/**
 * Merges a server version into the local database (push ack or pull). Same rule as the server:
 *
 * - no local row             → insert remote
 * - remote wins (or equal)   → overwrite local, and drop queued local versions that remote
 *                              also beats: they could only ever come back as STALE
 * - local wins               → keep local; its queued entry will push and win on the server
 *
 * Run inside a transaction. Restores the sync_state invariant before returning.
 */
export function reconcileRemote(db: DbExecutor, remote: EntitySnapshot, serverUpdatedAt: number): ReconcileOutcome {
  const { entityType } = remote;
  const id = remote.data.id;
  const local = loadSnapshot(db, entityType, id);

  let outcome: ReconcileOutcome;
  if (!local) {
    writeSnapshot(db, remote, serverUpdatedAt);
    outcome = 'INSERTED';
  } else if (pickWinner(remote.data, local.data) === remote.data) {
    writeSnapshot(db, remote, serverUpdatedAt);
    for (const entry of settledEntriesForEntity(db, entityType, id)) {
      const queued = parseEntitySnapshot(entry.entityType, entry.payload);
      if (!queued || winsOver(remote.data, queued.data)) removeEntry(db, entry.id);
    }
    outcome = 'ADOPTED_REMOTE';
  } else {
    outcome = 'KEPT_LOCAL';
  }

  refreshRowSyncState(db, entityType, id);
  return outcome;
}

/**
 * Handles the server's answer to one pushed outbox entry.
 *
 * APPLIED / DUPLICATE are the server's verdict on *this exact write*: if the local row is
 * still the version we sent, adopt the canonical copy unconditionally, even if LWW would
 * prefer ours. This is how server-side normalisation (e.g. clamping a clock that runs
 * ahead) reaches the client instead of being silently overruled. If the user edited again
 * meanwhile, fall back to a normal LWW merge; the newer queued entry will push next.
 */
export function acknowledgePush(
  db: DbExecutor,
  entryId: string,
  sent: EntitySnapshot,
  result: PushAccepted,
): ReconcileOutcome {
  removeEntry(db, entryId);
  const local = loadSnapshot(db, sent.entityType, sent.data.id);
  const unchangedSinceSent =
    local !== null && compareStamps(local.data, sent.data) === 0 && local.data.deletedAt === sent.data.deletedAt;

  if (result.status !== 'STALE' && unchangedSinceSent) {
    writeSnapshot(db, result.canonical, result.serverUpdatedAt);
    refreshRowSyncState(db, sent.entityType, sent.data.id);
    return 'ADOPTED_REMOTE';
  }
  return reconcileRemote(db, result.canonical, result.serverUpdatedAt);
}
