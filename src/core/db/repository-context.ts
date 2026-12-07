import type { Clock } from '@/core/platform/clock';
import type { IdGenerator } from '@/core/platform/ids';

import type { AppDatabase, DbExecutor } from './types';
import { err, type Err, type Result } from '@/shared/lib/result';

/** Everything a repository needs, injected by the composition root (or a test). */
export type RepositoryContext = {
  readonly db: AppDatabase;
  readonly ids: IdGenerator;
  /** Monotonic LWW clock for `updated_at`. */
  readonly clock: Clock;
  /** Plain wall clock for bookkeeping (outbox `created_at`). */
  readonly wallClock: () => number;
  readonly deviceId: string;
  /** Called after every committed write, e.g. to schedule a sync. */
  readonly onCommitted?: () => void;
};

class Rollback<E> extends Error {
  constructor(readonly result: Err<E>) {
    super('rollback');
  }
}

/**
 * Runs a write in one transaction. Returning an `Err` rolls the whole transaction back
 * (nothing half-written, nothing enqueued); any thrown error does the same and propagates.
 */
export function runWrite<T, E>(ctx: RepositoryContext, work: (tx: DbExecutor) => Result<T, E>): Result<T, E> {
  try {
    const result = ctx.db.transaction((tx) => {
      const outcome = work(tx);
      if (!outcome.ok) throw new Rollback(outcome);
      return outcome;
    });
    ctx.onCommitted?.();
    return result;
  } catch (error) {
    if (error instanceof Rollback) return error.result as Err<E>;
    throw error;
  }
}

export const failWith = err;
