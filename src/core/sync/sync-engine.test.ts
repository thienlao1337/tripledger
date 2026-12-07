import { eq } from 'drizzle-orm';

import { getMeta, META_KEYS } from '@/core/db/app-meta';
import { exchangeRates, expenses, participants, syncQueue, trips } from '@/core/db/schema';
import { listCachedRates } from '@/features/expenses/data/exchange-rates-repository';

import { BACKOFF_BASE_MS, MAX_RETRIES } from './backoff';
import { listEntries, markInFlight, queueCounts } from './outbox';
import { NO_FAULTS, SimulatedRemoteApi } from './simulated-remote/simulated-remote-api';
import { loadSnapshot } from './snapshots';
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
const clients: TestClient[] = [];

function client(
  deviceId: string,
  options: { time?: ManualTime; remote?: SimulatedRemoteApi; pullPageSize?: number } = {},
): TestClient {
  const c = createTestClient({ deviceId, time: options.time ?? time, server, ...options });
  clients.push(c);
  return c;
}

beforeEach(() => {
  time = createManualTime();
  server = createTestServer(time);
});
afterEach(() => {
  clients.splice(0).forEach((c) => c.close());
  server.database.close();
});

/** A trip with Alice (owner) and Bob, plus one €30 dinner split equally. */
function seedTrip(c: TestClient) {
  const { tripId, selfParticipantId: alice } = unwrap(
    c.trips.createTrip({ name: 'Porto', baseCurrency: 'EUR', ownerName: 'Alice' }),
  );
  const { participantId: bob } = unwrap(c.trips.addParticipant(tripId, 'Bob'));
  const { expenseId } = unwrap(
    c.expenses.createExpense(tripId, {
      description: 'Dinner',
      category: 'FOOD',
      amountMinor: 3000,
      currency: 'EUR',
      payerId: alice,
      occurredOn: '2026-05-01',
      split: { mode: 'EQUAL', participantIds: [alice, bob] },
    }),
  );
  return { tripId, alice, bob, expenseId };
}

const editDescription = (c: TestClient, expenseId: string, description: string) => {
  const current = c.expenses.getExpense(expenseId)!;
  return c.expenses.updateExpense(expenseId, {
    description,
    category: current.category,
    amountMinor: current.amountMinor,
    currency: current.currency,
    payerId: current.payerId,
    occurredOn: current.occurredOn,
    split: { mode: 'EQUAL', participantIds: current.splits.map((s) => s.participantId) },
  });
};

const allSyncStates = (c: TestClient) =>
  [
    ...c.db.select().from(trips).all(),
    ...c.db.select().from(participants).all(),
    ...c.db.select().from(expenses).all(),
  ].map((row) => row.syncState);

