import type { BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core';

import type * as schema from './schema';

export type DatabaseSchema = typeof schema;

/**
 * Driver-agnostic database handle used by every repository.
 *
 * Both the on-device driver (`drizzle-orm/expo-sqlite`) and the Node test driver
 * (`drizzle-orm/better-sqlite3`) are synchronous SQLite drivers, so repositories
 * written against this type run unchanged in the app and in Jest, against the
 * very same migrations.
 */
export type AppDatabase = BaseSQLiteDatabase<'sync', unknown, DatabaseSchema>;

/** The handle passed to `db.transaction(tx => ...)` callbacks. */
export type AppTransaction = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

/** Anything a repository can execute queries against: the db itself or an open transaction. */
export type DbExecutor = AppDatabase | AppTransaction;
