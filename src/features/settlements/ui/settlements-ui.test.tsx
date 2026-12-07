import { screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';

import { createTestServices } from '@/bootstrap/testing/create-test-services';
import { renderWithServices } from '@/bootstrap/testing/render-with-services';

import { BalancesPanel } from './balances-panel';
import { SettleUpForm } from './settle-up-form';

function seedTripWithDinner() {
  const test = createTestServices();
  const { trips, expenses } = test.services;
  const trip = trips.createTrip({
    name: 'Lisbon',
    baseCurrency: 'EUR',
    ownerName: 'Alice',
    otherNames: ['Bob', 'Carol'],
  });
  if (!trip.ok) throw new Error('seed');
  const [alice, bob, carol] = trips.listParticipants(trip.value.tripId).map((p) => p.id);
  const dinner = expenses.createExpense(trip.value.tripId, {
    description: 'Dinner',
    category: 'FOOD',
    amountMinor: 9000,
    currency: 'EUR',
    payerId: alice!,
    occurredOn: '2026-12-01',
    split: { mode: 'EQUAL', participantIds: [alice!, bob!, carol!] },
  });
  if (!dinner.ok) throw new Error('seed');
  return { test, tripId: trip.value.tripId, alice: alice!, bob: bob! };
}

beforeEach(() => jest.clearAllMocks());

describe('settling up', () => {
  it('suggests the minimal transfers and opens the payment form pre-filled', async () => {
    const { test, tripId, alice, bob } = seedTripWithDinner();
    const user = userEvent.setup();
    await renderWithServices(<BalancesPanel tripId={tripId} baseCurrency="EUR" />, test);

    expect(screen.getByText('2 payments to settle up')).toBeOnTheScreen();
    expect(screen.getByLabelText('Alice gets back €60.00')).toBeOnTheScreen();
    await user.press(screen.getByRole('button', { name: 'Record that Bob paid Alice €30.00' }));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/trips/[tripId]/settle',
      params: { tripId, from: bob, to: alice, amount: '3000' },
    });
    test.close();
  });

  it('records a repayment that updates balances live, with haptic feedback', async () => {
    const { test, tripId, alice, bob } = seedTripWithDinner();
    const user = userEvent.setup();
    await renderWithServices(
      <SettleUpForm tripId={tripId} baseCurrency="EUR" suggestion={{ from: bob, to: alice, amountMinor: 3000 }} />,
      test,
    );
    expect(screen.getByLabelText('Amount (EUR)')).toHaveDisplayValue('30.00');
    await user.press(screen.getByRole('button', { name: 'Record €30.00' }));
    expect(router.back).toHaveBeenCalled();
    expect(test.haptics.calls).toContain('success');
    test.close();

    const after = seedTripWithDinner();
    after.test.services.expenses.recordSettlement(after.tripId, {
      fromParticipantId: after.bob,
      toParticipantId: after.alice,
      amountMinor: 3000,
      occurredOn: '2026-12-02',
    });
    await renderWithServices(<BalancesPanel tripId={after.tripId} baseCurrency="EUR" />, after.test);
    expect(screen.getByText('1 payment to settle up')).toBeOnTheScreen();
    expect(screen.getByLabelText('Bob settled €0.00')).toBeOnTheScreen();
    after.test.close();
  });

  it('refuses a payment to oneself', async () => {
    const { test, tripId, alice } = seedTripWithDinner();
    const user = userEvent.setup();
    await renderWithServices(
      <SettleUpForm tripId={tripId} baseCurrency="EUR" suggestion={{ from: alice, to: alice, amountMinor: 100 }} />,
      test,
    );
    await user.press(screen.getByRole('button', { name: /Record/ }));
    expect(screen.getByText('Choose two different people')).toBeOnTheScreen();
    expect(router.back).not.toHaveBeenCalled();
    test.close();
  });
});
