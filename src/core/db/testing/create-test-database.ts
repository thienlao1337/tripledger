import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import path from 'node:path';

import * as schema from '../schema';
import type { AppDatabase } from '../types';

export const MIGRATIONS_FOLDER = path.resolve(__dirname, '../migrations');

export type TestDatabase = {
  /** Typed as the portable contract, exactly what repositories receive in the app. */
  db: AppDatabase;
  /** Driver-specific handle, for the rare test that needs it. */
  driver: BetterSQLite3Database<typeof schema>;
  /** Raw connection, for SQL that deliberately bypasses Drizzle's type safety. */
  sqlite: Database.Database;
  close: () => void;
};

/**
 * Fresh in-memory SQLite with the same pragmas and the same versioned migrations
 * the device uses. Test-only: never import from app code (better-sqlite3 is Node-only).
 */
export function createTestDatabase(): TestDatabase {
  const sqlite = new Database(':memory:');
  sqlite.pragma('foreign_keys = ON');
  const driver = drizzle(sqlite, { schema });
  migrate(driver, { migrationsFolder: MIGRATIONS_FOLDER });
  return { db: driver, driver, sqlite, close: () => sqlite.close() };
}
