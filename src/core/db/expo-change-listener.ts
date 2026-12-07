import { addDatabaseChangeListener } from 'expo-sqlite';

import type { ChangeSource } from './change-source';

/**
 * Bridges expo-sqlite's global row-change events into a ChangeSource. The native listener
 * fires for every database opened with `enableChangeListener`, so events are filtered to
 * the client database file (the simulated server has its own file).
 */
export function connectExpoChangeListener(source: ChangeSource, databaseName: string): () => void {
  const subscription = addDatabaseChangeListener((event) => {
    if (event.databaseFilePath.endsWith(databaseName)) source.notify(event.tableName);
  });
  return () => subscription.remove();
}
