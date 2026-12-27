import { z } from 'zod';

import { SYNC_ENTITY_TYPES, SYNC_OPERATIONS } from '@/core/db/enums';

import { type EntitySnapshot, parseEntitySnapshot, PUSH_REJECTION_REASONS } from './contracts';

/**
 * The HTTP shape of the sync protocol, shared by `HttpRemoteApi` and the server in `server/`:
 * each side parses what the other one sends with the schemas in this file.
 */

export const MAX_PULL_LIMIT = 500;

/** `entityType` decides which schema `data` must satisfy, so the pair is parsed together. */
export const EntitySnapshotSchema = z
  .object({ entityType: z.enum(SYNC_ENTITY_TYPES), data: z.unknown() })
  .transform((value, ctx): EntitySnapshot => {
    const snapshot = parseEntitySnapshot(value.entityType, value.data);
    if (snapshot) return snapshot;
    ctx.addIssue({ code: 'custom', message: `Invalid ${value.entityType} snapshot`, path: ['data'] });
    return z.NEVER;
  });

const ServerTime = z.number().int().nonnegative();

export const RegisterRequestSchema = z.object({
  deviceId: z.string().regex(/^[\w-]{1,64}$/),
  /** Chosen by the device and stored before the call, so a lost response can simply be retried. */
  secret: z.string().regex(/^[\w-]{32,128}$/),
});
export const RegisterResponseSchema = z.object({ serverId: z.string().min(1) });

/** The snapshot stays unparsed here: a bad one gets a verdict (REJECTED), not an HTTP 400. */
export const PushRequestSchema = z.object({
  idempotencyKey: z.string().regex(/^[\w-]{1,64}$/),
  operation: z.enum(SYNC_OPERATIONS),
  snapshot: z.object({ entityType: z.enum(SYNC_ENTITY_TYPES), data: z.unknown() }),
  clientTimestamp: z.number().int().nonnegative(),
  deviceId: z.string().min(1).max(64),
});
export type PushRequest = z.output<typeof PushRequestSchema>;

export const PushResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.enum(['APPLIED', 'DUPLICATE', 'STALE']),
    canonical: EntitySnapshotSchema,
    serverUpdatedAt: ServerTime,
  }),
  z.object({ status: z.literal('REJECTED'), reason: z.enum(PUSH_REJECTION_REASONS), message: z.string() }),
]);

export const RemoteChangeSchema = z.object({ snapshot: EntitySnapshotSchema, serverUpdatedAt: ServerTime });

export const PullRequestSchema = z.object({
  cursor: z.string().max(65_536).nullable(),
  limit: z.number().int().min(1).max(MAX_PULL_LIMIT),
});
export const PullResponseSchema = z.object({
  changes: z.array(RemoteChangeSchema),
  cursor: z.string().nullable(),
  hasMore: z.boolean(),
});

export const RatesResponseSchema = z.object({
  rates: z.array(
    z.object({
      baseCurrency: z.string().regex(/^[A-Z]{3}$/),
      quoteCurrency: z.string().regex(/^[A-Z]{3}$/),
      rate: z.string().regex(/^\d+(\.\d+)?$/),
    }),
  ),
});

/** Every non-2xx answer. */
export const ErrorResponseSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

/** First frame a client sends on `/v1/live`: browsers cannot set headers on a WebSocket. */
export const LiveHelloSchema = z.object({ token: z.string().min(1).max(256) });
/** Server frames carry no data, only "something changed": the client then pulls as usual. */
export const LiveMessageSchema = z.object({ type: z.enum(['ready', 'changed']) });

/** `Authorization: Bearer <deviceId>.<secret>` */
export const deviceToken = (deviceId: string, secret: string): string => `${deviceId}.${secret}`;
