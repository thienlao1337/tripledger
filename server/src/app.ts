import { upgradeWebSocket } from '@hono/node-server';
import { sql } from 'drizzle-orm';
import { type Context, Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { z } from 'zod';

import { SYNC_ENTITY_TYPES } from '@/core/db/enums';
import { LiveHelloSchema, PullRequestSchema, PushRequestSchema, RegisterRequestSchema } from '@/core/sync/wire';

import type { ServerDatabase } from './database';
import type { DeviceAuth } from './device-auth';
import type { LiveHub } from './live-hub';
import type { RateLimiter } from './rate-limiter';
import type { RatesService } from './rates-service';
import type { SyncService } from './sync-service';

/** One expense with every participant of a large group is a few kB. */
const MAX_BODY_BYTES = 256 * 1024;
const LIVE_HELLO_TIMEOUT_MS = 5_000;

export type AppDeps = {
  readonly db: ServerDatabase;
  readonly serverId: string;
  readonly auth: DeviceAuth;
  readonly sync: SyncService;
  readonly rates: RatesService;
  readonly hub: LiveHub;
  /** Per device. */
  readonly requestLimiter: RateLimiter;
  /** Per client address: registering is the only thing a stranger can do. */
  readonly registerLimiter: RateLimiter;
  readonly clientAddress: (c: Context) => string;
};

type Env = { Variables: { deviceId: string } };

export function createApp(deps: AppDeps): Hono<Env> {
  const app = new Hono<Env>();

  app.onError((error, c) => {
    if (error instanceof HTTPException) return fail(c, error.status, error.message);
    console.error(`${c.req.method} ${c.req.path}:`, error);
    return fail(c, 500, 'Internal server error');
  });

  app.get('/healthz', async (c) => {
    try {
      await deps.db.execute(sql`select 1`);
      return c.json({ status: 'ok' });
    } catch {
      return c.json({ status: 'database unreachable' }, 503);
    }
  });

  // Any origin may call: there are no cookies, so a foreign page has no credentials to abuse.
  app.use('/v1/*', cors({ origin: '*', allowHeaders: ['authorization', 'content-type'], maxAge: 86_400 }));
  app.use(
    '/v1/*',
    bodyLimit({
      maxSize: MAX_BODY_BYTES,
      onError: (c) => {
        c.header('Connection', 'close'); // the rest of the body is still on its way: do not reuse the socket
        return fail(c, 413, 'The request is too large');
      },
    }),
  );

  app.post('/v1/devices', async (c) => {
    throttle(deps.registerLimiter, deps.clientAddress(c), c);
    const { deviceId, secret } = await parseBody(c, RegisterRequestSchema);
    if (!(await deps.auth.register(deviceId, secret))) {
      throw new HTTPException(409, { message: 'This device id is already registered' });
    }
    return c.json({ serverId: deps.serverId });
  });

  app.get(
    '/v1/live',
    upgradeWebSocket(() => {
      let leave: (() => void) | null = null;
      let helloTimer: ReturnType<typeof setTimeout> | null = null;
      let closed = false;
      const stop = () => {
        closed = true;
        if (helloTimer) clearTimeout(helloTimer);
        leave?.();
        leave = null;
      };
      return {
        onOpen(_event, ws) {
          helloTimer = setTimeout(() => ws.close(4401, 'No token received'), LIVE_HELLO_TIMEOUT_MS);
        },
        async onMessage(event, ws) {
          if (leave || closed) return; // nothing to say after the hello
          const hello = parseHello(event.data);
          const deviceId = hello && (await deps.auth.authenticate(hello.token).catch(() => null));
          if (closed || leave) return;
          if (!deviceId) return ws.close(4401, 'Unknown device');
          if (helloTimer) clearTimeout(helloTimer);
          leave = deps.hub.add(deviceId, { send: (data) => ws.send(data) });
        },
        onClose: stop,
        onError: stop,
      };
    }),
  );

  const authenticated = createMiddleware<Env>(async (c, next) => {
    const token = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    const deviceId = token ? await deps.auth.authenticate(token) : null;
    if (!deviceId) throw new HTTPException(401, { message: 'Unknown device: register first' });
    throttle(deps.requestLimiter, deviceId, c);
    c.set('deviceId', deviceId);
    await next();
  });

  app.post('/v1/mutations', authenticated, async (c) => {
    const request = await parseBody(c, PushRequestSchema);
    return c.json(await deps.sync.push(c.get('deviceId'), request));
  });

  app.post('/v1/changes', authenticated, async (c) => {
    const { cursor, limit } = await parseBody(c, PullRequestSchema);
    return c.json(await deps.sync.pull(c.get('deviceId'), cursor, limit));
  });

  app.get('/v1/entities/:type/:id', authenticated, async (c) => {
    const type = z.enum(SYNC_ENTITY_TYPES).safeParse(c.req.param('type'));
    const change = type.success && (await deps.sync.fetchEntity(c.get('deviceId'), type.data, entityId(c)));
    if (!change) throw new HTTPException(404, { message: 'Not found' });
    return c.json(change);
  });

  app.post('/v1/trips/:id/join', authenticated, async (c) => {
    if (!(await deps.sync.joinTrip(c.get('deviceId'), entityId(c)))) {
      throw new HTTPException(404, { message: 'No such trip' });
    }
    return c.json({ joined: true });
  });

  app.get('/v1/rates', authenticated, async (c) => c.json({ rates: await deps.rates.list() }));

  app.all('/v1/*', (c) => fail(c, 404, 'No such endpoint'));
  return app;
}

function fail(c: Context, status: ContentfulStatusCode, message: string) {
  return c.json({ error: { code: String(status), message } }, status);
}

/** Ids are UUIDs in practice; this only keeps out what the database cannot even compare. */
function entityId(c: Context): string {
  const parsed = z
    .string()
    .regex(/^[\w-]{1,64}$/)
    .safeParse(c.req.param('id'));
  if (!parsed.success) throw new HTTPException(404, { message: 'Not found' });
  return parsed.data;
}

function throttle(limiter: RateLimiter, key: string, c: Context): void {
  const waitSeconds = limiter.take(key);
  if (waitSeconds === 0) return;
  c.header('Retry-After', String(waitSeconds));
  throw new HTTPException(429, { message: `Too many requests, try again in ${waitSeconds} s` });
}

async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: 'The body must be JSON' });
  }
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new HTTPException(400, { message: `${issue?.path.join('.') || 'body'}: ${issue?.message ?? 'invalid'}` });
}

function parseHello(data: unknown): z.output<typeof LiveHelloSchema> | null {
  if (typeof data !== 'string') return null;
  try {
    const parsed = LiveHelloSchema.safeParse(JSON.parse(data));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
