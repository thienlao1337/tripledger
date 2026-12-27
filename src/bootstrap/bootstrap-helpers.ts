import { max } from 'drizzle-orm';

import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import { expenses, participants, trips } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';
import type { IdGenerator } from '@/core/platform/ids';

/** A stable id for this installation: the LWW tie-breaker and `origin_device_id`. */
export function getOrCreateDeviceId(db: DbExecutor, ids: IdGenerator): string {
  const existing = getMeta(db, META_KEYS.deviceId);
  if (existing) return existing;
  const deviceId = ids.next();
  setMeta(db, META_KEYS.deviceId, deviceId);
  return deviceId;
}

/** The secret half of this device's credentials: two random UUIDs, made up here and never shown. */
export function getOrCreateDeviceSecret(db: DbExecutor, ids: IdGenerator): string {
  const existing = getMeta(db, META_KEYS.deviceSecret);
  if (existing) return existing;
  const secret = `${ids.next()}-${ids.next()}`;
  setMeta(db, META_KEYS.deviceSecret, secret);
  return secret;
}

/** Newest LWW stamp already stored: the monotonic clock never issues anything older. */
export function readClockFloor(db: DbExecutor): number {
  const newest = (table: typeof trips | typeof participants | typeof expenses) =>
    db
      .select({ value: max(table.updatedAt) })
      .from(table)
      .get()?.value ?? 0;
  return Math.max(newest(trips), newest(participants), newest(expenses));
}
