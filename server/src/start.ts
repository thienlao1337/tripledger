import type { AddressInfo } from 'node:net';

import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { type WebSocket, WebSocketServer } from 'ws';

import { createApp } from './app';
import type { Config } from './config';
import type { DatabaseHandle } from './database';
import { DeviceAuth, getServerId } from './device-auth';
import { LiveHub } from './live-hub';
import { RateLimiter } from './rate-limiter';
import { RatesService } from './rates-service';
import { SyncService } from './sync-service';
import { serveWebApp } from './web-app';

const HEARTBEAT_MS = 30_000;
const CLEANUP_MS = 6 * 60 * 60 * 1000;

export type RunningServer = { readonly port: number; readonly servesWebApp: boolean; stop(): Promise<void> };

export type StartOptions = {
  readonly database: DatabaseHandle;
  readonly config: Pick<Config, 'PORT' | 'WEB_DIR' | 'TRUST_PROXY'>;
  readonly now?: () => number;
  readonly fetch?: typeof fetch;
};

/** Composition root: builds the graph, listens, and returns how to stop it cleanly. */
export async function startServer({
  database,
  config,
  now = Date.now,
  ...options
}: StartOptions): Promise<RunningServer> {
  const { db } = database;
  const sync = new SyncService({ db, now });
  const hub = new LiveHub((tripId) => sync.membersOf(tripId));
  await database.listen((change) => {
    hub.announce(change).catch((error) => console.error('announce:', error));
  });

  const app = createApp({
    db,
    serverId: await getServerId(db),
    auth: new DeviceAuth(db, now),
    sync,
    rates: new RatesService({ db, now, fetch: options.fetch ?? fetch }),
    hub,
    requestLimiter: new RateLimiter({ burst: 600, perMinute: 600 }, now),
    registerLimiter: new RateLimiter({ burst: 30, perMinute: 10 }, now),
    clientAddress: (c) => {
      const forwarded = config.TRUST_PROXY ? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim() : undefined;
      return forwarded ?? getConnInfo(c).remote.address ?? 'unknown';
    },
  });
  const servesWebApp = serveWebApp(app, config.WEB_DIR);

  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const { server, port } = await new Promise<{ server: ReturnType<typeof serve>; port: number }>((resolve) => {
    const server = serve({ fetch: app.fetch, port: config.PORT, websocket: { server: sockets } }, (info: AddressInfo) =>
      resolve({ server, port: info.port }),
    );
  });

  const heartbeat = setInterval(() => checkSockets(sockets), HEARTBEAT_MS);
  const cleanup = setInterval(() => {
    sync.forgetOldMutations().catch((error) => console.error('cleanup:', error));
  }, CLEANUP_MS);

  return {
    port,
    servesWebApp,
    stop: async () => {
      clearInterval(heartbeat);
      clearInterval(cleanup);
      for (const socket of sockets.clients) socket.close(1001, 'Server is restarting');
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await database.close();
    },
  };
}

const silentSince = new WeakSet<WebSocket>();

/** Drops sockets that did not answer the previous ping: a phone that left the network never says goodbye. */
function checkSockets(server: WebSocketServer): void {
  for (const socket of server.clients) {
    if (silentSince.has(socket)) {
      socket.terminate();
      continue;
    }
    silentSince.add(socket);
    socket.once('pong', () => silentSince.delete(socket));
    socket.ping();
  }
}
