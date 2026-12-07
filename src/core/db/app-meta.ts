import { eq } from 'drizzle-orm';

import { appMeta } from './schema';
import type { DbExecutor } from './types';

export const META_KEYS = {
  deviceId: 'device_id',
  pullCursor: 'sync.pull_cursor',
  lastSyncedAt: 'sync.last_synced_at',
  demoSettings: 'demo.settings',
  ratesRefreshedAt: 'rates.refreshed_at',
  pendingInvites: 'invites.pending',
} as const;

export type MetaKey = (typeof META_KEYS)[keyof typeof META_KEYS];

export function getMeta(db: DbExecutor, key: MetaKey): string | null {
  return db.select({ value: appMeta.value }).from(appMeta).where(eq(appMeta.key, key)).get()?.value ?? null;
}

export function setMeta(db: DbExecutor, key: MetaKey, value: string): void {
  db.insert(appMeta).values({ key, value }).onConflictDoUpdate({ target: appMeta.key, set: { value } }).run();
}
