import { eq } from 'drizzle-orm';

import { expenses, expenseSplits, participants, syncQueue, trips } from '@/core/db/schema';

import type { RemoteApi } from './contracts';
import { listEntries } from './outbox';
import {
  createManualTime,
  createTestClient,
  createTestServer,
  type ManualTime,
  type TestClient,
  type TestServer,
  unwrap,
} from './testing/harness';

let time: ManualTime;
let server: TestServer;
let a: TestClient;

beforeEach(() => {
  time = createManualTime();
  server = createTestServer(time);
  a = createTestClient({ deviceId: 'dev-a', time, server });
});
afterEach(() => {
  a.close();
  server.database.close();
});

function seedTrip(c: TestClient) {
  const { tripId, selfParticipantId: alice } = unwrap(
    c.trips.createTrip({ name: 'Porto', baseCurrency: 'EUR', ownerName: 'Alice' }),
  );
  const { participantId: bob } = unwrap(c.trips.addParticipant(tripId, 'Bob'));
  const { expenseId } = addDinner(c, tripId, alice, [alice, bob]);
  return { tripId, alice, bob, expenseId };
}

function addDinner(c: TestClient, tripId: string, payerId: string, people: string[], description = 'Dinner') {
  return unwrap(
    c.expenses.createExpense(tripId, {
      description,
      category: 'FOOD',
      amountMinor: 3000,
      currency: 'EUR',
      payerId,
      occurredOn: '2026-05-01',
      split: { mode: 'EQUAL', participantIds: people },
    }),
  );
}

/** Parks every queued entry of an entity as FAILED, as a permanent rejection would. */
function fail(c: TestClient, entityId: string): string {
  c.db.update(syncQueue).set({ status: 'FAILED', lastError: 'test' }).where(eq(syncQueue.entityId, entityId)).run();
  const entry = listEntries(c.db).find((e) => e.entityId === entityId);
  if (!entry) throw new Error(`no entry for ${entityId}`);
  return entry.id;
}

/** row.sync_state = 'PENDING' ⇔ an outbox entry exists, for every replicated row. */
function expectInvariant(c: TestClient) {
  const queued = new Set(listEntries(c.db).map((e) => e.entityId));
  const rows = [
    ...c.db.select().from(trips).all(),
    ...c.db.select().from(participants).all(),
    ...c.db.select().from(expenses).all(),
  ];
  for (const row of rows) expect([row.id, row.syncState]).toEqual([row.id, queued.has(row.id) ? 'PENDING' : 'SYNCED']);
  for (const id of queued) expect(rows.some((row) => row.id === id)).toBe(true);
}

