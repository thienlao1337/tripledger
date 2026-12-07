/** Tables the UI can subscribe to. */
export type TableName =
  'trips' | 'participants' | 'expenses' | 'expense_splits' | 'sync_queue' | 'exchange_rates' | 'app_meta';

/**
 * Fan-out of "these tables changed" notifications with batching. SQLite reports one
 * event per affected row, so a transaction touching 20 rows would otherwise trigger
 * 20 re-reads; here all events in the same tick collapse into one notification per
 * subscriber, and subscribers only hear about the tables they declared.
 */
export type ChangeSource = {
  subscribe(tables: readonly TableName[], onChange: () => void): () => void;
  /**
   * Monotonic version of a set of tables: changes (once per batch) whenever any of them
   * changed. A primitive, so it is a valid `useSyncExternalStore` snapshot.
   */
  version(tables: readonly TableName[]): number;
  /** Feed a raw row-change event (from the native listener or a test). */
  notify(tableName: string): void;
};

export function createChangeSource(
  schedule: (flush: () => void) => void = (flush) => setTimeout(flush, 0),
): ChangeSource {
  const subscribers = new Set<{ tables: ReadonlySet<string>; onChange: () => void }>();
  const versions = new Map<string, number>();
  let dirty = new Set<string>();
  let scheduled = false;

  const flush = () => {
    scheduled = false;
    const changed = dirty;
    dirty = new Set();
    for (const table of changed) versions.set(table, (versions.get(table) ?? 0) + 1);
    for (const subscriber of [...subscribers]) {
      for (const table of changed) {
        if (subscriber.tables.has(table)) {
          subscriber.onChange();
          break;
        }
      }
    }
  };

  return {
    subscribe(tables, onChange) {
      const subscriber = { tables: new Set<string>(tables), onChange };
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
    version(tables) {
      let total = 0;
      for (const table of tables) total += versions.get(table) ?? 0;
      return total;
    },
    notify(tableName) {
      dirty.add(tableName);
      if (!scheduled) {
        scheduled = true;
        schedule(flush);
      }
    },
  };
}
