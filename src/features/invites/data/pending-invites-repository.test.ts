import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import { createManualTime, createTestClient, createTestServer, unwrap } from '@/core/sync/testing/harness';

import {
  listPendingInvites,
  removePendingInvite,
  resolvePendingInvites,
  savePendingInvite,
} from './pending-invites-repository';

describe('pending invites', () => {
  it('joins a trip that only arrives with a later sync, and the join replicates back', async () => {
    const time = createManualTime();
    const server = createTestServer(time);
    const host = createTestClient({ deviceId: 'host', time, server });
    const guest = createTestClient({ deviceId: 'guest', time, server });

    const { tripId } = unwrap(host.trips.createTrip({ name: 'Lisbon', baseCurrency: 'EUR', ownerName: 'Alice' }));
    // The guest opens the link before the host's trip has reached the server.
    guest.network.online = false;
    expect(guest.trips.joinTrip(tripId, 'Dana')).toEqual({ ok: false, error: { code: 'TRIP_NOT_FOUND' } });
    savePendingInvite(guest.db, { tripId, name: 'Dana', savedAt: time.value });
    expect(resolvePendingInvites(guest.db, guest.trips)).toEqual([]);

    await host.engine.requestSync();
    guest.network.online = true;
    await guest.engine.requestSync();
    expect(resolvePendingInvites(guest.db, guest.trips)).toEqual([tripId]);
    expect(listPendingInvites(guest.db)).toEqual([]);

    await guest.engine.requestSync();
    await host.engine.requestSync();
    expect(host.trips.listParticipants(tripId).map((p) => [p.displayName, p.kind])).toEqual(
      expect.arrayContaining([
        ['Alice', 'SELF'],
        ['Dana', 'INVITED'],
      ]),
    );
  });

  it('deduplicates by trip and case-insensitive name, and survives corrupt storage', () => {
    const c = createTestClient({ deviceId: 'dev', time: createManualTime() });
    savePendingInvite(c.db, { tripId: 't1', name: 'Dana', savedAt: 1 });
    savePendingInvite(c.db, { tripId: 't1', name: ' dana ', savedAt: 2 });
    savePendingInvite(c.db, { tripId: 't2', name: 'Dana', savedAt: 3 });
    expect(listPendingInvites(c.db).map((i) => [i.tripId, i.savedAt])).toEqual([
      ['t1', 2],
      ['t2', 3],
    ]);
    removePendingInvite(c.db, { tripId: 't1', name: 'DANA' });
    expect(listPendingInvites(c.db)).toHaveLength(1);

    setMeta(c.db, META_KEYS.pendingInvites, '{not json');
    expect(listPendingInvites(c.db)).toEqual([]);
    expect(getMeta(c.db, META_KEYS.pendingInvites)).toBe('{not json');
  });
});
