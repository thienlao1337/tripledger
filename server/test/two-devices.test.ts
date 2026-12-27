import { getMeta, META_KEYS } from '@/core/db/app-meta';
import { LiveConnection } from '@/core/sync/live-connection';
import {
  createManualTime,
  createTestClient,
  createTestServer,
  type ManualTime,
  type TestClient,
  unwrap,
} from '@/core/sync/testing/harness';
import {
  listPendingInvites,
  resolvePendingInvites,
  savePendingInvite,
} from '@/features/invites/data/pending-invites-repository';

import { startTestServer, type TestSyncServer } from './test-server';

/** The app's repositories and sync engine on two "phones", talking to the server over HTTP. */
let time: ManualTime;
let server: TestSyncServer;
const cleanups: (() => void)[] = [];

beforeEach(async () => {
  time = createManualTime();
  server = await startTestServer({ now: () => time.value });
});
afterEach(async () => {
  cleanups.splice(0).forEach((cleanup) => cleanup());
  await server.stop();
});

function phone(deviceId: string): TestClient {
  const client: TestClient = createTestClient({
    deviceId,
    time,
    remote: server.remoteFor(deviceId),
    pendingJoins: () => listPendingInvites(client.db).map((invite) => invite.tripId),
  });
  cleanups.push(() => client.close());
  return client;
}

async function sync(...clients: TestClient[]) {
  for (const client of clients) {
    time.advance(1_000);
    expect(await client.engine.requestSync()).toMatchObject({ outcome: 'SYNCED', rejected: 0, error: null });
    resolvePendingInvites(client.db, client.trips);
  }
}

function createTrip(client: TestClient) {
  const { tripId, selfParticipantId: alice } = unwrap(
    client.trips.createTrip({ name: 'Porto', baseCurrency: 'EUR', ownerName: 'Alice' }),
  );
  return { tripId, alice };
}

function addDinner(client: TestClient, tripId: string, payerId: string, amountMinor = 3000) {
  const people = client.trips.listParticipants(tripId).map((p) => p.id);
  return unwrap(
    client.expenses.createExpense(tripId, {
      description: 'Dinner',
      category: 'FOOD',
      amountMinor,
      currency: 'EUR',
      payerId,
      occurredOn: '2026-12-01',
      split: { mode: 'EQUAL', participantIds: people },
    }),
  ).expenseId;
}

const names = (client: TestClient, tripId: string) =>
  client.trips
    .listParticipants(tripId)
    .map((p) => p.displayName)
    .sort();

it('an invited phone joins a trip that existed long before, and both converge', async () => {
  const a = phone('dev-a');
  const { tripId, alice } = createTrip(a);
  addDinner(a, tripId, alice);
  await sync(a);

  // B already uses the app: its cursor has moved past the moment the trip was created.
  const b = phone('dev-b');
  createTrip(b);
  await sync(b);
  expect(b.trips.getTrip(tripId)).toBeNull();

  savePendingInvite(b.db, { tripId, name: 'Bob', savedAt: time.value });
  await sync(b, b, a);

  expect(names(b, tripId)).toEqual(['Alice', 'Bob']);
  expect(names(a, tripId)).toEqual(['Alice', 'Bob']);
  expect(b.expenses.listExpenses(tripId)).toHaveLength(1);
  // Each phone knows who holds it, although "SELF" on the wire is the creator everywhere.
  const me = (client: TestClient) => client.trips.listParticipants(tripId).find((p) => p.isSelf)?.displayName;
  expect([me(a), me(b)]).toEqual(['Alice', 'Bob']);
});

it('a phone sees nothing of trips it was not invited to', async () => {
  const a = phone('dev-a');
  const { tripId } = createTrip(a);
  await sync(a);
  const stranger = phone('dev-x');
  await sync(stranger);
  expect(stranger.trips.getTrip(tripId)).toBeNull();
  expect(await server.remoteFor('dev-x').fetchEntity('TRIP', tripId)).toBeNull();
});

