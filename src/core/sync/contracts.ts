import { z } from 'zod';

import {
  EXPENSE_CATEGORIES,
  EXPENSE_KINDS,
  FX_RATE_SOURCES,
  PARTICIPANT_KINDS,
  SPLIT_MODES,
  type SyncEntityType,
  type SyncOperation,
} from '@/core/db/enums';

/**
 * Snapshot schemas: the replicated shape of each aggregate. Used for the outbox payload,
 * the wire protocol, the simulated server and the real one (`server/`). Validated with Zod wherever they cross a
 * trust boundary (dequeued from disk, received from the network).
 * Local-only bookkeeping (`sync_state`, `server_updated_at`) is never part of a snapshot.
 */

const Id = z.string().min(1).max(64);
const Timestamp = z.number().int().nonnegative();

const versionFields = {
  createdAt: Timestamp,
  updatedAt: Timestamp,
  deletedAt: Timestamp.nullable(),
  originDeviceId: z.string().min(1).max(64),
};

export const TripSnapshotSchema = z.object({
  id: Id,
  name: z.string().min(1).max(80),
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  ...versionFields,
});

export const ParticipantSnapshotSchema = z.object({
  id: Id,
  tripId: Id,
  displayName: z.string().min(1).max(40),
  kind: z.enum(PARTICIPANT_KINDS),
  remoteUserRef: z.string().nullable(),
  ...versionFields,
});

export const ExpenseSplitSnapshotSchema = z.object({
  id: Id,
  participantId: Id,
  inputValue: z.number().int().nonnegative().nullable(),
  owedMinor: z.number().int().nonnegative(),
  owedBaseMinor: z.number().int().nonnegative(),
});

export const ExpenseSnapshotSchema = z
  .object({
    id: Id,
    tripId: Id,
    payerId: Id,
    kind: z.enum(EXPENSE_KINDS),
    description: z.string().min(1).max(120),
    category: z.enum(EXPENSE_CATEGORIES),
    amountMinor: z.number().int().positive(),
    currency: z.string().regex(/^[A-Z]{3}$/),
    fxRate: z.string().regex(/^\d+(\.\d+)?$/),
    fxRateSource: z.enum(FX_RATE_SOURCES),
    baseAmountMinor: z.number().int().positive(),
    splitMode: z.enum(SPLIT_MODES),
    occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    notes: z.string().nullable(),
    splits: z.array(ExpenseSplitSnapshotSchema).min(1),
    ...versionFields,
  })
  .refine((e) => e.splits.reduce((s, x) => s + x.owedMinor, 0) === e.amountMinor, {
    message: 'splits must sum to amountMinor',
    path: ['splits'],
  })
  .refine((e) => e.splits.reduce((s, x) => s + x.owedBaseMinor, 0) === e.baseAmountMinor, {
    message: 'base splits must sum to baseAmountMinor',
    path: ['splits'],
  });

export type TripSnapshot = z.infer<typeof TripSnapshotSchema>;
export type ParticipantSnapshot = z.infer<typeof ParticipantSnapshotSchema>;
export type ExpenseSnapshot = z.infer<typeof ExpenseSnapshotSchema>;

export type EntitySnapshot =
  | { readonly entityType: 'TRIP'; readonly data: TripSnapshot }
  | { readonly entityType: 'PARTICIPANT'; readonly data: ParticipantSnapshot }
  | { readonly entityType: 'EXPENSE'; readonly data: ExpenseSnapshot };

export type SnapshotData = EntitySnapshot['data'];

/** Validates untrusted snapshot data for a given entity type. */
export function parseEntitySnapshot(entityType: SyncEntityType, data: unknown): EntitySnapshot | null {
  switch (entityType) {
    case 'TRIP': {
      const parsed = TripSnapshotSchema.safeParse(data);
      return parsed.success ? { entityType, data: parsed.data } : null;
    }
    case 'PARTICIPANT': {
      const parsed = ParticipantSnapshotSchema.safeParse(data);
      return parsed.success ? { entityType, data: parsed.data } : null;
    }
    case 'EXPENSE': {
      const parsed = ExpenseSnapshotSchema.safeParse(data);
      return parsed.success ? { entityType, data: parsed.data } : null;
    }
  }
}

// ---------------------------------------------------------------------------
// Wire protocol
// ---------------------------------------------------------------------------

export type OutboundMutation = {
  /** The outbox entry id: replays with the same key are answered from the server's log. */
  readonly idempotencyKey: string;
  readonly operation: SyncOperation;
  readonly snapshot: EntitySnapshot;
  readonly clientTimestamp: number;
  readonly deviceId: string;
};

export type PushAccepted = {
  /** APPLIED: the server took our version. DUPLICATE: already processed this key. STALE: server holds a newer version. */
  readonly status: 'APPLIED' | 'DUPLICATE' | 'STALE';
  /** The server's version after processing: what every replica converges to. */
  readonly canonical: EntitySnapshot;
  readonly serverUpdatedAt: number;
};

/**
 * FORBIDDEN: this device never joined the trip. LIMIT_EXCEEDED: the trip is full.
 * The simulator only ever answers with the first two.
 */
export const PUSH_REJECTION_REASONS = ['INVALID_PAYLOAD', 'MISSING_PARENT', 'FORBIDDEN', 'LIMIT_EXCEEDED'] as const;
export type PushRejectionReason = (typeof PUSH_REJECTION_REASONS)[number];

export type PushRejected = {
  /** Permanent: retrying the same payload can never succeed. */
  readonly status: 'REJECTED';
  readonly reason: PushRejectionReason;
  readonly message: string;
};

export type PushResult = PushAccepted | PushRejected;

export type RemoteChange = { readonly snapshot: EntitySnapshot; readonly serverUpdatedAt: number };

export type PullResult = {
  readonly changes: readonly RemoteChange[];
  /** Opaque; pass back unchanged. */
  readonly cursor: string | null;
  readonly hasMore: boolean;
};

export type RemoteRate = { readonly baseCurrency: string; readonly quoteCurrency: string; readonly rate: string };

export interface RemoteApi {
  /**
   * Makes sure this device is known to the server and returns the server's identity. The engine
   * calls it first in every run: an identity it has not seen means "a different (or wiped)
   * server", which must receive everything this device holds.
   */
  connect(): Promise<string>;
  /** Asks for access to a trip by its id (from an invite link). False: the server has no such trip. */
  joinTrip(tripId: string): Promise<boolean>;
  push(mutation: OutboundMutation): Promise<PushResult>;
  pull(cursor: string | null, limit: number): Promise<PullResult>;
  /** The server's current copy of one entity, or null if it never received it. Used by "Discard". */
  fetchEntity(entityType: SyncEntityType, entityId: string): Promise<RemoteChange | null>;
  fetchRates(): Promise<readonly RemoteRate[]>;
}

/** Transient failure (no network, timeout, 5xx, 429). The worker retries with backoff. */
export class RemoteUnavailableError extends Error {
  constructor(
    readonly kind: 'OFFLINE' | 'TIMEOUT' | 'SERVER_ERROR' | 'RATE_LIMITED',
    message: string = kind,
  ) {
    super(message);
    this.name = 'RemoteUnavailableError';
  }
}
