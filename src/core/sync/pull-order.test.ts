import { createManualTime, createTestClient, createTestServer, unwrap } from './testing/harness';

/**
 * The change feed orders entities by their *latest* change, so a trip renamed after its
 * people were added comes after them. A device pulling from scratch must still be able to
 * apply every page: foreign keys are enforced on the client.
 */
describe.each([1, 2, 200])('first pull with a page size of %i', (pullPageSize) => {
  it('applies children whose parents changed later', async () => {
    const time = createManualTime();
    const server = createTestServer(time);
    const a = createTestClient({ deviceId: 'dev-a', time, server });
    const { tripId, selfParticipantId: alice } = unwrap(
      a.trips.createTrip({ name: 'Porto', baseCurrency: 'EUR', ownerName: 'Alice' }),
    );
    const { participantId: bob } = unwrap(a.trips.addParticipant(tripId, 'Bob'));
    unwrap(
      a.expenses.createExpense(tripId, {
        description: 'Dinner',
        category: 'FOOD',
        amountMinor: 3000,
        currency: 'EUR',
        payerId: alice,
        occurredOn: '2026-05-01',
        split: { mode: 'EQUAL', participantIds: [alice, bob] },
      }),
    );
    await a.engine.requestSync();
    server.remote.simulateForeignEdit('PARTICIPANT', bob);
    server.remote.simulateForeignEdit('TRIP', tripId);

    const b = createTestClient({ deviceId: 'dev-b', time, server, pullPageSize });
    const report = await b.engine.requestSync();

    expect(report).toMatchObject({ outcome: 'SYNCED', error: null });
    expect(b.trips.getTrip(tripId)?.name).toContain('Porto');
    expect(b.trips.listParticipants(tripId)).toHaveLength(2);
    [a, b].forEach((c) => c.close());
    server.database.close();
  });
});
