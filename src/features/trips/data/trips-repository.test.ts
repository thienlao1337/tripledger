import { participants, syncQueue, trips } from '@/core/db/schema';
import { listEntries } from '@/core/sync/outbox';
import { createManualTime, createTestClient, type TestClient, unwrap } from '@/core/sync/testing/harness';

let c: TestClient;
beforeEach(() => {
  c = createTestClient({ deviceId: 'dev-a', time: createManualTime() });
});
afterEach(() => c.close());

const outbox = () => listEntries(c.db).map((e) => `${e.entityType}:${e.operation}`);

describe('trips repository', () => {
  it('creates a trip and its owner in one transaction, each queued for sync', () => {
    const { tripId, selfParticipantId } = unwrap(
      c.trips.createTrip({ name: ' Lisbon 2026 ', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );

    expect(c.trips.getTrip(tripId)).toMatchObject({
      name: 'Lisbon 2026',
      baseCurrency: 'EUR',
      syncState: 'PENDING',
      originDeviceId: 'dev-a',
    });
    expect(c.trips.listParticipants(tripId)).toMatchObject([
      { id: selfParticipantId, kind: 'SELF', displayName: 'Alice' },
    ]);
    expect(outbox()).toEqual(['TRIP:CREATE', 'PARTICIPANT:CREATE']);
  });

  it('adds travel companions in the same transaction, owner first', () => {
    const { tripId } = unwrap(
      c.trips.createTrip({ name: 'Lisbon', baseCurrency: 'EUR', ownerName: 'Alice', otherNames: ['Bob', ' Carol '] }),
    );
    expect(c.trips.listParticipants(tripId).map((p) => [p.displayName, p.kind])).toEqual([
      ['Alice', 'SELF'],
      ['Bob', 'LOCAL'],
      ['Carol', 'LOCAL'],
    ]);
    expect(outbox()).toEqual(['TRIP:CREATE', 'PARTICIPANT:CREATE', 'PARTICIPANT:CREATE', 'PARTICIPANT:CREATE']);
  });

  it('rejects duplicate companion names before writing anything', () => {
    const result = c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'Alice', otherNames: ['alice'] });
    expect(result).toEqual({ ok: false, error: { code: 'NAME_TAKEN', name: 'alice' } });
    expect(c.db.select().from(trips).all()).toEqual([]);
    expect(c.db.select().from(syncQueue).all()).toEqual([]);
  });

  it('writes nothing at all when validation fails', () => {
    const result = c.trips.createTrip({ name: '', baseCurrency: 'XXX', ownerName: 'Alice' });
    expect(result).toMatchObject({ ok: false, error: { code: 'VALIDATION' } });
    expect(c.db.select().from(trips).all()).toEqual([]);
    expect(c.db.select().from(syncQueue).all()).toEqual([]);
  });

  it('stamps edits with a strictly increasing clock even when wall time stands still', () => {
    const { tripId } = unwrap(c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'A' }));
    const before = c.trips.getTrip(tripId)!.updatedAt;
    unwrap(c.trips.renameTrip(tripId, 'Trip 2'));
    expect(c.trips.getTrip(tripId)!.updatedAt).toBeGreaterThan(before);
  });

  it('compacts create + rename into a single queued CREATE', () => {
    const { tripId } = unwrap(c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'A' }));
    unwrap(c.trips.renameTrip(tripId, 'Renamed'));
    const tripEntries = listEntries(c.db).filter((e) => e.entityType === 'TRIP');
    expect(tripEntries).toHaveLength(1);
    expect(tripEntries[0]).toMatchObject({ operation: 'CREATE', payload: { name: 'Renamed' } });
  });

  it('rejects a second active participant with the same name (case-insensitive)', () => {
    const { tripId } = unwrap(c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'Alice' }));
    unwrap(c.trips.addParticipant(tripId, 'Bob'));
    expect(c.trips.addParticipant(tripId, ' BOB ')).toEqual({ ok: false, error: { code: 'NAME_TAKEN', name: 'BOB' } });
  });

  it('joinTrip reuses an existing participant by name, or adds an INVITED one', () => {
    const { tripId } = unwrap(c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'Alice' }));
    const bob = unwrap(c.trips.addParticipant(tripId, 'Bob'));
    expect(unwrap(c.trips.joinTrip(tripId, 'bob'))).toEqual({ participantId: bob.participantId, created: false });
    const carol = unwrap(c.trips.joinTrip(tripId, 'Carol'));
    expect(carol.created).toBe(true);
    expect(c.trips.listParticipants(tripId).find((p) => p.id === carol.participantId)?.kind).toBe('INVITED');
  });

  it('refuses to remove a participant who still appears in an expense', () => {
    const { tripId, selfParticipantId } = unwrap(
      c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );
    const bob = unwrap(c.trips.addParticipant(tripId, 'Bob'));
    unwrap(
      c.expenses.createExpense(tripId, {
        description: 'Taxi',
        category: 'TRANSPORT',
        amountMinor: 2000,
        currency: 'EUR',
        payerId: selfParticipantId,
        occurredOn: '2026-05-01',
        split: { mode: 'EQUAL', participantIds: [selfParticipantId, bob.participantId] },
      }),
    );
    expect(c.trips.removeParticipant(bob.participantId)).toEqual({
      ok: false,
      error: { code: 'PARTICIPANT_HAS_EXPENSES' },
    });
  });

  it('soft-deletes (tombstones) so deletions replicate, and frees the name', () => {
    const { tripId } = unwrap(c.trips.createTrip({ name: 'Trip', baseCurrency: 'EUR', ownerName: 'Alice' }));
    const bob = unwrap(c.trips.addParticipant(tripId, 'Bob'));
    unwrap(c.trips.removeParticipant(bob.participantId));

    expect(c.db.select().from(participants).all()).toHaveLength(2); // still stored
    expect(c.trips.listParticipants(tripId).map((p) => p.displayName)).toEqual(['Alice']);
    expect(c.trips.addParticipant(tripId, 'Bob').ok).toBe(true);
  });

  it('lists trips with counts and spending (settlements excluded), hiding deleted trips', () => {
    const { tripId, selfParticipantId } = unwrap(
      c.trips.createTrip({ name: 'Rome', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );
    const bob = unwrap(c.trips.addParticipant(tripId, 'Bob'));
    unwrap(
      c.expenses.createExpense(tripId, {
        description: 'Pizza',
        category: 'FOOD',
        amountMinor: 3000,
        currency: 'EUR',
        payerId: selfParticipantId,
        occurredOn: '2026-05-01',
        split: { mode: 'EQUAL', participantIds: [selfParticipantId, bob.participantId] },
      }),
    );
    unwrap(
      c.expenses.recordSettlement(tripId, {
        fromParticipantId: bob.participantId,
        toParticipantId: selfParticipantId,
        amountMinor: 1500,
        occurredOn: '2026-05-02',
      }),
    );
    const gone = unwrap(c.trips.createTrip({ name: 'Cancelled', baseCurrency: 'USD', ownerName: 'Alice' }));
    unwrap(c.trips.deleteTrip(gone.tripId));

    expect(c.trips.listTrips()).toEqual([
      expect.objectContaining({
        id: tripId,
        name: 'Rome',
        participantCount: 2,
        expenseCount: 2,
        totalSpentMinor: 3000,
      }),
    ]);
  });
});
