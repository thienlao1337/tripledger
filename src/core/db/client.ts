import { drizzle, type ExpoSQLiteDatabase } from 'drizzle-orm/expo-sqlite';
import { openDatabaseSync } from 'expo-sqlite';

import * as schema from './schema';
import type { AppDatabase } from './types';

export const DATABASE_NAME = 'tripledger.db';

export type ExpoDatabase = ExpoSQLiteDatabase<typeof schema>;

let instance: ExpoDatabase | null = null;

/**
 * Lazily opens the single on-device database connection.
 *
 * - `enableChangeListener` feeds the ChangeSource behind `useDbQuery` (reactive UI after any write).
 * - WAL lets readers proceed while the sync worker writes.
 * - SQLite ships with foreign keys OFF per connection; we always turn them on.
 */
export function getDatabase(): ExpoDatabase {
  if (instance) return instance;
  const sqlite = openDatabaseSync(DATABASE_NAME, { enableChangeListener: true });
  sqlite.execSync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  instance = drizzle(sqlite, { schema });
  return instance;
}

/**
 * The portable handle handed to repositories. Typing the return value as
 * `AppDatabase` is also a compile-time proof that the Expo driver satisfies the
 * driver-agnostic contract the repositories (and their Node tests) rely on.
 */
export function getAppDatabase(): AppDatabase {
  return getDatabase();
}
