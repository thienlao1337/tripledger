import { screen } from '@testing-library/react-native';

import { createTestServices } from '@/bootstrap/testing/create-test-services';
import { renderWithServices } from '@/bootstrap/testing/render-with-services';

import { JoinScreen } from './join-screen';

const UNKNOWN_TRIP = '3f1c2a7e-9b4d-4c1e-8f2a-5d6e7f8a9b0c';

describe('JoinScreen', () => {
  it('rejects a tampered link without touching the database', async () => {
    const { services, close } = await renderWithServices(<JoinScreen params={{ tripId: 'x', name: 'Dana' }} />);
    expect(screen.getByText('Invite link not valid')).toBeOnTheScreen();
    expect(services.trips.listTrips()).toEqual([]);
    close();
  });

  it('parks an invite for an unknown trip while offline and says what will happen', async () => {
    const test = createTestServices();
    test.services.updateDemoSettings({ simulateOffline: true });
    await renderWithServices(<JoinScreen params={{ tripId: UNKNOWN_TRIP, name: 'Dana' }} />, test);
    expect(await screen.findByText(/We'll add you to the trip as soon as you're back online/)).toBeOnTheScreen();
    expect(screen.getByText('Joining as Dana')).toBeOnTheScreen();
    test.close();
  });
});
