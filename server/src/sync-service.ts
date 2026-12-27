import { and, asc, eq, gt, inArray, lt, sql } from 'drizzle-orm';

import {
  type EntitySnapshot,
  parseEntitySnapshot,
  type PullResult,
  type PushRejectionReason,
  type PushResult,
  type RemoteChange,
} from '@/core/sync/contracts';
import type { SyncEntityType } from '@/core/db/enums';
import { pickWinner } from '@/core/sync/lww';
import {
  clampSkew,
  type EntityRef,
  missingParentMessage,
  parentsFirst,
  parentsOf,
  tripIdOf,
} from '@/core/sync/server-rules';
import type { PushRequest } from '@/core/sync/wire';

import { decodeCursor, encodeCursor, type FeedPositions } from './cursor';
import { CHANGES_CHANNEL, type ServerDatabase } from './database';
import { entities, memberships, processedMutations, tripFeeds } from './schema';

type Tx = Parameters<Parameters<ServerDatabase['transaction']>[0]>[0];
type StoredEntity = typeof entities.$inferSelect;

/** Far above any real trip; keeps one device from filling the database. */
export const DEFAULT_MAX_ENTITIES_PER_TRIP = 20_000;
/** Outbox entries are retried within minutes; a month covers a phone left in a drawer. */
export const IDEMPOTENCY_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

export type SyncServiceDeps = {
  readonly db: ServerDatabase;
  readonly now: () => number;
  readonly maxEntitiesPerTrip?: number;
};

/**
 * The replication protocol on PostgreSQL. The rules (LWW, parents, clock skew) are the
 * client's own modules; this file is only about storage, access and concurrency.
 *
 * Access: a trip id is a capability. It is 122 random bits, never listed anywhere, and
 * reaches others only inside an invite link, which an organiser can create offline. A device
 * joins by presenting it; from then on, memberships decide what it may read and write.
 */
export class SyncService {
  private readonly db: ServerDatabase;
  private readonly now: () => number;
  private readonly maxEntitiesPerTrip: number;

  constructor(deps: SyncServiceDeps) {
    this.db = deps.db;
    this.now = deps.now;
    this.maxEntitiesPerTrip = deps.maxEntitiesPerTrip ?? DEFAULT_MAX_ENTITIES_PER_TRIP;
  }

  async push(deviceId: string, request: PushRequest): Promise<PushResult> {
    const incoming = parseEntitySnapshot(request.snapshot.entityType, request.snapshot.data);
    // PostgreSQL cannot store NUL characters; without this check they would look like a server error.
    if (!incoming || JSON.stringify(incoming.data).includes('\\u0000')) {
      return rejected('INVALID_PAYLOAD', `Invalid ${request.snapshot.entityType} snapshot`);
    }
    return this.db.transaction((tx) => this.applyPush(tx, deviceId, request.idempotencyKey, incoming));
  }

