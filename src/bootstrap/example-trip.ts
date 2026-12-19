import type { ExpenseInput } from '@/features/expenses/domain/expense-schema';
import { toCalendarDate } from '@/shared/lib/dates';
import { err, ok, type Result } from '@/shared/lib/result';

import type { AppServices } from './services-context';

const DAY_MS = 24 * 60 * 60 * 1000;
const OWNER = 'You';
const FRIENDS = ['Mia', 'Jonas', 'Lena'] as const;
type Member = typeof OWNER | (typeof FRIENDS)[number];

type ExampleExpense = {
  readonly description: string;
  readonly category: ExpenseInput['category'];
  readonly amountMinor: number;
  readonly payer: Member;
  readonly daysAgo: number;
  /** Equal split between these people; everyone when omitted. */
  readonly between?: readonly Member[];
  /** Exact shares instead of an equal split. */
  readonly exact?: readonly (readonly [Member, number])[];
};

// Enough variety to show every screen: several payers, equal and exact splits, a subset split.
const EXPENSES: readonly ExampleExpense[] = [
  { description: 'Apartment, 3 nights', category: 'LODGING', amountMinor: 36_000, payer: 'Mia', daysAgo: 4 },
  { description: 'Groceries for breakfast', category: 'GROCERIES', amountMinor: 3_275, payer: 'Lena', daysAgo: 4 },
  { description: 'Dinner by the river', category: 'FOOD', amountMinor: 8_640, payer: OWNER, daysAgo: 3 },
  {
    description: 'Train to the coast',
    category: 'TRANSPORT',
    amountMinor: 2_400,
    payer: 'Jonas',
    daysAgo: 2,
    between: [OWNER, 'Jonas', 'Lena'],
  },
  {
    description: 'Surf lesson',
    category: 'ACTIVITIES',
    amountMinor: 12_000,
    payer: OWNER,
    daysAgo: 2,
    exact: [
      [OWNER, 6_000],
      ['Mia', 6_000],
    ],
  },
  { description: 'Coffee and pastries', category: 'FOOD', amountMinor: 1_480, payer: 'Jonas', daysAgo: 1 },
];

export type ExampleTripError = { readonly code: 'EXAMPLE_TRIP_FAILED'; readonly step: string };

/**
 * A ready-made trip for people trying the app (the web demo starts empty). It goes through the
 * normal repositories, so every row lands in the outbox and syncs like anything typed by hand.
 */
export function createExampleTrip(
  services: Pick<AppServices, 'trips' | 'expenses' | 'now'>,
): Result<{ tripId: string }, ExampleTripError> {
  const trip = services.trips.createTrip({
    name: 'Weekend in Lisbon',
    baseCurrency: 'EUR',
    ownerName: OWNER,
    otherNames: [...FRIENDS],
  });
  if (!trip.ok) return err({ code: 'EXAMPLE_TRIP_FAILED', step: 'trip' });
  const { tripId } = trip.value;

  const ids = new Map<string, string>(
    services.trips.listParticipants(tripId).map((participant) => [participant.displayName, participant.id]),
  );
  const id = (name: Member): string => ids.get(name) ?? '';
  const everyone: readonly Member[] = [OWNER, ...FRIENDS];

  for (const expense of EXPENSES) {
    const input: ExpenseInput = {
      description: expense.description,
      category: expense.category,
      amountMinor: expense.amountMinor,
      currency: 'EUR',
      payerId: id(expense.payer),
      occurredOn: toCalendarDate(new Date(services.now() - expense.daysAgo * DAY_MS)),
      split: expense.exact
        ? {
            mode: 'EXACT',
            shares: expense.exact.map(([name, amountMinor]) => ({ participantId: id(name), amountMinor })),
          }
        : { mode: 'EQUAL', participantIds: (expense.between ?? everyone).map(id) },
    };
    const created = services.expenses.createExpense(tripId, input);
    if (!created.ok) return err({ code: 'EXAMPLE_TRIP_FAILED', step: expense.description });
  }
  return ok({ tripId });
}
