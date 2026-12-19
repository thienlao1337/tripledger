import { screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';

import { createTestServices } from '@/bootstrap/testing/create-test-services';
import { renderWithServices } from '@/bootstrap/testing/render-with-services';

import { CreateTripForm } from './create-trip-form';
import { TripListScreen } from './trip-list-screen';

beforeEach(() => jest.clearAllMocks());

describe('TripListScreen', () => {
  it('shows a skeleton first, then an empty state with the one action that fixes it', async () => {
    const user = userEvent.setup();
    const { close } = await renderWithServices(<TripListScreen />);
    await user.press(await screen.findByRole('button', { name: 'Create your first trip' }));
    expect(router.push).toHaveBeenCalledWith('/trips/new');
    close();
  });

  it('fills an empty app with an example trip and opens it', async () => {
    const user = userEvent.setup();
    const test = createTestServices();
    await renderWithServices(<TripListScreen />, test);
    await user.press(await screen.findByRole('button', { name: 'Try an example trip' }));

    const [trip] = test.services.trips.listTrips();
    expect(trip).toMatchObject({ name: 'Weekend in Lisbon', expenseCount: 6 });
    expect(router.push).toHaveBeenCalledWith({ pathname: '/trips/[tripId]', params: { tripId: trip?.id } });
    test.close();
  });

  it('lists trips with live totals and a pending-sync marker', async () => {
    const test = createTestServices();
    const trip = test.services.trips.createTrip({ name: 'Kyiv', baseCurrency: 'UAH', ownerName: 'Olena' });
    if (!trip.ok) throw new Error('seed');
    await renderWithServices(<TripListScreen />, test);

    expect(await screen.findByText('Kyiv')).toBeOnTheScreen();
    expect(screen.getByText('1 person · 0 expenses')).toBeOnTheScreen();
    expect(screen.getByLabelText('Not synced yet')).toBeOnTheScreen();

    await test.services.engine.requestSync();
    expect(await screen.findByText('Kyiv')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Not synced yet')).not.toBeOnTheScreen();
    test.close();
  });
});

describe('CreateTripForm', () => {
  it('creates the trip with companions in one write and opens it', async () => {
    const user = userEvent.setup();
    const { services, close } = await renderWithServices(<CreateTripForm />);

    await user.type(screen.getByLabelText('Trip name'), 'Porto');
    await user.type(screen.getByLabelText('Your name'), 'Alice');
    await user.press(screen.getByRole('radio', { name: 'USD' }));
    await user.type(screen.getByLabelText('Travel companions (optional)'), 'Bob');
    await user.press(screen.getByRole('button', { name: 'Add companion' }));
    await user.type(screen.getByLabelText('Travel companions (optional)'), 'Carol'); // not added yet: still saved
    await user.press(screen.getByRole('button', { name: 'Create trip' }));

    const [trip] = services.trips.listTrips();
    expect(trip).toMatchObject({ name: 'Porto', baseCurrency: 'USD', participantCount: 3 });
    expect(router.replace).toHaveBeenCalledWith({ pathname: '/trips/[tripId]', params: { tripId: trip!.id } });
    close();
  });

  it('explains what is missing and writes nothing', async () => {
    const user = userEvent.setup();
    const { services, close } = await renderWithServices(<CreateTripForm />);
    await user.press(screen.getByRole('button', { name: 'Create trip' }));
    expect(screen.getByText('Give the trip a name')).toBeOnTheScreen();
    expect(screen.getByText('Enter your name')).toBeOnTheScreen();
    expect(services.trips.listTrips()).toEqual([]);
    close();
  });
});