describe('Discard a FAILED outbox entry', () => {
  it('restores the server copy when the server has the entity', async () => {
    const { expenseId } = seedTrip(a);
    await a.engine.requestSync();
    const current = a.expenses.getExpense(expenseId)!;
    unwrap(
      a.expenses.updateExpense(expenseId, {
        description: 'Dinner (typo)',
        category: current.category,
        amountMinor: 4500,
        currency: current.currency,
        payerId: current.payerId,
        occurredOn: current.occurredOn,
        split: { mode: 'EQUAL', participantIds: current.splits.map((s) => s.participantId) },
      }),
    );
    const entryId = fail(a, expenseId);

    expect(await a.engine.discardFailed(entryId)).toEqual({ ok: true, value: 'RESTORED' });

    expect(a.expenses.getExpense(expenseId)).toMatchObject({ description: 'Dinner', amountMinor: 3000 });
    expect(listEntries(a.db)).toEqual([]);
    expectInvariant(a);
  });

  it('deletes an expense the server never received, splits included', async () => {
    const { tripId, alice, bob } = seedTrip(a);
    await a.engine.requestSync();
    const { expenseId } = addDinner(a, tripId, alice, [alice, bob], 'Taxi');
    const entryId = fail(a, expenseId);

    expect(await a.engine.discardFailed(entryId)).toEqual({ ok: true, value: 'REMOVED' });

    expect(a.expenses.getExpense(expenseId)).toBeNull();
    expect(a.db.select().from(expenseSplits).where(eq(expenseSplits.expenseId, expenseId)).all()).toEqual([]);
    expectInvariant(a);
  });

  it('deletes a never-synced trip together with everything in it', async () => {
    const { tripId } = seedTrip(a);
    const tripEntry = fail(a, tripId);
    await a.engine.requestSync(); // children are parked as MISSING_PARENT
    expect(listEntries(a.db).every((e) => e.status === 'FAILED')).toBe(true);

    expect(await a.engine.discardFailed(tripEntry)).toEqual({ ok: true, value: 'REMOVED' });

    expect(a.db.select().from(trips).all()).toEqual([]);
    expect(a.db.select().from(participants).all()).toEqual([]);
    expect(a.db.select().from(expenses).all()).toEqual([]);
    expect(listEntries(a.db)).toEqual([]);
  });

  it('refuses to delete a participant an expense still uses, until that expense is discarded', async () => {
    const { tripId, alice } = seedTrip(a);
    await a.engine.requestSync();
    const { participantId: carol } = unwrap(a.trips.addParticipant(tripId, 'Carol'));
    const { expenseId } = addDinner(a, tripId, carol, [alice, carol], 'Museum');
    const carolEntry = fail(a, carol);
    const expenseEntry = fail(a, expenseId);

    expect(await a.engine.discardFailed(carolEntry)).toEqual({ ok: false, error: { code: 'IN_USE', expenseCount: 1 } });
    expect(a.db.select().from(participants).where(eq(participants.id, carol)).get()).toBeDefined();
    expectInvariant(a);

    expect((await a.engine.discardFailed(expenseEntry)).ok).toBe(true);
    expect(await a.engine.discardFailed(carolEntry)).toEqual({ ok: true, value: 'REMOVED' });
    expect(listEntries(a.db)).toEqual([]);
    expectInvariant(a);
  });

  it('needs the server: refuses offline and on a network error, changing nothing', async () => {
    const { tripId } = seedTrip(a);
    const entryId = fail(a, tripId);

    a.network.online = false;
    expect(await a.engine.discardFailed(entryId)).toEqual({ ok: false, error: { code: 'OFFLINE' } });

    a.network.online = true;
    server.faults.current = { offline: false, latencyMs: 0, failureRate: 1 };
    expect(await a.engine.discardFailed(entryId)).toMatchObject({ ok: false, error: { code: 'UNAVAILABLE' } });

    expect(a.db.select().from(trips).all()).toHaveLength(1);
    expect(listEntries(a.db).find((e) => e.id === entryId)).toMatchObject({ status: 'FAILED' });
  });

  it('only discards FAILED entries', async () => {
    const { tripId } = seedTrip(a);
    const pending = listEntries(a.db).find((e) => e.entityId === tripId)!;

    expect(await a.engine.discardFailed(pending.id)).toEqual({ ok: false, error: { code: 'NOT_FAILED' } });
    expect(await a.engine.discardFailed('missing')).toEqual({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('never interleaves with a sync: a newer version pulled meanwhile is not overwritten by a stale copy', async () => {
    // A server whose fetchEntity answers, then stalls before returning (a slow network).
    let release!: () => void;
    const stalled = new Promise<void>((resolve) => (release = resolve));
    const slow: RemoteApi = {
      connect: () => server.remote.connect(),
      joinTrip: (id) => server.remote.joinTrip(id),
      push: (m) => server.remote.push(m),
      pull: (cursor, limit) => server.remote.pull(cursor, limit),
      fetchRates: () => server.remote.fetchRates(),
      fetchEntity: async (type, id) => {
        const copy = await server.remote.fetchEntity(type, id);
        await stalled;
        return copy;
      },
    };
    const b = createTestClient({ deviceId: 'dev-b', time, server, remote: slow });
    try {
      const { tripId } = seedTrip(b);
      await b.engine.requestSync();
      unwrap(b.trips.renameTrip(tripId, 'Porto (typo)'));
      const entryId = fail(b, tripId);

      const discard = b.engine.discardFailed(entryId); // fetches the server copy "Porto", then stalls
      await Promise.resolve();
      time.advance(1000);
      server.remote.simulateForeignEdit('TRIP', tripId); // another device: "Porto (edited elsewhere)"
      const sync = b.engine.requestSync();
      setTimeout(release, 0); // a sync that does not wait would have pulled by now

      await Promise.all([discard, sync]);
      const serverName = (await server.remote.fetchEntity('TRIP', tripId))?.snapshot.data;
      expect(b.trips.getTrip(tripId)?.name).toBe('Porto (edited elsewhere)');
      expect(serverName).toMatchObject({ name: 'Porto (edited elsewhere)' });
      expectInvariant(b);
    } finally {
      b.close();
    }
  });
});
