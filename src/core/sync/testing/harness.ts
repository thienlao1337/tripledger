import type { RepositoryContext } from '@/core/db/repository-context';
import { createTestDatabase, type TestDatabase } from '@/core/db/testing/create-test-database';
import { createMonotonicClock } from '@/core/platform/clock';
import { createSequentialIds } from '@/core/platform/ids';
import { seedBundledRates } from '@/features/expenses/data/exchange-rates-repository';
import { createExpensesRepository } from '@/features/expenses/data/expenses-repository';
import { createTripsRepository } from '@/features/trips/data/trips-repository';

import type { RemoteApi } from '../contracts';
import { type FaultSettings, NO_FAULTS, SimulatedRemoteApi } from '../simulated-remote/simulated-remote-api';
import { SyncEngine } from '../sync-engine';

/**
 * Test-only wiring that mirrors the app's composition root, with every source of
 * non-determinism (time, ids, randomness, timers, network) under the test's control.
 */

/** 2026-12-07 12:00 UTC: one week after the bundled exchange-rate snapshot. */
export const T0 = Date.UTC(2026, 11, 7, 12);

export type ManualTime = { value: number; advance(ms: number): void };

export function createManualTime(start = T0): ManualTime {
  const time = {
    value: start,
    advance(ms: number) {
      time.value += ms;
    },
  };
  return time;
}

export type TestServer = { remote: SimulatedRemoteApi; database: TestDatabase; faults: { current: FaultSettings } };

export function createTestServer(time: ManualTime): TestServer {
  const database = createTestDatabase();
  const faults = { current: NO_FAULTS };
  const remote = new SimulatedRemoteApi({
    db: database.db,
    now: () => time.value,
    faults: () => faults.current,
    random: () => 0, // a configured failure rate > 0 then always fails: deterministic
    sleep: async () => undefined,
  });
  return { remote, database, faults };
}

export type TestClient = ReturnType<typeof createTestClient>;

export function createTestClient(options: {
  deviceId: string;
  time: ManualTime;
  server?: TestServer;
  /** Overrides `server.remote`, e.g. a server with custom fault hooks. */
  remote?: RemoteApi;
  pullPageSize?: number;
  pendingJoins?: () => readonly string[];
  /** Reuses another client's database: the same phone after an app restart. */
  database?: TestDatabase;
}) {
  const database = options.database ?? createTestDatabase();
  seedBundledRates(database.db);
  const network = { online: true };
  const timers: { at: number; run: () => void }[] = [];
  const ctx: RepositoryContext = {
    db: database.db,
    ids: createSequentialIds(options.deviceId),
    clock: createMonotonicClock(() => options.time.value),
    wallClock: () => options.time.value,
    deviceId: options.deviceId,
  };
  const remote = options.remote ?? options.server?.remote;
  const engine = remote
    ? new SyncEngine({
        db: database.db,
        remote,
        ...(options.pullPageSize === undefined ? {} : { pullPageSize: options.pullPageSize }),
        now: () => options.time.value,
        deviceId: options.deviceId,
        nextId: ctx.ids.next,
        ...(options.pendingJoins === undefined ? {} : { pendingJoins: options.pendingJoins }),
        isOnline: () => network.online,
        random: () => 1, // upper bound of the jitter: deterministic backoff
        setTimer: (run, ms) => {
          const timer = { at: options.time.value + ms, run };
          timers.push(timer);
          return () => timers.splice(timers.indexOf(timer), 1);
        },
      })
    : null;
  return {
    ...database,
    ctx,
    network,
    timers,
    trips: createTripsRepository(ctx),
    expenses: createExpensesRepository(ctx),
    get engine(): SyncEngine {
      if (!engine) throw new Error('client created without a server');
      return engine;
    },
  };
}

/** Unwraps an Ok result or fails the test with the error payload. */
export function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(`Expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
}
