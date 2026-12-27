import { drizzle } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

import { getMeta, META_KEYS } from '@/core/db/app-meta';
import { createChangeSource } from '@/core/db/change-source';
import { DATABASE_NAME, getAppDatabase } from '@/core/db/client';
import { connectExpoChangeListener } from '@/core/db/expo-change-listener';
import * as schema from '@/core/db/schema';
import { createMonotonicClock } from '@/core/platform/clock';
import { expoIdGenerator } from '@/core/platform/expo-ids';
import { expoHaptics, networkMonitor, onForeground } from '@/core/platform/expo-platform';
import {
  createDemoSettingsStore,
  DemoSettingsSchema,
  loadDemoSettings,
  saveDemoSettings,
} from '@/core/sync/demo-settings';
import { HttpRemoteApi } from '@/core/sync/http-remote-api';
import { LiveConnection } from '@/core/sync/live-connection';
import { SimulatedRemoteApi } from '@/core/sync/simulated-remote/simulated-remote-api';
import { SyncEngine, type SyncEvent } from '@/core/sync/sync-engine';
import { createSyncStatusStore } from '@/core/sync/sync-status';
import { seedBundledRates } from '@/features/expenses/data/exchange-rates-repository';
import { createExpensesRepository } from '@/features/expenses/data/expenses-repository';
import { listPendingInvites, resolvePendingInvites } from '@/features/invites/data/pending-invites-repository';
import { createTripsRepository } from '@/features/trips/data/trips-repository';

import { getOrCreateDeviceId, getOrCreateDeviceSecret, readClockFloor } from './bootstrap-helpers';
import { resolveServerUrl } from './server-url';
import type { AppServices } from './services-context';

/** The simulated server's own database file: never shares a connection with the client. */
export const REMOTE_SIM_DATABASE_NAME = 'tripledger-remote-sim.db';

/** Coalesces bursts of local writes into one sync request. */
const WRITE_SYNC_DEBOUNCE_MS = 300;

/**
 * Composition root: the only place that knows concrete implementations. Everything
 * below it receives interfaces, which is what makes the whole stack testable in Node.
 * Must run after migrations (see DatabaseGate).
 */
export function createAppServices(): AppServices {
  const db = getAppDatabase();
  const deviceId = getOrCreateDeviceId(db, expoIdGenerator);
  seedBundledRates(db);

  const changes = createChangeSource();
  const lastSyncedAt = Number(getMeta(db, META_KEYS.lastSyncedAt)) || null;
  const syncStatus = createSyncStatusStore({ lastSyncedAt });
  const demoSettings = createDemoSettingsStore(loadDemoSettings(db));
  const isOnline = () => syncStatus.getState().networkConnected && !demoSettings.getState().simulateOffline;

  // One switch between demo mode (a server inside the app) and a real server.
  const serverUrl = resolveServerUrl(process.env.EXPO_PUBLIC_API_URL);
  const simulator =
    serverUrl === null
      ? new SimulatedRemoteApi({
          db: drizzle(openDatabaseSync(REMOTE_SIM_DATABASE_NAME), { schema }),
          now: Date.now,
          // Offline is enforced by the engine (isOnline); the server only simulates latency and 503s.
          faults: () => ({
            offline: false,
            latencyMs: demoSettings.getState().latencyMs,
            failureRate: demoSettings.getState().failureRate,
          }),
        })
      : null;
  const http =
    serverUrl === null
      ? null
      : new HttpRemoteApi({ baseUrl: serverUrl, deviceId, secret: getOrCreateDeviceSecret(db, expoIdGenerator) });
  const remote = simulator ?? http;
  if (!remote) throw new Error('No server configured'); // unreachable: one of the two always exists

  const onEvent = (event: SyncEvent) => {
    switch (event.type) {
      case 'started':
        syncStatus.setState({ isSyncing: true });
        return;
      case 'finished': {
        const { report } = event;
        const synced = report.outcome === 'SYNCED';
        syncStatus.setState((s) => ({
          isSyncing: false,
          lastReport: report,
          lastError: report.error,
          lastSyncedAt: synced ? Date.now() : s.lastSyncedAt,
        }));
        if (synced && report.pushed > 0) expoHaptics.success();
        // A pull may have brought the trip of an invite opened earlier (e.g. offline).
        if (report.pulled > 0 && resolvePendingInvites(db, trips).length > 0) expoHaptics.success();
        return;
      }
      case 'crashed':
        syncStatus.setState({ isSyncing: false, lastError: event.error });
        return;
    }
  };

  const engine = new SyncEngine({
    db,
    remote,
    now: Date.now,
    deviceId,
    nextId: () => expoIdGenerator.next(),
    pendingJoins: () => [...new Set(listPendingInvites(db).map((invite) => invite.tripId))],
    isOnline,
    onEvent,
  });
  const sync = () => void engine.requestSync().catch(() => undefined);

  const live =
    http && serverUrl
      ? new LiveConnection({
          url: `${serverUrl.replace(/^http/, 'ws')}/v1/live`,
          token: http.token,
          onChange: sync,
        })
      : null;
  /** Another device's changes arrive by push while online; every other trigger is a plain sync. */
  const goOnline = () => {
    sync();
    live?.open();
  };

  let debounce: ReturnType<typeof setTimeout> | null = null;
  const scheduleSync = () => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(sync, WRITE_SYNC_DEBOUNCE_MS);
  };

  const repositoryContext = {
    db,
    ids: expoIdGenerator,
    clock: createMonotonicClock(Date.now, readClockFloor(db)),
    wallClock: Date.now,
    deviceId,
    onCommitted: scheduleSync,
  };

  const trips = createTripsRepository(repositoryContext);

  return {
    db,
    deviceId,
    now: Date.now,
    trips,
    expenses: createExpensesRepository(repositoryContext),
    engine,
    simulator,
    serverUrl,
    changes,
    haptics: expoHaptics,
    syncStatus,
    demoSettings,
    isOnline,
    updateDemoSettings(patch) {
      const wasOnline = isOnline();
      const next = DemoSettingsSchema.parse({ ...demoSettings.getState(), ...patch });
      demoSettings.setState(next, true);
      saveDemoSettings(db, next);
      if (!wasOnline && isOnline()) goOnline();
      if (wasOnline && !isOnline()) live?.close();
    },
    start() {
      engine.recover();
      resolvePendingInvites(db, trips);
      const stops = [
        connectExpoChangeListener(changes, DATABASE_NAME),
        networkMonitor.subscribe((connected) => {
          const wasOnline = isOnline();
          syncStatus.setState({ networkConnected: connected });
          if (!wasOnline && isOnline()) goOnline();
          if (wasOnline && !isOnline()) live?.close();
        }),
        onForeground(() => (isOnline() ? goOnline() : undefined)),
      ];
      if (isOnline()) goOnline();
      return () => {
        stops.forEach((stop) => stop());
        if (debounce) clearTimeout(debounce);
        live?.close();
        engine.dispose();
      };
    },
  };
}
