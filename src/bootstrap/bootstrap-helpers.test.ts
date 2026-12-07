import { createTestDatabase } from '@/core/db/testing/create-test-database';
import { tripFixture } from '@/core/db/testing/fixtures';
import { trips } from '@/core/db/schema';
import { createSequentialIds } from '@/core/platform/ids';

import { getOrCreateDeviceId, readClockFloor } from './bootstrap-helpers';

describe('bootstrap helpers', () => {
  it('creates the device id once and then keeps it', () => {
    const t = createTestDatabase();
    const ids = createSequentialIds('device');
    expect(getOrCreateDeviceId(t.db, ids)).toBe('device-0001');
    expect(getOrCreateDeviceId(t.db, ids)).toBe('device-0001');
    t.close();
  });

  it('seeds the clock from the newest stored timestamp (0 when empty)', () => {
    const t = createTestDatabase();
    expect(readClockFloor(t.db)).toBe(0);
    t.db
      .insert(trips)
      .values(tripFixture({ createdAt: 5, updatedAt: 42 }))
      .run();
    expect(readClockFloor(t.db)).toBe(42);
    t.close();
  });
});
