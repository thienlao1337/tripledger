import { useStore } from 'zustand';

import { useAppServices } from '@/bootstrap/services-context';
import { useDbQuery } from '@/core/db/use-db-query';
import { queueCounts } from '@/core/sync/outbox';
import { deriveSyncBadge, type SyncBadge } from '@/core/sync/sync-status';

export type { SyncBadge };

const EMPTY_COUNTS = { PENDING: 0, IN_FLIGHT: 0, FAILED: 0, total: 0 };

/** Header badge: "Synced" · "2 pending" · "Offline" · "1 failed". */
export function useSyncBadge(): SyncBadge {
  const { changes, db, syncStatus, demoSettings } = useAppServices();
  const networkConnected = useStore(syncStatus, (s) => s.networkConnected);
  const isSyncing = useStore(syncStatus, (s) => s.isSyncing);
  const simulateOffline = useStore(demoSettings, (s) => s.simulateOffline);
  const counts = useDbQuery(changes, () => queueCounts(db), ['sync_queue'], 'all');
  return deriveSyncBadge({
    online: networkConnected && !simulateOffline,
    isSyncing,
    counts: counts.data ?? EMPTY_COUNTS,
  });
}
