import { HttpRemoteApi } from '@/core/sync/http-remote-api';
import type { EntitySnapshot, OutboundMutation } from '@/core/sync/contracts';
import { T0 } from '@/core/sync/testing/harness';

import { type RunningServer, startServer } from '../src/start';
import { createServerDatabase } from './test-database';

const noRates: typeof fetch = async () => new Response('offline in tests', { status: 503 });

/** The complete server on a free port: tests talk to it over real HTTP and WebSockets. */
export async function startTestServer(options: { now?: () => number; fetch?: typeof fetch } = {}) {
  const database = await createServerDatabase();
  const running: RunningServer = await startServer({
    database,
    config: { PORT: 0, WEB_DIR: 'does-not-exist', TRUST_PROXY: false },
    now: options.now ?? (() => T0),
    fetch: options.fetch ?? noRates,
  });
  const baseUrl = `http://127.0.0.1:${running.port}`;
  return {
    baseUrl,
    db: database.db,
    remoteFor: (deviceId: string, secret = secretOf(deviceId)) => new HttpRemoteApi({ baseUrl, deviceId, secret }),
    stop: () => running.stop(),
  };
}

export type TestSyncServer = Awaited<ReturnType<typeof startTestServer>>;

export const secretOf = (deviceId: string) => `${deviceId}-secret`.padEnd(40, 'x');

const stamp = (deviceId: string, updatedAt: number) => ({
  createdAt: T0 - 1_000,
  updatedAt,
  deletedAt: null,
  originDeviceId: deviceId,
});

export function trip(id: string, name = 'Porto', updatedAt = T0, deviceId = 'dev-a'): EntitySnapshot {
  return { entityType: 'TRIP', data: { id, name, baseCurrency: 'EUR', ...stamp(deviceId, updatedAt) } };
}

export function participant(
  id: string,
  tripId: string,
  displayName = 'Alice',
  updatedAt = T0,
  deviceId = 'dev-a',
): EntitySnapshot {
  return {
    entityType: 'PARTICIPANT',
    data: { id, tripId, displayName, kind: 'LOCAL', remoteUserRef: null, ...stamp(deviceId, updatedAt) },
  };
}

export function expense(id: string, tripId: string, payerId: string, updatedAt = T0): EntitySnapshot {
  return {
    entityType: 'EXPENSE',
    data: {
      id,
      tripId,
      payerId,
      kind: 'EXPENSE',
      description: 'Dinner',
      category: 'FOOD',
      amountMinor: 3000,
      currency: 'EUR',
      fxRate: '1',
      fxRateSource: 'IDENTITY',
      baseAmountMinor: 3000,
      splitMode: 'EQUAL',
      occurredOn: '2026-12-01',
      notes: null,
      splits: [{ id: `${id}-split`, participantId: payerId, inputValue: null, owedMinor: 3000, owedBaseMinor: 3000 }],
      ...stamp('dev-a', updatedAt),
    },
  };
}

let keys = 0;
export function mutation(snapshot: EntitySnapshot, overrides: Partial<OutboundMutation> = {}): OutboundMutation {
  return {
    idempotencyKey: `key-${++keys}`,
    operation: 'CREATE',
    snapshot,
    clientTimestamp: snapshot.data.updatedAt,
    deviceId: snapshot.data.originDeviceId,
    ...overrides,
  };
}