  private async applyPush(
    tx: Tx,
    deviceId: string,
    idempotencyKey: string,
    incoming: EntitySnapshot,
  ): Promise<PushResult> {
    const { entityType } = incoming;
    const entityId = incoming.data.id;
    const tripId = tripIdOf(incoming);

    if (entityType === 'TRIP') await tx.insert(tripFeeds).values({ tripId }).onConflictDoNothing();
    // From here to the commit this device is the only writer of the trip (joining stays possible).
    const [feed] = await tx.select().from(tripFeeds).where(eq(tripFeeds.tripId, tripId)).for('no key update');
    if (!feed) return rejected('MISSING_PARENT', missingParentMessage({ entityType: 'TRIP', entityId: tripId }));
    // The creator becomes the first member. For a known trip, naming its id is the same proof as joining.
    if (entityType === 'TRIP') await this.addMember(tx, deviceId, tripId);
    if (!(await this.isMember(tx, deviceId, tripId))) {
      return rejected('FORBIDDEN', 'This device has not joined the trip');
    }

    const existing = await this.load(tx, { entityType, entityId });
    if (existing && existing.row.tripId !== tripId) {
      return rejected('INVALID_PAYLOAD', `${entityType} ${entityId} belongs to another trip`);
    }

    // Checked under the lock: a retry sent while the first attempt is still running waits for its verdict.
    const [firstTime] = await tx
      .insert(processedMutations)
      .values({ deviceId, idempotencyKey, processedAt: this.now() })
      .onConflictDoNothing()
      .returning({ key: processedMutations.idempotencyKey });
    if (!firstTime && existing) return accepted('DUPLICATE', existing.change);

    const missing = await this.missingParent(tx, incoming, tripId);
    if (missing) return this.rejectWithoutTrace(tx, deviceId, idempotencyKey, missing);
    if (!existing && feed.entityCount >= this.maxEntitiesPerTrip) {
      return this.rejectWithoutTrace(
        tx,
        deviceId,
        idempotencyKey,
        rejected('LIMIT_EXCEEDED', `A trip can hold ${this.maxEntitiesPerTrip} entries`),
      );
    }

    const candidate = clampSkew(incoming, this.now());
    if (existing && pickWinner(existing.change.snapshot.data, candidate.data) !== candidate.data) {
      return accepted('STALE', existing.change);
    }

    const change: RemoteChange = { snapshot: candidate, serverUpdatedAt: this.now() };
    const values = {
      entityType,
      entityId,
      tripId,
      data: candidate.data,
      changeSeq: feed.changeSeq + 1,
      serverUpdatedAt: change.serverUpdatedAt,
    };
    await tx
      .insert(entities)
      .values(values)
      .onConflictDoUpdate({ target: [entities.entityType, entities.entityId], set: values });
    await tx
      .update(tripFeeds)
      .set({ changeSeq: feed.changeSeq + 1, entityCount: feed.entityCount + (existing ? 0 : 1) })
      .where(eq(tripFeeds.tripId, tripId));
    // Delivered to listeners when (and only if) this transaction commits.
    await tx.execute(sql`select pg_notify(${CHANGES_CHANNEL}, ${JSON.stringify({ tripId, deviceId })})`);
    return accepted('APPLIED', change);
  }

  /** A rejected key must stay unused: "Retry" sends the same entry again once its parent arrived. */
  private async rejectWithoutTrace(
    tx: Tx,
    deviceId: string,
    idempotencyKey: string,
    verdict: PushResult,
  ): Promise<PushResult> {
    await tx
      .delete(processedMutations)
      .where(and(eq(processedMutations.deviceId, deviceId), eq(processedMutations.idempotencyKey, idempotencyKey)));
    return verdict;
  }

  /**
   * Everything that changed since the cursor in the trips this device belongs to. A page always
   * holds complete trips, parents first, so it can be applied on its own; `limit` decides when
   * to stop adding trips, not where to cut one.
   */
  async pull(deviceId: string, cursor: string | null, limit: number): Promise<PullResult> {
    return this.db.transaction(
      async (tx) => {
        const known = decodeCursor(cursor);
        const feeds = await tx
          .select({ tripId: tripFeeds.tripId, changeSeq: tripFeeds.changeSeq })
          .from(memberships)
          .innerJoin(tripFeeds, eq(tripFeeds.tripId, memberships.tripId))
          .where(eq(memberships.deviceId, deviceId))
          .orderBy(asc(memberships.joinedAt), asc(memberships.tripId));

        const positions: Record<string, number> = {};
        const changes: RemoteChange[] = [];
        let hasMore = false;
        for (const feed of feeds) {
          const from = readFrom(known, feed);
          if (from === feed.changeSeq || changes.length >= limit) {
            if (from !== feed.changeSeq) hasMore = true;
            positions[feed.tripId] = from;
            continue;
          }
          const rows = await tx
            .select()
            .from(entities)
            .where(and(eq(entities.tripId, feed.tripId), gt(entities.changeSeq, from)))
            .orderBy(asc(entities.changeSeq));
          changes.push(...parentsFirst(rows.flatMap((row) => toChange(row) ?? [])));
          positions[feed.tripId] = feed.changeSeq;
        }
        return { changes, cursor: encodeCursor(positions), hasMore };
      },
      // One snapshot for all statements: a feed's position and its rows must agree.
      { isolationLevel: 'repeatable read', accessMode: 'read only' },
    );
  }

