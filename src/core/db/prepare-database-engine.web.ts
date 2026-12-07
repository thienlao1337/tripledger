import { openDatabaseAsync } from 'expo-sqlite';

import { DATABASE_NAME } from './client';

let ready: Promise<Error | null> | null = null;

/**
 * Web: SQLite runs as WebAssembly in a worker, and the synchronous API that the
 * repositories use only works once that worker has loaded. One async open waits for it.
 * Memoised, so it is a stable promise for React's `use()`.
 */
export function prepareDatabaseEngine(): Promise<Error | null> {
  ready ??= openDatabaseAsync(DATABASE_NAME).then(
    () => null,
    (error: unknown) => (error instanceof Error ? error : new Error(String(error))),
  );
  return ready;
}
