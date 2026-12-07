import { screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';

import { createTestServices } from '@/bootstrap/testing/create-test-services';
import { renderWithServices } from '@/bootstrap/testing/render-with-services';
import { listEntries } from '@/core/sync/outbox';

import { ExpenseFormScreen } from './expense-form-screen';

function seedTrip() {
  const test = createTestServices();
  const { trips } = test.services;
  const trip = trips.createTrip({
    name: 'Lisbon',
    baseCurrency: 'EUR',
    ownerName: 'Alice',
    otherNames: ['Bob', 'Carol'],
  });
  if (!trip.ok) throw new Error('seed failed');
  return { test, tripId: trip.value.tripId };
}

beforeEach(() => jest.clearAllMocks());

describe('ExpenseFormScreen', () => {
  it('adds an equal split in one tap: stored, queued for sync, haptic, closed', async () => {
    const { test, tripId } = seedTrip();
    const user = userEvent.setup();
    await renderWithServices(<ExpenseFormScreen tripId={tripId} />, test);

    await user.type(screen.getByLabelText('Amount (EUR)'), '30');
    await user.type(screen.getByLabelText('What was it?'), 'Dinner');
    // The preview is live and equals what will be stored.
    expect(screen.getAllByText('€10.00')).toHaveLength(3);

    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    const [expense] = test.services.expenses.listExpenses(tripId);
    expect(expense).toMatchObject({
      description: 'Dinner',
      amountMinor: 3000,
      payerName: 'Alice',
      syncState: 'PENDING',
    });
    expect(listEntries(test.services.db).filter((e) => e.entityType === 'EXPENSE')).toHaveLength(1);
    expect(test.haptics.calls).toContain('success');
    expect(router.back).toHaveBeenCalledTimes(1);
    test.close();
  });

  it('shows field errors on save and writes nothing', async () => {
    const { test, tripId } = seedTrip();
    const user = userEvent.setup();
    await renderWithServices(<ExpenseFormScreen tripId={tripId} />, test);

    await user.press(screen.getByRole('button', { name: 'Add expense' }));

    expect(screen.getByText('Enter an amount')).toBeOnTheScreen();
    expect(screen.getByText('Description is required')).toBeOnTheScreen();
    expect(test.services.expenses.listExpenses(tripId)).toEqual([]);
    expect(test.haptics.calls).toEqual(['warning']);
    expect(router.back).not.toHaveBeenCalled();
    test.close();
  });

  it('guides an exact split to the total, live', async () => {
    const { test, tripId } = seedTrip();
    const user = userEvent.setup();
    await renderWithServices(<ExpenseFormScreen tripId={tripId} />, test);

    await user.type(screen.getByLabelText('Amount (EUR)'), '50');
    await user.type(screen.getByLabelText('What was it?'), 'Museum');
    await user.press(screen.getByRole('tab', { name: 'Exact amounts' }));
    await user.type(screen.getByLabelText("Alice's share"), '20');
    await user.type(screen.getByLabelText("Bob's share"), '20');
    expect(screen.getByText('€10.00 left to assign')).toBeOnTheScreen();

    await user.type(screen.getByLabelText("Carol's share"), '15');
    expect(screen.getByText('€5.00 more than the total')).toBeOnTheScreen();

    await user.clear(screen.getByLabelText("Carol's share"));
    await user.type(screen.getByLabelText("Carol's share"), '10');
    expect(screen.queryByText(/left to assign|more than the total/)).not.toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add expense' }));
    expect(test.services.expenses.listExpenses(tripId)).toHaveLength(1);
    test.close();
  });

  it('converts a foreign currency with the cached rate, and lets the user override it', async () => {
    const { test, tripId } = seedTrip();
    const user = userEvent.setup();
    await renderWithServices(<ExpenseFormScreen tripId={tripId} />, test);

    await user.press(screen.getByRole('radio', { name: 'KWD' }));
    await user.type(screen.getByLabelText('Amount (KWD)'), '10');
    await user.type(screen.getByLabelText('What was it?'), 'Taxi');
    expect(screen.getByText('1 KWD = 2.98 EUR')).toBeOnTheScreen();
    expect(screen.getByText('Counts as €29.80 in the trip balances')).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: 'Use my own rate' }));
    await user.type(screen.getByLabelText('Your rate: EUR per 1 KWD'), '2.95');
    expect(screen.getByText('Counts as €29.50 in the trip balances')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Add expense' }));
    expect(test.services.expenses.listExpenses(tripId)[0]).toMatchObject({
      baseAmountMinor: 2950,
      fxRateSource: 'MANUAL',
    });
    test.close();
  });
});
