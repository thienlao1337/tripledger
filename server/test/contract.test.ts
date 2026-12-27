import type { RemoteApi } from '@/core/sync/contracts';
import { createManualTime, createTestServer, T0 } from '@/core/sync/testing/harness';
import { MAX_CLOCK_SKEW_MS } from '@/core/sync/server-rules';

import { expense, mutation, participant, startTestServer, trip } from './test-server';

/**
 * One specification, two servers. The app is developed and tested against the simulator, so
 * the simulator is only worth something if the real server answers exactly the same.
 */
type Subject = { remote: RemoteApi; stop: () => Promise<void> | void };

const servers: [string, () => Promise<Subject>][] = [
  [
    'simulator',
    async () => {
      const server = createTestServer(createManualTime());
      return { remote: server.remote, stop: () => server.database.close() };
    },
  ],
  [
    'server',
    async () => {
      const server = await startTestServer();
      return { remote: server.remoteFor('dev-a'), stop: server.stop };
    },
  ],
];

describe.each(servers)('RemoteApi contract: %s', (_name, start) => {
  let subject: Subject;
  let remote: RemoteApi;
  beforeEach(async () => {
    subject = await start();
    remote = subject.remote;
    await remote.connect();
  });
  afterEach(() => subject.stop());

  it('keeps its identity', async () => {
    expect(await remote.connect()).toBe(await remote.connect());
  });

  it('applies a new entity and returns it from pull and fetchEntity', async () => {
    const result = await remote.push(mutation(trip('t1')));
    expect(result).toEqual({ status: 'APPLIED', canonical: trip('t1'), serverUpdatedAt: T0 });

    const page = await remote.pull(null, 100);
    expect(page).toMatchObject({ changes: [{ snapshot: trip('t1'), serverUpdatedAt: T0 }], hasMore: false });
    expect(await remote.fetchEntity('TRIP', 't1')).toEqual({ snapshot: trip('t1'), serverUpdatedAt: T0 });
    expect(await remote.fetchEntity('TRIP', 'unknown')).toBeNull();
  });

  it('answers a replayed key from its log, with the current version', async () => {
    const first = mutation(trip('t1'));
    await remote.push(first);
    await remote.push(mutation(trip('t1', 'Porto 2026', T0 + 1)));
    expect(await remote.push(first)).toMatchObject({
      status: 'DUPLICATE',
      canonical: { data: { name: 'Porto 2026' } },
    });
  });

  it('resolves conflicts by last write, then device id; deletions win', async () => {
    await remote.push(mutation(trip('t1', 'newer', T0 + 10, 'dev-m')));
    expect(await remote.push(mutation(trip('t1', 'older', T0 + 5)))).toMatchObject({
      status: 'STALE',
      canonical: { data: { name: 'newer' } },
    });
    expect(await remote.push(mutation(trip('t1', 'tie, larger device id', T0 + 10, 'dev-z')))).toMatchObject({
      status: 'APPLIED',
    });
    const deleted = trip('t1', 'deleted', T0 + 1);
    expect(
      await remote.push(
        mutation(
          { entityType: 'TRIP', data: { ...deleted.data, deletedAt: T0 + 1 } as never },
          { operation: 'DELETE' },
        ),
      ),
    ).toMatchObject({ status: 'APPLIED', canonical: { data: { deletedAt: T0 + 1 } } });
    expect(await remote.push(mutation(trip('t1', 'revived?', T0 + 99)))).toMatchObject({ status: 'STALE' });
  });

  it('rejects children of unknown parents, and accepts the same entry once they exist', async () => {
    const alice = mutation(participant('p1', 't1'));
    expect(await remote.push(alice)).toEqual({
      status: 'REJECTED',
      reason: 'MISSING_PARENT',
      message: 'Unknown trip t1',
    });
    await remote.push(mutation(trip('t1')));
    const dinner = mutation(expense('e1', 't1', 'p1'));
    expect(await remote.push(dinner)).toMatchObject({ reason: 'MISSING_PARENT', message: 'Unknown participant p1' });
    expect(await remote.push(alice)).toMatchObject({ status: 'APPLIED' });
    expect(await remote.push(dinner)).toMatchObject({ status: 'APPLIED' });
  });

  it('rejects a snapshot that breaks the rules of the domain', async () => {
    await remote.push(mutation(trip('t1')));
    await remote.push(mutation(participant('p1', 't1')));
    const broken = expense('e1', 't1', 'p1');
    const unbalanced = { entityType: 'EXPENSE', data: { ...broken.data, amountMinor: 3001 } } as typeof broken;
    expect(await remote.push(mutation(unbalanced))).toEqual({
      status: 'REJECTED',
      reason: 'INVALID_PAYLOAD',
      message: 'Invalid EXPENSE snapshot',
    });
  });

  it('clamps a clock that runs ahead', async () => {
    const future = T0 + MAX_CLOCK_SKEW_MS + 1;
    expect(await remote.push(mutation(trip('t1', 'from the future', future)))).toMatchObject({
      status: 'APPLIED',
      canonical: { data: { updatedAt: T0 } },
    });
  });

  it('pulls only what changed since the cursor, parents first', async () => {
    await remote.push(mutation(trip('t1')));
    await remote.push(mutation(participant('p1', 't1')));
    await remote.push(mutation(expense('e1', 't1', 'p1')));
    await remote.push(mutation(participant('p1', 't1', 'Alicia', T0 + 1)));
    await remote.push(mutation(trip('t1', 'Porto 2026', T0 + 1)));

    const first = await remote.pull(null, 100);
    expect(first.changes.map((c) => c.snapshot.data.id)).toEqual(['t1', 'p1', 'e1']);

    expect((await remote.pull(first.cursor, 100)).changes).toEqual([]);
    await remote.push(mutation(expense('e1', 't1', 'p1', T0 + 2)));
    const next = await remote.pull(first.cursor, 100);
    expect(next.changes.map((c) => c.snapshot.data.id)).toEqual(['e1']);
  });

  it('pages through several trips without losing or cutting off anything', async () => {
    for (const id of ['t1', 't2', 't3']) {
      await remote.push(mutation(trip(id)));
      await remote.push(mutation(participant(`${id}-p`, id)));
    }
    const seen = new Set<string>();
    let cursor: string | null = null;
    let pages = 0;
    for (;;) {
      const page = await remote.pull(cursor, 1);
      for (const change of page.changes) seen.add(change.snapshot.data.id);
      cursor = page.cursor;
      pages++;
      if (!page.hasMore) break;
    }
    expect([...seen].sort()).toEqual(['t1', 't1-p', 't2', 't2-p', 't3', 't3-p']);
    expect(pages).toBeGreaterThan(1);
  });

  it('starts over when it cannot read the cursor', async () => {
    await remote.push(mutation(trip('t1')));
    expect((await remote.pull('not a cursor', 100)).changes).toHaveLength(1);
  });

  it('knows which trips can be joined', async () => {
    await remote.push(mutation(trip('t1')));
    expect(await remote.joinTrip('t1')).toBe(true);
    expect(await remote.joinTrip('t2')).toBe(false);
  });
});
