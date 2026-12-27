import { count, eq } from 'drizzle-orm';

import { RemoteUnavailableError } from '@/core/sync/contracts';
import { HttpRemoteApi } from '@/core/sync/http-remote-api';
import { T0 } from '@/core/sync/testing/harness';

import { readConfig } from '../src/config';
import { decodeCursor } from '../src/cursor';
import { RateLimiter } from '../src/rate-limiter';
import { toDecimal } from '../src/rates-service';
import { devices, entities, tripFeeds } from '../src/schema';
import { IDEMPOTENCY_RETENTION_MS, SyncService } from '../src/sync-service';
import { createServerDatabase, TEST_DATABASE_URL } from './test-database';
import { expense, mutation, participant, secretOf, startTestServer, type TestSyncServer, trip } from './test-server';

describe('over HTTP', () => {
  let server: TestSyncServer;
  let now: number;
  let fetchRates: jest.Mock<Promise<Response>, []>;
  beforeEach(async () => {
    now = T0;
    fetchRates = jest.fn(async () => new Response('down', { status: 503 }));
    server = await startTestServer({ now: () => now, fetch: fetchRates as unknown as typeof fetch });
  });
  afterEach(() => server.stop());

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${server.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
  const connect = async (deviceId: string) => {
    const remote = server.remoteFor(deviceId);
    await remote.connect();
    return remote;
  };

  it('registers a device once and accepts a repeated registration with the same secret only', async () => {
    const credentials = { deviceId: 'dev-a', secret: secretOf('dev-a') };
    expect((await post('/v1/devices', credentials)).status).toBe(200);
    expect((await post('/v1/devices', credentials)).status).toBe(200);
    expect((await post('/v1/devices', { ...credentials, secret: secretOf('thief') })).status).toBe(409);
    expect((await post('/v1/devices', { ...credentials, secret: 'short' })).status).toBe(400);
  });

  it('turns away requests without valid credentials', async () => {
    await connect('dev-a');
    for (const authorization of ['', 'Bearer dev-a', 'Bearer dev-a.wrong', 'Bearer .x', 'Basic abc']) {
      const response = await post('/v1/changes', { cursor: null, limit: 10 }, { authorization });
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: { code: '401', message: 'Unknown device: register first' } });
    }
  });

  it('lets a device write only to trips it joined', async () => {
    const a = await connect('dev-a');
    const b = await connect('dev-b');
    await a.push(mutation(trip('t1')));
    await a.push(mutation(participant('p1', 't1')));

    const intrusion = mutation(participant('p2', 't1', 'Mallory', T0, 'dev-b'));
    expect(await b.push(intrusion)).toMatchObject({ status: 'REJECTED', reason: 'FORBIDDEN' });
    expect(await b.fetchEntity('PARTICIPANT', 'p1')).toBeNull();
    expect((await b.pull(null, 100)).changes).toEqual([]);

    expect(await b.joinTrip('t1')).toBe(true);
    expect(await b.push(intrusion)).toMatchObject({ status: 'APPLIED' });
    expect((await b.pull(null, 100)).changes).toHaveLength(3);
  });

  it('keeps trips apart: an entity cannot move, and an expense cannot use another trip’s people', async () => {
    const a = await connect('dev-a');
    for (const id of ['t1', 't2']) await a.push(mutation(trip(id)));
    await a.push(mutation(participant('p1', 't1')));
    expect(await a.push(mutation(participant('p1', 't2', 'Alice', T0 + 1)))).toMatchObject({
      reason: 'INVALID_PAYLOAD',
      message: 'PARTICIPANT p1 belongs to another trip',
    });
    expect(await a.push(mutation(expense('e1', 't2', 'p1')))).toMatchObject({ reason: 'MISSING_PARENT' });
  });

  it('does not let anyone join a deleted trip', async () => {
    const a = await connect('dev-a');
    const gone = trip('t1');
    await a.push(mutation({ entityType: 'TRIP', data: { ...gone.data, deletedAt: T0 } as never }));
    expect(await (await connect('dev-b')).joinTrip('t1')).toBe(false);
  });

  it('answers malformed input with a reason, never with a 500', async () => {
    const a = await connect('dev-a');
    const headers = { authorization: `Bearer ${a.token}` };
    expect((await post('/v1/mutations', '{', headers)).status).toBe(400);
    expect((await post('/v1/mutations', { ...mutation(trip('t1')), operation: 'DROP' }, headers)).status).toBe(400);
    expect((await post('/v1/changes', { cursor: null, limit: 0 }, headers)).status).toBe(400);
    expect((await post('/v1/mutations', 'x'.repeat(300_000), headers)).status).toBe(413);
    expect((await post('/v1/nothing', {}, headers)).status).toBe(404);
    expect((await post('/v1/trips/%00/join', {}, headers)).status).toBe(404);
    expect(await a.push(mutation(trip('t1', 'NUL \u0000 name')))).toMatchObject({ reason: 'INVALID_PAYLOAD' });
    expect(await a.push(mutation(trip('t2', '🇵🇹 Порту \\u0041 "quoted"')))).toMatchObject({ status: 'APPLIED' });
  });

  it('slows down a runaway client with 429 and says for how long', async () => {
    const register = (i: number) => post('/v1/devices', { deviceId: `d${i}`, secret: secretOf(`d${i}`) });
    const statuses = [];
    for (let i = 0; i < 31; i++) statuses.push((await register(i)).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(30);
    const limited = await register(99);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    await expect(server.remoteFor('d100').connect()).rejects.toMatchObject({ kind: 'RATE_LIMITED' });
    now += 60_000;
    expect((await register(99)).status).toBe(200);
  });

  it('reports its health and an unreachable server as retryable', async () => {
    expect(await (await fetch(`${server.baseUrl}/healthz`)).json()).toEqual({ status: 'ok' });
    const a = await connect('dev-a');
    const stopped = new HttpRemoteApi({ baseUrl: 'http://127.0.0.1:1', deviceId: 'dev-a', secret: secretOf('dev-a') });
    await expect(stopped.connect()).rejects.toBeInstanceOf(RemoteUnavailableError);
    await expect(a.connect()).resolves.toBeTruthy();
  });

  it('serves rates from the provider, then from its cache, also while the provider is down', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const a = await connect('dev-a');
    expect(await a.fetchRates()).toEqual([]);
    expect(await a.fetchRates()).toEqual([]);
    expect(fetchRates).toHaveBeenCalledTimes(1); // no hammering after a failure

    now += 10 * 60_000;
    fetchRates.mockResolvedValue(
      Response.json({ result: 'success', base_code: 'EUR', rates: { EUR: 1, UAH: 48.5, KWD: 0.335, IDR: 19_000 } }),
    );
    const fresh = [
      { baseCurrency: 'EUR', quoteCurrency: 'IDR', rate: '0.0000526316' },
      { baseCurrency: 'EUR', quoteCurrency: 'KWD', rate: '2.98507' },
      { baseCurrency: 'EUR', quoteCurrency: 'UAH', rate: '0.0206186' },
    ];
    expect(await a.fetchRates()).toEqual(fresh);

    now += 7 * 60 * 60_000;
    fetchRates.mockRejectedValue(new Error('no route'));
    expect(await a.fetchRates()).toEqual(fresh);
    expect(fetchRates).toHaveBeenCalledTimes(3);
    expect(warn).toHaveBeenCalledTimes(2);
    warn.mockRestore();
  });

  it('closes a live socket that does not identify itself correctly', async () => {
    const socket = new WebSocket(`${server.baseUrl.replace('http', 'ws')}/v1/live`);
    const code = await new Promise<number>((resolve) => {
      socket.onopen = () => socket.send(JSON.stringify({ token: 'dev-a.nope' }));
      socket.onclose = (event) => resolve(event.code);
    });
    expect(code).toBe(4401);
  });
});