describe('SyncEngine: offline-first replication', () => {
  it('queues while offline, then flushes everything in order once connectivity returns', async () => {
    const a = client('dev-a');
    a.network.online = false;
    const { expenseId } = seedTrip(a);

    expect(await a.engine.requestSync()).toMatchObject({ outcome: 'OFFLINE', pushed: 0 });
    expect(queueCounts(a.db)).toMatchObject({ PENDING: 4 });

    a.network.online = true;
    const report = await a.engine.requestSync();

    expect(report).toMatchObject({ outcome: 'SYNCED', pushed: 4, rejected: 0 });
    expect(listEntries(a.db)).toEqual([]);
    expect(allSyncStates(a).every((s) => s === 'SYNCED')).toBe(true);
    expect(a.db.select().from(expenses).where(eq(expenses.id, expenseId)).get()?.serverUpdatedAt).toBe(time.value);
    // Parents reached the server before children (no MISSING_PARENT rejections).
    expect(
      server.remote
        .getEntitiesSnapshot()
        .toReversed()
        .map((e) => e.entityType),
    ).toEqual(['TRIP', 'PARTICIPANT', 'PARTICIPANT', 'EXPENSE']);
  });

  it('picks up writes made while a sync is in flight (single-flight + rerun)', async () => {
    let a!: TestClient;
    let ids!: ReturnType<typeof seedTrip>;
    let injected = false;
    const remote = new SimulatedRemoteApi({
      db: server.database.db,
      now: () => time.value,
      faults: () => ({ ...NO_FAULTS, latencyMs: 1 }),
      sleep: async () => {
        if (injected) return;
        injected = true;
        // The user adds an expense while the first request is on the wire, and the
        // write hook synchronously asks for another sync (re-entrancy).
        unwrap(
          a.expenses.createExpense(ids.tripId, {
            description: 'Late snack',
            category: 'FOOD',
            amountMinor: 500,
            currency: 'EUR',
            payerId: ids.bob,
            occurredOn: '2026-05-01',
            split: { mode: 'EQUAL', participantIds: [ids.alice, ids.bob] },
          }),
        );
        void a.engine.requestSync();
      },
    });
    a = client('dev-a', { remote });
    ids = seedTrip(a);

    const report = await a.engine.requestSync();

    expect(report).toMatchObject({ outcome: 'SYNCED', rejected: 0 });
    expect(listEntries(a.db)).toEqual([]);
    expect(remote.getEntitiesSnapshot().filter((e) => e.entityType === 'EXPENSE')).toHaveLength(2);
  });

  it('pulls changes from other devices in pages and remembers the cursor', async () => {
    const a = client('dev-a');
    seedTrip(a);
    for (let i = 0; i < 4; i++)
      unwrap(a.trips.createTrip({ name: `Trip ${i}`, baseCurrency: 'USD', ownerName: 'Alice' }));
    await a.engine.requestSync();

    const b = client('dev-b', { pullPageSize: 3 });
    const report = await b.engine.requestSync();

    expect(report).toMatchObject({ outcome: 'SYNCED', pulled: 12 });
    expect(b.trips.listTrips()).toHaveLength(5);
    expect(getMeta(b.db, META_KEYS.pullCursor)).toBe('12');
    expect(await b.engine.requestSync()).toMatchObject({ pulled: 0 });
  });

  it('refreshes exchange rates after a successful sync', async () => {
    const a = client('dev-a');
    await a.engine.requestSync();
    const usd = listCachedRates(a.db).find((r) => r.quoteCurrency === 'USD');
    expect(usd).toMatchObject({ rate: '0.9180', fetchedAt: time.value });
    expect(a.db.select().from(exchangeRates).where(eq(exchangeRates.quoteCurrency, 'USD')).get()?.origin).toBe(
      'REMOTE',
    );
  });
});