it('edits made offline on both phones resolve to the later one everywhere', async () => {
  const a = phone('dev-a');
  const { tripId } = createTrip(a);
  await sync(a);
  const b = phone('dev-b');
  savePendingInvite(b.db, { tripId, name: 'Bob', savedAt: time.value });
  await sync(b, b);

  a.network.online = false;
  b.network.online = false;
  unwrap(a.trips.renameTrip(tripId, 'Porto and Lisbon'));
  time.advance(5_000);
  unwrap(b.trips.renameTrip(tripId, 'Portugal'));
  a.network.online = true;
  b.network.online = true;
  await sync(b, a, b);

  expect(a.trips.getTrip(tripId)?.name).toBe('Portugal');
  expect(b.trips.getTrip(tripId)?.name).toBe('Portugal');
});

it('moves everything from demo mode to a real server', async () => {
  const demo = createTestServer(time);
  cleanups.push(() => demo.database.close());
  let remote: Parameters<typeof createTestClient>[0]['remote'] = demo.remote;
  // The app restarts with a server address: same database, different RemoteApi.
  const switching = {
    connect: () => remote!.connect(),
    joinTrip: (id: string) => remote!.joinTrip(id),
    push: (m: never) => remote!.push(m),
    pull: (cursor: string | null, limit: number) => remote!.pull(cursor, limit),
    fetchEntity: (type: never, id: string) => remote!.fetchEntity(type, id),
    fetchRates: () => remote!.fetchRates(),
  };
  const a = createTestClient({ deviceId: 'dev-a', time, remote: switching });
  cleanups.push(() => a.close());
  const { tripId, alice } = createTrip(a);
  const removed = addDinner(a, tripId, alice);
  addDinner(a, tripId, alice, 4500);
  await sync(a);
  unwrap(a.expenses.deleteExpense(removed));
  await sync(a);
  expect(a.engine.counts().total).toBe(0);

  remote = server.remoteFor('dev-a');
  await sync(a);

  const b = phone('dev-b');
  savePendingInvite(b.db, { tripId, name: 'Bob', savedAt: time.value });
  await sync(b);
  expect(b.expenses.listExpenses(tripId).map((e) => e.amountMinor)).toEqual([4500]);
});

it('uploads everything again when the server lost its database', async () => {
  const a = phone('dev-a');
  const { tripId, alice } = createTrip(a);
  addDinner(a, tripId, alice);
  await sync(a);
  const before = getMeta(a.db, META_KEYS.serverId);

  await server.stop();
  server = await startTestServer({ now: () => time.value });
  const restarted = createTestClientOn(a);
  await sync(restarted);

  expect(getMeta(a.db, META_KEYS.serverId)).not.toBe(before);
  expect(await server.remoteFor('dev-a').fetchEntity('TRIP', tripId)).not.toBeNull();
});

/** The same phone after an app restart, now reaching whatever runs at the server's address. */
function createTestClientOn(client: TestClient): TestClient {
  const fresh = createTestClient({ deviceId: 'dev-a', time, remote: server.remoteFor('dev-a'), database: client });
  return fresh;
}

it('nudges the other phones of a trip the moment something changes, and nobody else', async () => {
  const a = phone('dev-a');
  const { tripId, alice } = createTrip(a);
  await sync(a);
  const b = phone('dev-b');
  savePendingInvite(b.db, { tripId, name: 'Bob', savedAt: time.value });
  await sync(b, b);
  const x = phone('dev-x');
  await sync(x);

  const nudges = { a: 0, b: 0, x: 0 };
  const listen = async (key: keyof typeof nudges, deviceId: string) => {
    const connection = new LiveConnection({
      url: `${server.baseUrl.replace('http', 'ws')}/v1/live`,
      token: server.remoteFor(deviceId).token,
      onChange: () => nudges[key]++,
    });
    cleanups.push(() => connection.close());
    connection.open();
    await until(() => nudges[key] === 1); // the `ready` frame
  };
  await Promise.all([listen('a', 'dev-a'), listen('b', 'dev-b'), listen('x', 'dev-x')]);

  addDinner(a, tripId, alice);
  await sync(a);
  await until(() => nudges.b > 1);
  expect(nudges).toMatchObject({ a: 1, x: 1 });
});

async function until(condition: () => boolean, timeoutMs = 5_000): Promise<void> {
  const deadline = performance.now() + timeoutMs;
  while (!condition()) {
    if (performance.now() > deadline) throw new Error('Timed out');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
