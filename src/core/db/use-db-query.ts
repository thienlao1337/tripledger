import { useCallback, useMemo, useSyncExternalStore } from 'react';

import type { ChangeSource, TableName } from './change-source';

export type DbQueryResult<T> =
  | { readonly status: 'ready'; readonly data: T; readonly error: null }
  | {
      readonly status: 'error';
      readonly data: undefined;
      readonly error: Error;
    };

function run<T>(read: () => T): DbQueryResult<T> {
  try {
    return { status: 'ready', data: read(), error: null };
  } catch (error) {
    return {
      status: 'error',
      data: undefined,
      error: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

/**
 * Live, synchronous database read for React.
 *
 * - Callers declare *every* table the read depends on (Drizzle's `useLiveQuery` only
 *   watches a query's main table, so joins and derived data like balances would go stale).
 * - `useSyncExternalStore` over a per-table version counter: no setState-in-effect, and
 *   no missed change between render and subscription.
 * - Re-reads when `version` or `queryKey` changes, never just because `read` is a new closure.
 * - Reads are synchronous, so the first render already has data: no empty flash.
 * - Re-reads happen at most once per batch of row changes (see ChangeSource).
 */
export function useDbQuery<T>(
  changes: ChangeSource,
  read: () => T,
  tables: readonly TableName[],
  /** Identifies the query's inputs (e.g. a tripId; a constant for parameterless reads). */
  queryKey: string,
): DbQueryResult<T> {
  const tableKey = tables.join(',');
  const subscribe = useCallback(
    (onChange: () => void) => changes.subscribe(tableKey.split(',') as TableName[], onChange),
    [changes, tableKey],
  );
  const getVersion = useCallback(() => changes.version(tableKey.split(',') as TableName[]), [changes, tableKey]);
  const version = useSyncExternalStore(subscribe, getVersion);

  // `queryKey` says *which* data `read` returns, `version` says the data underneath changed;
  // together they fully determine the result, so `read`'s per-render identity is irrelevant.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => run(read), [version, queryKey]);
}