describe('SyncEngine: failures, backoff and recovery', () => {
  it('backs off exponentially on transient errors without reordering the queue', async () => {
    const a = client('dev-a');
    seedTrip(a);
    server.faults.current = { ...NO_FAULTS, failureRate: 1 };

    const first = await a.engine.requestSync();
    expect(first).toMatchObject({ outcome: 'RETRY_SCHEDULED', pushed: 0, nextAttemptAt: time.value + BACKOFF_BASE_MS });
    expect(listEntries(a.db)[0]).toMatchObject({
      status: 'PENDING',
      retryCount: 1,
      lastError: expect.stringContaining('503'),
    });
    expect(a.timers.at(-1)?.at).toBe(time.value + BACKOFF_BASE_MS);

    // Before the deadline the head blocks the queue: no request is even attempted.
    expect(await a.engine.requestSync()).toMatchObject({
      outcome: 'RETRY_SCHEDULED',
      nextAttemptAt: time.value + BACKOFF_BASE_MS,
    });

    time.advance(BACKOFF_BASE_MS);
    expect(await a.engine.requestSync()).toMatchObject({ nextAttemptAt: time.value + 2 * BACKOFF_BASE_MS });
    time.advance(2 * BACKOFF_BASE_MS);
    expect(await a.engine.requestSync()).toMatchObject({ nextAttemptAt: time.value + 4 * BACKOFF_BASE_MS });

    server.faults.current = NO_FAULTS;
    time.advance(4 * BACKOFF_BASE_MS);
    expect(await a.engine.requestSync()).toMatchObject({ outcome: 'SYNCED', pushed: 4 });
  });

  it('parks an entry as FAILED after MAX_RETRIES and lets the inspector retry it', async () => {
    const a = client('dev-a');
    unwrap(a.trips.createTrip({ name: 'Solo', baseCurrency: 'EUR', ownerName: 'Me' }));
    const [tripEntry] = listEntries(a.db);
    server.faults.current = { ...NO_FAULTS, failureRate: 1 };

    for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
      await a.engine.requestSync();
      time.advance(60_000);
    }
    expect(listEntries(a.db).find((e) => e.id === tripEntry!.id)).toMatchObject({
      status: 'FAILED',
      retryCount: MAX_RETRIES,
      lastError: expect.stringContaining(`Gave up after ${MAX_RETRIES} attempts`),
    });

    server.faults.current = NO_FAULTS;
    a.db.transaction((tx) => tx.update(syncQueue).set({ status: 'PENDING', retryCount: 0, nextAttemptAt: 0 }).run());
    expect(await a.engine.requestSync()).toMatchObject({ outcome: 'SYNCED' });
    expect(listEntries(a.db)).toEqual([]);
  });

  it('is exactly-once across a crash between "server applied" and "client acknowledged"', async () => {
    const a = client('dev-a');
    unwrap(a.trips.createTrip({ name: 'Crashy', baseCurrency: 'EUR', ownerName: 'Me' }));
    const [entry] = listEntries(a.db);

    // The request reached the server, then the app was killed before handling the response.
    markInFlight(a.db, entry!.id);
    await server.remote.push({
      idempotencyKey: entry!.id,
      operation: entry!.operation,
      snapshot: loadSnapshot(a.db, entry!.entityType, entry!.entityId)!,
      clientTimestamp: entry!.clientTimestamp,
      deviceId: 'dev-a',
    });
    const seqAfterFirstApply = server.remote.getEntitiesSnapshot()[0]!.serverSeq;

    // Next launch.
    expect(a.engine.recover()).toBe(1);
    const report = await a.engine.requestSync();

    expect(report.outcome).toBe('SYNCED');
    expect(listEntries(a.db).filter((e) => e.entityType === 'TRIP')).toEqual([]);
    // Answered from the idempotency log: the server did not apply it a second time.
    expect(server.remote.getEntitiesSnapshot().find((e) => e.entityType === 'TRIP')!.serverSeq).toBe(
      seqAfterFirstApply,
    );
  });

  it('marks corrupt payloads FAILED and keeps flushing the rest', async () => {
    const a = client('dev-a');
    seedTrip(a);
    const expenseEntry = listEntries(a.db).find((e) => e.entityType === 'EXPENSE')!;
    a.db
      .update(syncQueue)
      .set({ payload: { nonsense: true } })
      .where(eq(syncQueue.id, expenseEntry.id))
      .run();

    const report = await a.engine.requestSync();

    expect(report).toMatchObject({ outcome: 'SYNCED', pushed: 3, rejected: 1 });
    expect(listEntries(a.db)).toMatchObject([
      { id: expenseEntry.id, status: 'FAILED', lastError: expect.stringContaining('Corrupt payload') },
    ]);
  });

  it('parks children whose parent was never accepted (MISSING_PARENT) instead of retrying forever', async () => {
    const a = client('dev-a');
    seedTrip(a);
    const tripEntry = listEntries(a.db).find((e) => e.entityType === 'TRIP')!;
    a.db.update(syncQueue).set({ status: 'FAILED' }).where(eq(syncQueue.id, tripEntry.id)).run();

    const report = await a.engine.requestSync();

    expect(report.rejected).toBe(3);
    expect(listEntries(a.db).map((e) => [e.entityType, e.status, e.lastError?.split(':')[0]])).toEqual([
      ['TRIP', 'FAILED', undefined],
      ['PARTICIPANT', 'FAILED', 'MISSING_PARENT'],
      ['PARTICIPANT', 'FAILED', 'MISSING_PARENT'],
      ['EXPENSE', 'FAILED', 'MISSING_PARENT'],
    ]);
  });
});

