import { createTestDatabase, type TestDatabase } from '@/core/db/testing/create-test-database';

import {
  enqueueMutation,
  type EnqueueParams,
  listEntries,
  markFailed,
  markInFlight,
  nextEntry,
  queueCounts,
  resetInFlight,
  retryFailed,
  scheduleRetry,
} from './outbox';

let t: TestDatabase;
beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.close());

let n = 0;
const op = (overrides: Partial<EnqueueParams>): EnqueueParams => ({
  id: `op-${++n}`,
  entityType: 'EXPENSE',
  entityId: 'e1',
  operation: 'UPDATE',
  payload: { v: n },
  clientTimestamp: 1000 + n,
  now: 1000 + n,
  ...overrides,
});

const shape = () => listEntries(t.db).map((e) => `${e.entityId}:${e.operation}:${e.status}`);

describe('enqueueMutation: compaction', () => {
  it('CREATE then UPDATE becomes a single CREATE carrying the newest snapshot', () => {
    enqueueMutation(t.db, op({ operation: 'CREATE', payload: { v: 'old' } }));
    expect(enqueueMutation(t.db, op({ operation: 'UPDATE', payload: { v: 'new' } }))).toMatchObject({
      kind: 'COMPACTED',
      operation: 'CREATE',
    });
    const [entry] = listEntries(t.db);
    expect(shape()).toEqual(['e1:CREATE:PENDING']);
    expect(entry?.payload).toEqual({ v: 'new' });
  });

  it('ten offline edits cost one request', () => {
    enqueueMutation(t.db, op({ operation: 'CREATE' }));
    for (let i = 0; i < 9; i++) enqueueMutation(t.db, op({ operation: 'UPDATE' }));
    expect(listEntries(t.db)).toHaveLength(1);
  });

  it('CREATE then DELETE cancels out: the server never needs to hear about it', () => {
    enqueueMutation(t.db, op({ operation: 'CREATE' }));
    expect(enqueueMutation(t.db, op({ operation: 'DELETE' }))).toEqual({ kind: 'CANCELLED' });
    expect(listEntries(t.db)).toEqual([]);
  });

  it('UPDATE then DELETE becomes DELETE', () => {
    enqueueMutation(t.db, op({ operation: 'UPDATE' }));
    enqueueMutation(t.db, op({ operation: 'DELETE' }));
    expect(shape()).toEqual(['e1:DELETE:PENDING']);
  });

  it('never rewrites an IN_FLIGHT entry: appends behind it instead', () => {
    enqueueMutation(t.db, op({ id: 'first', operation: 'CREATE' }));
    markInFlight(t.db, 'first');
    enqueueMutation(t.db, op({ operation: 'UPDATE' }));
    expect(shape()).toEqual(['e1:CREATE:IN_FLIGHT', 'e1:UPDATE:PENDING']);
  });

  it('never rewrites a FAILED entry', () => {
    enqueueMutation(t.db, op({ id: 'first', operation: 'CREATE' }));
    markFailed(t.db, 'first', 'MISSING_PARENT');
    enqueueMutation(t.db, op({ operation: 'UPDATE' }));
    expect(shape()).toEqual(['e1:CREATE:FAILED', 'e1:UPDATE:PENDING']);
  });

  it('keeps entries for different entities separate and in insertion order', () => {
    enqueueMutation(t.db, op({ entityType: 'TRIP', entityId: 't1', operation: 'CREATE' }));
    enqueueMutation(t.db, op({ entityType: 'PARTICIPANT', entityId: 'p1', operation: 'CREATE' }));
    enqueueMutation(t.db, op({ entityId: 'e1', operation: 'CREATE' }));
    expect(listEntries(t.db).map((e) => [e.seq, e.entityId])).toEqual([
      [1, 't1'],
      [2, 'p1'],
      [3, 'e1'],
    ]);
  });
});

describe('nextEntry: strict FIFO with backoff', () => {
  beforeEach(() => {
    enqueueMutation(t.db, op({ id: 'a', entityId: 'a', operation: 'CREATE' }));
    enqueueMutation(t.db, op({ id: 'b', entityId: 'b', operation: 'CREATE' }));
  });

  it('serves the lowest seq first', () => {
    expect(nextEntry(t.db, 0)).toMatchObject({ kind: 'READY', entry: { id: 'a' } });
  });

  it('blocks the whole queue while the head is backing off (children never overtake parents)', () => {
    scheduleRetry(t.db, 'a', 1, 5000, 'timeout');
    expect(nextEntry(t.db, 4999)).toMatchObject({ kind: 'BACKING_OFF', entry: { id: 'a' }, until: 5000 });
    expect(nextEntry(t.db, 5000)).toMatchObject({ kind: 'READY', entry: { id: 'a' } });
  });

  it('skips parked FAILED entries', () => {
    markFailed(t.db, 'a', 'rejected');
    expect(nextEntry(t.db, 0)).toMatchObject({ kind: 'READY', entry: { id: 'b' } });
  });

  it('is EMPTY when nothing is pending', () => {
    markFailed(t.db, 'a', 'x');
    markFailed(t.db, 'b', 'x');
    expect(nextEntry(t.db, 0)).toEqual({ kind: 'EMPTY' });
  });
});

describe('recovery and manual actions', () => {
  it('resets IN_FLIGHT entries left behind by a killed app', () => {
    enqueueMutation(t.db, op({ id: 'a', operation: 'CREATE' }));
    markInFlight(t.db, 'a');
    expect(resetInFlight(t.db)).toBe(1);
    expect(shape()).toEqual(['e1:CREATE:PENDING']);
  });

  it('retries FAILED entries with a fresh retry budget', () => {
    enqueueMutation(t.db, op({ id: 'a', operation: 'CREATE' }));
    markFailed(t.db, 'a', 'boom', 8);
    expect(retryFailed(t.db)).toBe(1);
    expect(listEntries(t.db)[0]).toMatchObject({ status: 'PENDING', retryCount: 0, nextAttemptAt: 0, lastError: null });
  });

  it('counts entries by status', () => {
    enqueueMutation(t.db, op({ id: 'a', entityId: 'a' }));
    enqueueMutation(t.db, op({ id: 'b', entityId: 'b' }));
    enqueueMutation(t.db, op({ id: 'c', entityId: 'c' }));
    markInFlight(t.db, 'b');
    markFailed(t.db, 'c', 'x');
    expect(queueCounts(t.db)).toEqual({ PENDING: 1, IN_FLIGHT: 1, FAILED: 1, total: 3 });
  });
});
