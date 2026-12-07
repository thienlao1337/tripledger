import { eq } from 'drizzle-orm';

import { participants } from '@/core/db/schema';
import { listEntries } from '@/core/sync/outbox';
import {
  createManualTime,
  createTestClient,
  createTestServer,
  type ManualTime,
  type TestClient,
  type TestServer,
  unwrap,
} from '@/core/sync/testing/harness';
import { computeBalances } from '@/features/settlements/domain/balances';

let time: ManualTime;
let server: TestServer;
let a: TestClient;
let b: TestClient;

beforeEach(() => {
  time = createManualTime();
  server = createTestServer(time);
  a = createTestClient({ deviceId: 'dev-a', time, server });
  b = createTestClient({ deviceId: 'dev-b', time, server });
});
afterEach(() => {
  a.close();
  b.close();
  server.database.close();
});

const expense = (payerId: string, participantIds: string[], amountMinor: number, description = 'Dinner') => ({
  description,
  category: 'FOOD',
  amountMinor,
  currency: 'EUR',
  payerId,
  occurredOn: '2026-05-01',
  split: { mode: 'EQUAL', participantIds },
});

const balances = (c: TestClient, tripId: string) =>
  new Map(
    computeBalances(
      c.trips.listParticipants(tripId).map((p) => p.id),
      c.expenses.getLedger(tripId),
    ).map((x) => [x.participantId, x.netMinor]),
  );

const named = (c: TestClient, tripId: string, name: string) =>
  c.trips.listParticipants(tripId).filter((p) => p.displayName === name);

describe('merging duplicate participants', () => {
  it('two devices add "Dana" offline; merging keeps every cent and both devices converge', async () => {
    const { tripId, selfParticipantId: alice } = unwrap(
      a.trips.createTrip({ name: 'Lviv', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );
    await a.engine.requestSync();
    await b.engine.requestSync();

    // Offline on both devices: each adds Dana and an expense with her.
    const danaA = unwrap(a.trips.addParticipant(tripId, 'Dana')).participantId;
    unwrap(a.expenses.createExpense(tripId, expense(alice, [alice, danaA], 3000)));
    const danaB = unwrap(b.trips.addParticipant(tripId, 'Dana')).participantId;
    unwrap(b.expenses.createExpense(tripId, expense(danaB, [alice, danaB], 1001, 'Taxi')));
    for (const c of [a, b, a]) await c.engine.requestSync();
    expect(named(a, tripId, 'Dana')).toHaveLength(2);

    // A later expense mentions both Danas; and one "repaid" the other.
    unwrap(a.expenses.createExpense(tripId, expense(alice, [alice, danaA, danaB], 900, 'Museum')));
    unwrap(
      a.expenses.recordSettlement(tripId, {
        fromParticipantId: danaB,
        toParticipantId: danaA,
        amountMinor: 500,
        occurredOn: '2026-05-02',
      }),
    );
    const before = balances(a, tripId);

    expect(unwrap(a.expenses.mergeParticipants(danaA, danaB))).toEqual({ rewritten: 2, dropped: 1 });

    const after = balances(a, tripId);
    expect(after.get(danaA)).toBe((before.get(danaA) ?? 0) + (before.get(danaB) ?? 0));
    expect(after.get(alice)).toBe(before.get(alice));
    expect(named(a, tripId, 'Dana').map((p) => p.id)).toEqual([danaA]);

    // Everything replicates: device B ends with the same people and the same balances.
    await a.engine.requestSync();
    await b.engine.requestSync();
    expect(listEntries(a.db)).toEqual([]);
    expect(named(b, tripId, 'Dana').map((p) => p.id)).toEqual([danaA]);
    expect(balances(b, tripId)).toEqual(after);
  });

  it('refuses nonsense and writes nothing', () => {
    const { tripId, selfParticipantId: alice } = unwrap(
      a.trips.createTrip({ name: 'Lviv', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );
    const other = unwrap(a.trips.createTrip({ name: 'Rome', baseCurrency: 'EUR', ownerName: 'Ann' }));
    const queued = listEntries(a.db).length;

    expect(a.expenses.mergeParticipants(alice, alice)).toEqual({ ok: false, error: { code: 'SAME_PERSON' } });
    expect(a.expenses.mergeParticipants(alice, 'nobody')).toEqual({
      ok: false,
      error: { code: 'PARTICIPANT_NOT_FOUND' },
    });
    expect(a.expenses.mergeParticipants(alice, other.selfParticipantId)).toEqual({
      ok: false,
      error: { code: 'DIFFERENT_TRIPS' },
    });
    expect(listEntries(a.db)).toHaveLength(queued);
    expect(a.db.select().from(participants).where(eq(participants.tripId, tripId)).all()).toHaveLength(1);
  });
});