describe('SyncEngine: conflict resolution (LWW)', () => {
  it('a newer edit from another device beats an older local offline edit (push answered STALE)', async () => {
    const a = client('dev-a');
    const { expenseId } = seedTrip(a);
    await a.engine.requestSync();

    a.network.online = false;
    time.advance(1_000);
    unwrap(editDescription(a, expenseId, 'Dinner (my offline edit)'));
    time.advance(1_000);
    server.remote.simulateForeignEdit('EXPENSE', expenseId);

    a.network.online = true;
    const report = await a.engine.requestSync();

    expect(report.outcome).toBe('SYNCED');
    expect(a.expenses.getExpense(expenseId)).toMatchObject({
      description: 'Dinner (edited elsewhere)',
      originDeviceId: 'sim-other-device',
    });
    expect(listEntries(a.db)).toEqual([]);
    expect(a.expenses.listExpenses(a.expenses.getExpense(expenseId)!.tripId)[0]?.syncState).toBe('SYNCED');
  });

  it('a newer local edit beats an older edit from another device (push APPLIED)', async () => {
    const a = client('dev-a');
    const { expenseId } = seedTrip(a);
    await a.engine.requestSync();

    time.advance(1_000);
    server.remote.simulateForeignEdit('EXPENSE', expenseId);
    time.advance(1_000);
    unwrap(editDescription(a, expenseId, 'Dinner (mine, later)'));
    await a.engine.requestSync();

    expect(a.expenses.getExpense(expenseId)?.description).toBe('Dinner (mine, later)');
    const onServer = server.remote.getEntitiesSnapshot().find((e) => e.entityId === expenseId);
    expect(onServer?.originDeviceId).toBe('dev-a');
  });

  it('delete wins over a concurrent, later edit', async () => {
    const a = client('dev-a');
    const { expenseId } = seedTrip(a);
    await a.engine.requestSync();

    time.advance(1_000);
    unwrap(a.expenses.deleteExpense(expenseId));
    time.advance(1_000);
    server.remote.simulateForeignEdit('EXPENSE', expenseId);
    await a.engine.requestSync();

    expect(a.expenses.getExpense(expenseId)).toBeNull();
    expect(server.remote.getEntitiesSnapshot().find((e) => e.entityId === expenseId)?.deleted).toBe(true);
  });

  it('clamps a client clock that runs far ahead, and the client adopts server time', async () => {
    const skewed = createManualTime(time.value + 60 * 60 * 1000); // one hour fast
    const a = client('dev-a', { time: skewed });
    const { tripId } = unwrap(a.trips.createTrip({ name: 'Skewed', baseCurrency: 'EUR', ownerName: 'Me' }));

    await a.engine.requestSync();

    expect(a.trips.getTrip(tripId)?.updatedAt).toBe(time.value);
    expect(listEntries(a.db)).toEqual([]);
  });

  it('two devices editing offline converge to identical state', async () => {
    const a = client('dev-a');
    const { tripId, alice, bob, expenseId } = seedTrip(a);
    await a.engine.requestSync();
    const b = client('dev-b');
    await b.engine.requestSync();

    a.network.online = false;
    b.network.online = false;
    time.advance(1_000);
    unwrap(editDescription(a, expenseId, 'Dinner (A)'));
    unwrap(a.trips.addParticipant(tripId, 'Carol'));
    time.advance(1_000);
    unwrap(editDescription(b, expenseId, 'Dinner (B)')); // later: should win everywhere
    unwrap(b.trips.renameTrip(tripId, 'Porto & Lisbon'));
    unwrap(
      b.expenses.createExpense(tripId, {
        description: 'Tram',
        category: 'TRANSPORT',
        amountMinor: 600,
        currency: 'EUR',
        payerId: bob,
        occurredOn: '2026-05-02',
        split: { mode: 'EQUAL', participantIds: [alice, bob] },
      }),
    );

    a.network.online = true;
    b.network.online = true;
    await a.engine.requestSync();
    await b.engine.requestSync();
    await a.engine.requestSync();

    const ids = (c: TestClient) =>
      [
        ...c.db
          .select()
          .from(trips)
          .all()
          .map((r) => ['TRIP', r.id] as const),
        ...c.db
          .select()
          .from(participants)
          .all()
          .map((r) => ['PARTICIPANT', r.id] as const),
        ...c.db
          .select()
          .from(expenses)
          .all()
          .map((r) => ['EXPENSE', r.id] as const),
      ].sort(([, x], [, y]) => (x < y ? -1 : 1));
    const state = (c: TestClient) => ids(c).map(([type, id]) => loadSnapshot(c.db, type, id));

    expect(state(a)).toEqual(state(b));
    expect(a.expenses.getExpense(expenseId)?.description).toBe('Dinner (B)');
    expect(a.trips.getTrip(tripId)?.name).toBe('Porto & Lisbon');
    expect(
      a.trips
        .listParticipants(tripId)
        .map((p) => p.displayName)
        .sort(),
    ).toEqual(['Alice', 'Bob', 'Carol']);
    expect([...allSyncStates(a), ...allSyncStates(b)].every((s) => s === 'SYNCED')).toBe(true);
  });
});
