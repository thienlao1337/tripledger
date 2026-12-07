import { exchangeRates, expenseSplits, expenses } from '@/core/db/schema';
import { listEntries } from '@/core/sync/outbox';
import { createManualTime, createTestClient, type TestClient, unwrap } from '@/core/sync/testing/harness';
import { computeBalances } from '@/features/settlements/domain/balances';
import { simplifyDebts } from '@/features/settlements/simplifyDebts';

let c: TestClient;
let tripId: string;
let alice: string;
let bob: string;
let carol: string;

beforeEach(() => {
  c = createTestClient({ deviceId: 'dev-a', time: createManualTime() });
  const trip = unwrap(c.trips.createTrip({ name: 'Kyiv', baseCurrency: 'EUR', ownerName: 'Alice' }));
  tripId = trip.tripId;
  alice = trip.selfParticipantId;
  bob = unwrap(c.trips.addParticipant(tripId, 'Bob')).participantId;
  carol = unwrap(c.trips.addParticipant(tripId, 'Carol')).participantId;
});
afterEach(() => c.close());

const dinner = () => ({
  description: 'Dinner',
  category: 'FOOD',
  amountMinor: 1000,
  currency: 'EUR',
  payerId: alice,
  occurredOn: '2026-05-01',
  split: { mode: 'EQUAL', participantIds: [alice, bob, carol] },
});

describe('expenses repository', () => {
  it('persists the expense, its splits and one outbox entry atomically', () => {
    const { expenseId } = unwrap(c.expenses.createExpense(tripId, dinner()));

    const stored = c.expenses.getExpense(expenseId);
    expect(stored).toMatchObject({ amountMinor: 1000, baseAmountMinor: 1000, fxRateSource: 'IDENTITY' });
    expect(stored?.splits.reduce((s, x) => s + x.owedMinor, 0)).toBe(1000);

    const entry = listEntries(c.db).find((e) => e.entityId === expenseId);
    expect(entry).toMatchObject({ entityType: 'EXPENSE', operation: 'CREATE', status: 'PENDING' });
    // The payload is the full aggregate, splits included.
    expect((entry?.payload as { splits: unknown[] }).splits).toHaveLength(3);
    expect(c.expenses.listExpenses(tripId)[0]).toMatchObject({
      id: expenseId,
      payerName: 'Alice',
      syncState: 'PENDING',
    });
  });

  it('rolls back completely when the split is invalid', () => {
    const before = listEntries(c.db).length;
    const result = c.expenses.createExpense(tripId, {
      ...dinner(),
      split: { mode: 'EXACT', shares: [{ participantId: alice, amountMinor: 999 }] },
    });
    expect(result).toMatchObject({ ok: false, error: { code: 'EXACT_SUM_MISMATCH', remainingMinor: 1 } });
    expect(c.db.select().from(expenses).all()).toEqual([]);
    expect(c.db.select().from(expenseSplits).all()).toEqual([]);
    expect(listEntries(c.db)).toHaveLength(before);
  });

  it('converts with the bundled offline rates, flagged stale until refreshed online', () => {
    const { prepared } = unwrap(
      c.expenses.createExpense(tripId, { ...dinner(), currency: 'UAH', amountMinor: 100_000 }),
    );
    expect(prepared).toMatchObject({
      fxRate: '0.0219',
      fxRateSource: 'CACHED',
      baseAmountMinor: 2190,
      fxRateIsStale: true,
    });
  });

  it('editing keeps the frozen rate: rates moving later never reprice an old expense', () => {
    const { expenseId } = unwrap(
      c.expenses.createExpense(tripId, { ...dinner(), currency: 'UAH', amountMinor: 100_000 }),
    );
    c.db.update(exchangeRates).set({ rate: '0.0300' }).run(); // the cache refreshes days later

    unwrap(
      c.expenses.updateExpense(expenseId, {
        ...dinner(),
        description: 'Dinner (typo)',
        currency: 'UAH',
        amountMinor: 100_000,
      }),
    );
    expect(c.expenses.getExpense(expenseId)).toMatchObject({ fxRate: '0.0219', baseAmountMinor: 2190 });

    // Changing the amount keeps the rate too; changing the currency re-resolves.
    unwrap(c.expenses.updateExpense(expenseId, { ...dinner(), currency: 'UAH', amountMinor: 200_000 }));
    expect(c.expenses.getExpense(expenseId)).toMatchObject({ fxRate: '0.0219', baseAmountMinor: 4380 });
    unwrap(c.expenses.updateExpense(expenseId, { ...dinner(), currency: 'EUR', amountMinor: 1000 }));
    expect(c.expenses.getExpense(expenseId)).toMatchObject({ fxRateSource: 'IDENTITY', baseAmountMinor: 1000 });
  });

  it('updates replace the splits wholesale and keep createdAt', () => {
    const { expenseId } = unwrap(c.expenses.createExpense(tripId, dinner()));
    const created = c.expenses.getExpense(expenseId)!;
    unwrap(
      c.expenses.updateExpense(expenseId, {
        ...dinner(),
        amountMinor: 3000,
        split: {
          mode: 'PERCENTAGE',
          shares: [
            { participantId: alice, basisPoints: 5000 },
            { participantId: bob, basisPoints: 5000 },
          ],
        },
      }),
    );
    const updated = c.expenses.getExpense(expenseId)!;
    expect(updated.createdAt).toBe(created.createdAt);
    expect(updated.updatedAt).toBeGreaterThan(created.updatedAt);
    expect(updated.splits.map((s) => [s.participantId, s.owedMinor])).toEqual([
      [alice, 1500],
      [bob, 1500],
    ]);
    expect(c.db.select().from(expenseSplits).all()).toHaveLength(2);
  });

  it('a create followed by a delete before syncing leaves nothing to send', () => {
    const { expenseId } = unwrap(c.expenses.createExpense(tripId, dinner()));
    unwrap(c.expenses.deleteExpense(expenseId));
    expect(listEntries(c.db).filter((e) => e.entityId === expenseId)).toEqual([]);
    expect(c.expenses.listExpenses(tripId)).toEqual([]);
    // Tombstone kept locally and marked SYNCED: nothing is outstanding for it.
    expect(c.db.select().from(expenses).get()).toMatchObject({ syncState: 'SYNCED' });
  });

  it('feeds balances and debt simplification, and settlements bring everyone to zero', () => {
    unwrap(c.expenses.createExpense(tripId, dinner()));
    unwrap(
      c.expenses.createExpense(tripId, {
        ...dinner(),
        payerId: bob,
        amountMinor: 600,
        split: { mode: 'EQUAL', participantIds: [bob, carol] },
      }),
    );

    const people = c.trips.listParticipants(tripId).map((p) => p.id);
    const transfers = simplifyDebts(computeBalances(people, c.expenses.getLedger(tripId)));
    expect(transfers.length).toBeGreaterThan(0);

    for (const t of transfers) {
      unwrap(c.expenses.recordSettlement(tripId, { ...t, occurredOn: '2026-05-03' }));
    }
    const after = computeBalances(people, c.expenses.getLedger(tripId));
    expect(after.every((b) => b.netMinor === 0)).toBe(true);
  });

  it('rejects writes to unknown trips or expenses', () => {
    expect(c.expenses.createExpense('nope', dinner())).toEqual({ ok: false, error: { code: 'TRIP_NOT_FOUND' } });
    expect(c.expenses.deleteExpense('nope')).toEqual({ ok: false, error: { code: 'EXPENSE_NOT_FOUND' } });
  });
});
