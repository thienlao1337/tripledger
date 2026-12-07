import type { NewExpenseRow, NewExpenseSplitRow, NewParticipantRow, NewSyncQueueRow, NewTripRow } from '../schema';

/** Deterministic fixture builders. Test-only. */

const T0 = 1_765_000_000_000;
const DEVICE = 'device-test-a';

const syncMeta = { createdAt: T0, updatedAt: T0, originDeviceId: DEVICE };

export const tripFixture = (overrides: Partial<NewTripRow> = {}): NewTripRow => ({
  id: 'trip-1',
  name: 'Lisbon 2026',
  baseCurrency: 'EUR',
  ...syncMeta,
  ...overrides,
});

export const participantFixture = (overrides: Partial<NewParticipantRow> = {}): NewParticipantRow => ({
  id: 'p-alice',
  tripId: 'trip-1',
  displayName: 'Alice',
  kind: 'SELF',
  ...syncMeta,
  ...overrides,
});

export const expenseFixture = (overrides: Partial<NewExpenseRow> = {}): NewExpenseRow => ({
  id: 'exp-1',
  tripId: 'trip-1',
  payerId: 'p-alice',
  description: 'Dinner',
  category: 'FOOD',
  amountMinor: 1000,
  currency: 'EUR',
  fxRate: '1',
  fxRateSource: 'IDENTITY',
  baseAmountMinor: 1000,
  splitMode: 'EQUAL',
  occurredOn: '2026-05-01',
  ...syncMeta,
  ...overrides,
});

export const splitFixture = (overrides: Partial<NewExpenseSplitRow> = {}): NewExpenseSplitRow => ({
  id: 'split-1',
  expenseId: 'exp-1',
  participantId: 'p-alice',
  inputValue: null,
  owedMinor: 1000,
  owedBaseMinor: 1000,
  ...overrides,
});

export const outboxFixture = (overrides: Partial<NewSyncQueueRow> = {}): NewSyncQueueRow => ({
  id: 'op-1',
  seq: 1,
  entityType: 'TRIP',
  entityId: 'trip-1',
  operation: 'CREATE',
  payload: { id: 'trip-1' },
  clientTimestamp: T0,
  createdAt: T0,
  ...overrides,
});
