import { createStore } from 'zustand/vanilla';

import type { QueueCounts } from './outbox';
import type { SyncReport } from './sync-engine';

/**
 * Ephemeral sync state for the UI (never domain data: that lives in SQLite).
 * A vanilla store so the engine and triggers can write to it outside React.
 */
export type SyncStatusState = {
  readonly networkConnected: boolean;
  readonly isSyncing: boolean;
  readonly lastReport: SyncReport | null;
  readonly lastSyncedAt: number | null;
  readonly lastError: string | null;
};

export const createSyncStatusStore = (initial: Partial<SyncStatusState> = {}) =>
  createStore<SyncStatusState>()(() => ({
    networkConnected: true,
    isSyncing: false,
    lastReport: null,
    lastSyncedAt: null,
    lastError: null,
    ...initial,
  }));

export type SyncStatusStore = ReturnType<typeof createSyncStatusStore>;

export type SyncBadge =
  | { readonly kind: 'OFFLINE'; readonly label: string; readonly pending: number }
  | { readonly kind: 'SYNCING'; readonly label: string; readonly pending: number }
  | { readonly kind: 'FAILED'; readonly label: string; readonly failed: number }
  | { readonly kind: 'PENDING'; readonly label: string; readonly pending: number }
  | { readonly kind: 'SYNCED'; readonly label: string };

/** The header badge: one pure function of connectivity, activity and the outbox. */
export function deriveSyncBadge(input: { online: boolean; isSyncing: boolean; counts: QueueCounts }): SyncBadge {
  const pending = input.counts.PENDING + input.counts.IN_FLIGHT;
  if (!input.online)
    return { kind: 'OFFLINE', label: pending > 0 ? `Offline · ${pending} pending` : 'Offline', pending };
  if (input.counts.FAILED > 0)
    return { kind: 'FAILED', label: `${input.counts.FAILED} failed`, failed: input.counts.FAILED };
  if (input.isSyncing && pending > 0) return { kind: 'SYNCING', label: `Syncing ${pending}…`, pending };
  if (pending > 0) return { kind: 'PENDING', label: `${pending} pending`, pending };
  return { kind: 'SYNCED', label: 'Synced' };
}