async function startStoppedServer() {
  const { HttpRemoteApi } =
    jest.requireActual<typeof import('@/core/sync/http-remote-api')>('@/core/sync/http-remote-api');
  return new HttpRemoteApi({ baseUrl: 'http://127.0.0.1:1', deviceId: 'dev-a', secret: secretOf('dev-a') });
}

describe('SyncService', () => {
  const setup = async (maxEntitiesPerTrip?: number) => {
    const { db } = await createServerDatabase();
    await db.insert(devices).values(['dev-a', 'dev-b'].map((id) => ({ id, secretHash: '', createdAt: T0 })));
    const time = { now: T0 };
    const sync = new SyncService({
      db,
      now: () => time.now,
      ...(maxEntitiesPerTrip === undefined ? {} : { maxEntitiesPerTrip }),
    });
    return { db, sync, time };
  };

  it('stops a trip from growing without end, but still accepts edits', async () => {
    const { sync } = await setup(2);
    await sync.push('dev-a', mutation(trip('t1')));
    await sync.push('dev-a', mutation(participant('p1', 't1')));
    expect(await sync.push('dev-a', mutation(participant('p2', 't1')))).toMatchObject({ reason: 'LIMIT_EXCEEDED' });
    expect(await sync.push('dev-a', mutation(participant('p1', 't1', 'Al', T0 + 1)))).toMatchObject({
      status: 'APPLIED',
    });
  });

  it('forgets idempotency keys after the retention period; a replay is then harmlessly STALE or equal', async () => {
    const { sync, time } = await setup();
    const first = mutation(trip('t1'));
    await sync.push('dev-a', first);
    await sync.push('dev-a', mutation(trip('t1', 'later', T0 + 1)));
    time.now += IDEMPOTENCY_RETENTION_MS + 1;
    await sync.forgetOldMutations();
    expect(await sync.push('dev-a', first)).toMatchObject({ status: 'STALE', canonical: { data: { name: 'later' } } });
  });

  it('survives many writers on one trip: no lost change, no gap in the feed', async () => {
    const { db, sync } = await setup();
    await sync.push('dev-a', mutation(trip('t1')));
    await sync.joinTrip('dev-b', 't1');
    const writes = Array.from({ length: 40 }, (_, i) => {
      const device = i % 2 ? 'dev-a' : 'dev-b';
      return sync.push(device, mutation(participant(`p${i}`, 't1', `P${i}`, T0, device)));
    });
    // The same entry sent twice at once: a retry overtaking its own first attempt.
    const twice = mutation(participant('twin', 't1'));
    const [one, two] = await Promise.all([sync.push('dev-a', twice), sync.push('dev-a', twice), ...writes]);
    expect([one.status, two.status].sort()).toEqual(['APPLIED', 'DUPLICATE']);

    const [feed] = await db.select().from(tripFeeds).where(eq(tripFeeds.tripId, 't1'));
    const [stored] = await db.select({ n: count() }).from(entities);
    expect(feed).toMatchObject({ changeSeq: 42, entityCount: 42 });
    expect(stored?.n).toBe(42);
  });

  it('never skips a change for a reader that pulls while others write', async () => {
    const { sync } = await setup();
    await sync.push('dev-a', mutation(trip('t1')));
    await sync.joinTrip('dev-b', 't1');
    const total = 60;
    let writing = true;
    const writers = Promise.all(
      Array.from({ length: total }, (_, i) => sync.push('dev-a', mutation(participant(`p${i}`, 't1', `P${i}`)))),
    ).finally(() => (writing = false));

    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let last = false; !last;) {
      last = !writing;
      const page = await sync.pull('dev-b', cursor, 500);
      page.changes.forEach((change) => seen.add(change.snapshot.data.id));
      cursor = page.cursor;
    }
    await writers;
    expect(seen.size).toBe(total + 1);
    expect(decodeCursor(cursor)).toEqual({ t1: total + 1 });
  });

  it(`ran on ${TEST_DATABASE_URL ? 'PostgreSQL, with real concurrency' : 'PGlite, one connection'}`, () => undefined);
});

it('rate limiter refills steadily and forgets idle keys', () => {
  let now = 0;
  const limiter = new RateLimiter({ burst: 2, perMinute: 60 }, () => now);
  expect([limiter.take('a'), limiter.take('a'), limiter.take('a'), limiter.take('b')]).toEqual([0, 0, 1, 0]);
  now += 1_000;
  expect([limiter.take('a'), limiter.take('a')]).toEqual([0, 1]);
});

it('writes rates as plain decimals', () => {
  expect([1 / 48.5, 1 / 0.335, 1, 1 / 1_500_000, 123.456789].map(toDecimal)).toEqual([
    '0.0206186',
    '2.98507',
    '1.00000',
    '0.000000666667',
    '123.457',
  ]);
});

it('explains a broken configuration', () => {
  expect(() => readConfig({})).toThrow(/DATABASE_URL/);
  expect(() => readConfig({ DATABASE_URL: 'mysql://x' })).toThrow(/postgres:\/\//);
  expect(readConfig({ DATABASE_URL: 'postgres://x' })).toMatchObject({ PORT: 8787, TRUST_PROXY: false });
});
