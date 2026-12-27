import { useSyncExternalStore } from 'react';
import { useStore } from 'zustand';

import { useAppServices } from '@/bootstrap/services-context';
import type { SyncEntityType } from '@/core/db/enums';
import { useDbQuery } from '@/core/db/use-db-query';
import type { DiscardError } from '@/core/sync/discard';
import { listEntries, retryFailed } from '@/core/sync/outbox';
import type { ServerEntity } from '@/core/sync/simulated-remote/simulated-remote-api';

export type OutboxEntry = ReturnType<typeof listEntries>[number];
export type { DiscardError };

/** What a failed discard means for the user, and what to do about it. */
export function describeDiscardError(error: DiscardError): string {
  switch (error.code) {
    case 'NOT_FOUND':
      return 'This change is no longer in the queue.';
    case 'NOT_FAILED':
      return 'Only failed changes can be discarded. This one will still be sent.';
    case 'OFFLINE':
      return 'Go online first: discarding needs the server’s copy.';
    case 'UNAVAILABLE':
      return `The server did not answer (${error.message}). Try again in a moment.`;
    case 'IN_USE':
      return `${error.expenseCount === 1 ? 'An expense still uses' : `${error.expenseCount} expenses still use`} this person. Discard ${error.expenseCount === 1 ? 'that expense' : 'those expenses'} first.`;
    case 'NEEDS_SYNC':
      return 'The server’s copy refers to something this device has not downloaded yet. Sync, then discard again.';
  }
}
export type { ServerEntity };

const NO_ENTITIES: readonly ServerEntity[] = [];
const neverChanges = () => () => undefined;

/**
 * Everything the Sync Inspector drawer shows and does: the raw `sync_queue` table (live),
 * the simulated server's state (demo mode only), engine status and the demo knobs.
 */
export function useSyncInspector() {
  const services = useAppServices();
  const { changes, db, engine, simulator, serverUrl, syncStatus, demoSettings, updateDemoSettings, haptics } = services;
  const status = useStore(syncStatus);
  const settings = useStore(demoSettings);
  const outbox = useDbQuery(changes, () => listEntries(db), ['sync_queue'], 'all');
  // The server lives in its own database file and notifies on change.
  const serverEntities = useSyncExternalStore(
    simulator?.subscribe ?? neverChanges,
    simulator?.getEntitiesSnapshot ?? (() => NO_ENTITIES),
  );

  const syncNow = () => {
    haptics.selection();
    return engine.requestSync().catch(() => undefined);
  };

  return {
    now: services.now,
    status,
    settings,
    outbox,
    /** Null in demo mode, where the server runs inside the app and the knobs below apply. */
    serverUrl,
    serverEntities,
    syncNow,
    setSimulateOffline: (simulateOffline: boolean) => updateDemoSettings({ simulateOffline }),
    setLatencyMs: (latencyMs: number) => updateDemoSettings({ latencyMs }),
    setFailureRate: (failureRate: number) => updateDemoSettings({ failureRate }),
    retryFailed: (entryId?: string) => {
      db.transaction((tx) => retryFailed(tx, entryId));
      return syncNow();
    },
    /** Drops this device's version of a FAILED entry's entity and falls back to the server's. */
    discard: async (entryId: string): Promise<string | null> => {
      const result = await engine.discardFailed(entryId);
      if (!result.ok) {
        haptics.warning();
        return describeDiscardError(result.error);
      }
      haptics.success();
      void engine.requestSync().catch(() => undefined);
      return null;
    },
    /** Demo: another device edits this entity on the server; the next pull shows LWW. */
    simulateEditElsewhere: (entityType: SyncEntityType, entityId: string) => {
      simulator?.simulateForeignEdit(entityType, entityId);
      return syncNow();
    },
  };
}
