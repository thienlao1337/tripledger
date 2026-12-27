import { asc } from 'drizzle-orm';

import { deleteMeta, getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import type { SyncEntityType } from '@/core/db/enums';
import { expenses, participants, syncQueue, trips } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';

import { type MutationContext, recordMutation } from './record-mutation';

/** Installations that never recorded a server only ever talked to the simulator. */
const DEFAULT_SERVER_ID = 'simulated';

/**
 * Points this device at the server it just connected to. For the known server this is a no-op.
 *
 * A different server (the demo was switched to a real one, or its database was wiped) has none
 * of the state that `sync_state = 'SYNCED'` and the pull cursor promise. So the cursor is
 * forgotten and the outbox is rebuilt from the local rows, parents first. Versions keep their
 * LWW stamps: if the new server already has something newer, it still wins.
 *
 * Returns the number of entities queued. Run inside a transaction.
 */
export function attachToServer(db: DbExecutor, ctx: MutationContext, serverId: string): number {
  const previous = getMeta(db, META_KEYS.serverId);
  if (previous === serverId) return 0;
  setMeta(db, META_KEYS.serverId, serverId);
  if ((previous ?? DEFAULT_SERVER_ID) === serverId) return 0;

  deleteMeta(db, META_KEYS.pullCursor);
  deleteMeta(db, META_KEYS.ratesRefreshedAt);
  db.delete(syncQueue).run();

  let queued = 0;
  const enqueue = (entityType: SyncEntityType, rows: readonly { id: string; deletedAt: number | null }[]) => {
    for (const row of rows) {
      recordMutation(db, ctx, entityType, row.id, row.deletedAt === null ? 'CREATE' : 'DELETE');
      queued++;
    }
  };
  const columns = <T extends typeof trips | typeof participants | typeof expenses>(table: T) =>
    db.select({ id: table.id, deletedAt: table.deletedAt }).from(table).orderBy(asc(table.createdAt)).all();
  enqueue('TRIP', columns(trips));
  enqueue('PARTICIPANT', columns(participants));
  enqueue('EXPENSE', columns(expenses));
  return queued;
}