  /** The current copy of an entity, or null if it does not exist *for this device*. */
  async fetchEntity(deviceId: string, entityType: SyncEntityType, entityId: string): Promise<RemoteChange | null> {
    const [row] = await this.db
      .select({ entity: entities })
      .from(entities)
      .innerJoin(memberships, and(eq(memberships.tripId, entities.tripId), eq(memberships.deviceId, deviceId)))
      .where(and(eq(entities.entityType, entityType), eq(entities.entityId, entityId)));
    return row ? toChange(row.entity) : null;
  }

  /** False when there is no such trip, or it was deleted. Joining twice is a no-op. */
  async joinTrip(deviceId: string, tripId: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const trip = await this.load(tx, { entityType: 'TRIP', entityId: tripId });
      if (!trip || trip.change.snapshot.data.deletedAt !== null) return false;
      await this.addMember(tx, deviceId, tripId);
      return true;
    });
  }

  /** The devices to nudge when a trip changes. */
  async membersOf(tripId: string): Promise<string[]> {
    const rows = await this.db
      .select({ deviceId: memberships.deviceId })
      .from(memberships)
      .where(eq(memberships.tripId, tripId));
    return rows.map((row) => row.deviceId);
  }

  async forgetOldMutations(): Promise<void> {
    await this.db
      .delete(processedMutations)
      .where(lt(processedMutations.processedAt, this.now() - IDEMPOTENCY_RETENTION_MS));
  }

  private async addMember(tx: Tx, deviceId: string, tripId: string): Promise<void> {
    await tx.insert(memberships).values({ deviceId, tripId, joinedAt: this.now() }).onConflictDoNothing();
  }

  private async isMember(tx: Tx, deviceId: string, tripId: string): Promise<boolean> {
    const rows = await tx
      .select({ tripId: memberships.tripId })
      .from(memberships)
      .where(and(eq(memberships.deviceId, deviceId), eq(memberships.tripId, tripId)));
    return rows.length > 0;
  }

  private async load(tx: Tx, ref: EntityRef): Promise<{ row: StoredEntity; change: RemoteChange } | null> {
    const [row] = await tx
      .select()
      .from(entities)
      .where(and(eq(entities.entityType, ref.entityType), eq(entities.entityId, ref.entityId)));
    const change = row ? toChange(row) : null;
    return row && change ? { row, change } : null;
  }

  /** Parents must exist *in the same trip*: an expense cannot point at another trip's people. */
  private async missingParent(tx: Tx, snapshot: EntitySnapshot, tripId: string): Promise<PushResult | null> {
    const parents = parentsOf(snapshot);
    if (parents.length === 0) return null;
    const rows = await tx
      .select({ entityType: entities.entityType, entityId: entities.entityId })
      .from(entities)
      .where(
        and(
          eq(entities.tripId, tripId),
          inArray(
            entities.entityId,
            parents.map((p) => p.entityId),
          ),
        ),
      );
    const missing = parents.find(
      (p) => !rows.some((row) => row.entityType === p.entityType && row.entityId === p.entityId),
    );
    return missing ? rejected('MISSING_PARENT', missingParentMessage(missing)) : null;
  }
}

/** A position ahead of the feed can only come from a database restored from a backup: read it all again. */
function readFrom(known: FeedPositions, feed: { tripId: string; changeSeq: number }): number {
  const position = known[feed.tripId] ?? 0;
  return position > feed.changeSeq ? 0 : position;
}

function toChange(row: StoredEntity): RemoteChange | null {
  const snapshot = parseEntitySnapshot(row.entityType, row.data);
  return snapshot ? { snapshot, serverUpdatedAt: row.serverUpdatedAt } : null;
}

const accepted = (status: 'APPLIED' | 'DUPLICATE' | 'STALE', change: RemoteChange): PushResult => ({
  status,
  canonical: change.snapshot,
  serverUpdatedAt: change.serverUpdatedAt,
});

const rejected = (reason: PushRejectionReason, message: string): PushResult => ({
  status: 'REJECTED',
  reason,
  message,
});
