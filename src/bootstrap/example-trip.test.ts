import { createExampleTrip } from './example-trip';
import { createTestServices } from './testing/create-test-services';

describe('createExampleTrip', () => {
  it('creates a trip with four people and six expenses that balance out', () => {
    const { services, close } = createTestServices();
    try {
      const result = createExampleTrip(services);
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      const [summary] = services.trips.listTrips();
      expect(summary).toMatchObject({
        id: result.value.tripId,
        name: 'Weekend in Lisbon',
        participantCount: 4,
        expenseCount: 6,
        totalSpentMinor: 36_000 + 3_275 + 8_640 + 2_400 + 12_000 + 1_480,
      });

      // Money is conserved: every expense is split to the cent, so balances sum to zero.
      const ledger = services.expenses.getLedger(result.value.tripId);
      expect(ledger).toHaveLength(6);
      for (const entry of ledger) {
        const owed = entry.splits.reduce((sum, split) => sum + split.owedBaseMinor, 0);
        expect(owed).toBe(entry.baseAmountMinor);
      }
    } finally {
      close();
    }
  });

  it('queues every change for sync like a hand-made trip', () => {
    const { services, close } = createTestServices();
    try {
      createExampleTrip(services);
      const pending = services.trips.listTrips().filter((trip) => trip.syncState === 'PENDING');
      expect(pending).toHaveLength(1);
    } finally {
      close();
    }
  });
});
