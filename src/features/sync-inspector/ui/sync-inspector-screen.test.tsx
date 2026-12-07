import { fireEvent, screen, userEvent } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { createTestServices } from '@/bootstrap/testing/create-test-services';
import { renderWithServices } from '@/bootstrap/testing/render-with-services';
import { listEntries, markFailed } from '@/core/sync/outbox';

import { SyncBadgeButton } from './sync-badge-button';
import { SyncInspectorScreen } from './sync-inspector-screen';

function Inspector() {
  return (
    <>
      <SyncBadgeButton />
      <SyncInspectorScreen />
    </>
  );
}

describe('Sync Inspector', () => {
  it('queues writes while offline, shows the raw outbox, and drains it on sync', async () => {
    const test = createTestServices();
    const user = userEvent.setup();
    await renderWithServices(<Inspector />, test);
    expect(screen.getByRole('button', { name: 'Sync status: Synced' })).toBeOnTheScreen();

    await fireEvent(screen.getByRole('switch', { name: 'Simulate offline' }), 'valueChange', true);
    test.services.trips.createTrip({ name: 'Rome', baseCurrency: 'EUR', ownerName: 'Ana' });

    expect(await screen.findByRole('button', { name: 'Sync status: Offline · 2 pending' })).toBeOnTheScreen();
    expect(screen.getByText('Outbox · sync_queue (2)')).toBeOnTheScreen();
    expect(screen.getByText('#1 CREATE TRIP')).toBeOnTheScreen();
    expect(screen.getByText('#2 CREATE PARTICIPANT')).toBeOnTheScreen();

    await fireEvent(screen.getByRole('switch', { name: 'Simulate offline' }), 'valueChange', false);
    await user.press(screen.getByRole('button', { name: 'Sync now' }));

    expect(await screen.findByText('Empty: every local change has reached the server.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Sync status: Synced' })).toBeOnTheScreen();
    expect(screen.getByText('Simulated server (2)')).toBeOnTheScreen();
    test.close();
  });

  it('shows the payload and backoff of a failing entry', async () => {
    const test = createTestServices();
    const user = userEvent.setup();
    test.server.faults.current = { offline: false, latencyMs: 0, failureRate: 1 };
    await renderWithServices(<Inspector />, test);
    test.services.trips.createTrip({ name: 'Rome', baseCurrency: 'EUR', ownerName: 'Ana' });

    await user.press(screen.getByRole('button', { name: 'Sync now' }));
    expect(await screen.findByText(/attempts 1 · next in 1 s/)).toBeOnTheScreen();

    await user.press(screen.getByRole('button', { name: /CREATE TRIP, PENDING\. Show payload/ }));
    expect(screen.getByText(/"name": "Rome"/)).toBeOnTheScreen();
    test.close();
  });

  it('discards a change the server will never accept: the trip that never reached it is gone', async () => {
    const test = createTestServices();
    const user = userEvent.setup();
    // Press the destructive button of whatever is asked.
    const alert = jest
      .spyOn(Alert, 'alert')
      .mockImplementation((_title, _message, buttons?: AlertButton[]) => buttons?.[1]?.onPress?.());
    await renderWithServices(<Inspector />, test);
    await fireEvent(screen.getByRole('switch', { name: 'Simulate offline' }), 'valueChange', true);
    const created = test.services.trips.createTrip({ name: 'Rome', baseCurrency: 'EUR', ownerName: 'Ana' });
    if (!created.ok) throw new Error('trip not created');
    const tripEntry = listEntries(test.services.db).find((e) => e.entityType === 'TRIP')!;
    test.services.db.transaction((tx) => markFailed(tx, tripEntry.id, 'INVALID_PAYLOAD: test'));
    test.notifyAll();

    // Offline: refused, with the reason.
    await user.press(await screen.findByRole('button', { name: 'Discard' }));
    expect(await screen.findByText('Go online first: discarding needs the server’s copy.')).toBeOnTheScreen();
    expect(test.haptics.calls).toContain('warning');

    await fireEvent(screen.getByRole('switch', { name: 'Simulate offline' }), 'valueChange', false);
    await user.press(screen.getByRole('button', { name: 'Discard' }));

    expect(alert).toHaveBeenCalledWith(
      'Discard this change?',
      expect.any(String),
      expect.any(Array),
      expect.anything(),
    );
    expect(await screen.findByText('Empty: every local change has reached the server.')).toBeOnTheScreen();
    expect(test.services.trips.getTrip(created.value.tripId)).toBeNull();
    expect(test.haptics.calls).toContain('success');
    alert.mockRestore();
    test.close();
  });
});
