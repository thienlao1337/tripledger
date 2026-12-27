import { createChangeSource, type TableName } from '@/core/db/change-source';
import type { HapticsPort } from '@/core/platform/expo-platform';
import { createDemoSettingsStore, DEFAULT_DEMO_SETTINGS, DemoSettingsSchema } from '@/core/sync/demo-settings';
import { SyncEngine } from '@/core/sync/sync-engine';
import { createSyncStatusStore } from '@/core/sync/sync-status';
import { createManualTime, createTestClient, createTestServer, type ManualTime } from '@/core/sync/testing/harness';
import { createExpensesRepository } from '@/features/expenses/data/expenses-repository';
import { createTripsRepository } from '@/features/trips/data/trips-repository';

import type { AppServices } from '../services-context';

const ALL_TABLES: readonly TableName[] = [
  'trips',
  'participants',
  'expenses',
  'expense_splits',
  'sync_queue',
  'exchange_rates',
  'app_meta',
];

export type RecordingHaptics = HapticsPort & { readonly calls: string[] };

/**
 * The app's service graph for component tests: real repositories, real migrations on
 * in-memory SQLite, the real sync engine and simulated server; only time, ids, haptics
 * and the change feed are test doubles. better-sqlite3 has no update hook, so every
 * committed write and every sync run notifies all tables (coarser than the device, never staler).
 */
export function createTestServices(options: { time?: ManualTime } = {}) {
  const time = options.time ?? createManualTime();
  const server = createTestServer(time);
  const client = createTestClient({ deviceId: 'test-device', time, server });
  const changes = createChangeSource(queueMicrotask);
  const notifyAll = () => ALL_TABLES.forEach((table) => changes.notify(table));

  const calls: string[] = [];
  const haptics: RecordingHaptics = {
    calls,
    success: () => calls.push('success'),
    warning: () => calls.push('warning'),
    selection: () => calls.push('selection'),
  };

  const syncStatus = createSyncStatusStore();
  const demoSettings = createDemoSettingsStore(DEFAULT_DEMO_SETTINGS);
  const isOnline = () => syncStatus.getState().networkConnected && !demoSettings.getState().simulateOffline;
  const engine = new SyncEngine({
    db: client.db,
    remote: server.remote,
    now: () => time.value,
    deviceId: 'test-device',
    nextId: client.ctx.ids.next,
    isOnline,
    random: () => 1,
    setTimer: () => () => undefined,
    onEvent: (event) => {
      if (event.type === 'started') syncStatus.setState({ isSyncing: true });
      if (event.type === 'finished') {
        syncStatus.setState({ isSyncing: false, lastReport: event.report, lastError: event.report.error });
        notifyAll();
      }
    },
  });

  const ctx = { ...client.ctx, onCommitted: notifyAll };
  const services: AppServices = {
    db: client.db,
    deviceId: 'test-device',
    now: () => time.value,
    trips: createTripsRepository(ctx),
    expenses: createExpensesRepository(ctx),
    engine,
    simulator: server.remote,
    serverUrl: null,
    changes,
    haptics,
    syncStatus,
    demoSettings,
    isOnline,
    updateDemoSettings: (patch) =>
      demoSettings.setState(DemoSettingsSchema.parse({ ...demoSettings.getState(), ...patch }), true),
    start: () => () => engine.dispose(),
  };
  return { services, haptics, time, server, notifyAll, close: () => client.close() };
}
