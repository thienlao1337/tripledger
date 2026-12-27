import { and, asc, desc, eq, gt, max } from 'drizzle-orm';

import type { SyncEntityType } from '@/core/db/enums';
import type { AppDatabase, DbExecutor } from '@/core/db/types';

import {
  type EntitySnapshot,
  type OutboundMutation,
  parseEntitySnapshot,
  type PullResult,
  type PushResult,
  type RemoteApi,
  type RemoteChange,
  type RemoteRate,
  RemoteUnavailableError,
} from '../contracts';
import { pickWinner } from '../lww';
import { clampSkew, missingParentMessage, parentsFirst, parentsOf } from '../server-rules';
import { ensureRemoteSchema, remoteEntities, remoteMutations } from './remote-schema';

export type FaultSettings = {
  /** Every call fails as if the device had no route to the server. */
  readonly offline: boolean;
  /** Added before every call. */
  readonly latencyMs: number;
  /** 0–1 chance that a call fails with a retryable 503. */
  readonly failureRate: number;
};

export const NO_FAULTS: FaultSettings = { offline: false, latencyMs: 0, failureRate: 0 };

export const SIMULATED_SERVER_ID = 'simulated';

export const SIMULATED_FOREIGN_DEVICE = 'sim-other-device';

/** Reference rates the server hands out (EUR per 1 unit of quote currency). */
const SERVER_RATES: readonly RemoteRate[] = [
  ['USD', '0.9180'],
  ['GBP', '1.1710'],
  ['UAH', '0.02205'],
  ['PLN', '0.2330'],
  ['CZK', '0.03985'],
  ['CHF', '1.0620'],
  ['HUF', '0.002540'],
  ['SEK', '0.08710'],
  ['NOK', '0.08460'],
  ['DKK', '0.13405'],
  ['TRY', '0.02650'],
  ['CAD', '0.6560'],
  ['AUD', '0.6010'],
  ['THB', '0.02690'],
  ['JPY', '0.006050'],
  ['KRW', '0.000660'],
  ['KWD', '2.9850'],
].map(([quoteCurrency, rate]) => ({ baseCurrency: 'EUR', quoteCurrency: quoteCurrency ?? '', rate: rate ?? '' }));

export type ServerEntity = {
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly serverSeq: number;
  readonly updatedAt: number;
  readonly originDeviceId: string;
  readonly deleted: boolean;
};

type Deps = {
  readonly db: AppDatabase;
  readonly now: () => number;
  readonly faults?: () => FaultSettings;
  readonly random?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
};

/**
 * A real server implementation that happens to run in-process: idempotency log,
 * server-side LWW (the same `pickWinner` as the client), referential checks,
 * clock-skew clamping and a change cursor. `HttpRemoteApi` implements the same contract
 * against the real server in `server/`; both answer to the same rules (`server-rules.ts`).
 */
export class SimulatedRemoteApi implements RemoteApi {
  private readonly db: AppDatabase;
  private readonly now: () => number;
  private readonly faults: () => FaultSettings;
  private readonly random: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly listeners = new Set<() => void>();
  private entitiesSnapshot: ServerEntity[] | null = null;

  constructor(deps: Deps) {
    this.db = deps.db;
    this.now = deps.now;
    this.faults = deps.faults ?? (() => NO_FAULTS);
    this.random = deps.random ?? Math.random;
    this.sleep = deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    ensureRemoteSchema(this.db);
  }

  async push(mutation: OutboundMutation): Promise<PushResult> {
    await this.network();
    return this.db.transaction((tx) => this.applyPush(tx, mutation));
  }

  async pull(cursor: string | null, limit: number): Promise<PullResult> {
    await this.network();
    const after = cursor === null ? 0 : Number.parseInt(cursor, 10) || 0;
    const rows = this.db
      .select()
      .from(remoteEntities)
      .where(gt(remoteEntities.serverSeq, after))
      .orderBy(asc(remoteEntities.serverSeq))
      .limit(limit + 1)
      .all();
    const page = rows.slice(0, limit);
    const last = page[page.length - 1];
    const changes = page.flatMap((row) => this.toChange(row.entityType, row.entityId) ?? []);
    return {
      changes: parentsFirst([...this.undeliveredParents(changes, last?.serverSeq ?? after), ...changes]),
      cursor: last ? String(last.serverSeq) : cursor,
      hasMore: rows.length > limit,
    };
  }

  /**
   * Parents that changed after the end of this page: a client pulling from scratch does not
   * have them yet, and its foreign keys would reject the page. They are simply sent twice.
   */
  private undeliveredParents(changes: readonly RemoteChange[], pageEnd: number): RemoteChange[] {
    const found = new Map<string, RemoteChange>();
    const visit = (snapshot: EntitySnapshot) => {
      for (const ref of parentsOf(snapshot)) {
        if (found.has(ref.entityId) || this.serverSeq(ref.entityType, ref.entityId) <= pageEnd) continue;
        const parent = this.toChange(ref.entityType, ref.entityId);
        if (!parent) continue;
        found.set(ref.entityId, parent);
        visit(parent.snapshot);
      }
    };
    changes.forEach((change) => visit(change.snapshot));
    return [...found.values()];
  }

  private toChange(entityType: SyncEntityType, entityId: string): RemoteChange | null {
    const snapshot = this.load(this.db, entityType, entityId);
    return snapshot ? { snapshot, serverUpdatedAt: this.serverUpdatedAt(this.db, snapshot) } : null;
  }

  private serverSeq(entityType: SyncEntityType, entityId: string): number {
    return (
      this.db
        .select({ value: remoteEntities.serverSeq })
        .from(remoteEntities)
        .where(and(eq(remoteEntities.entityType, entityType), eq(remoteEntities.entityId, entityId)))
        .get()?.value ?? 0
    );
  }

  async fetchEntity(entityType: SyncEntityType, entityId: string): Promise<RemoteChange | null> {
    await this.network();
    return this.toChange(entityType, entityId);
  }

  /** Always the same server, and no network involved: this never fails. */
  async connect(): Promise<string> {
    return SIMULATED_SERVER_ID;
  }

  /** The simulator has no memberships: every trip it holds is visible to every device. */
  async joinTrip(tripId: string): Promise<boolean> {
    await this.network();
    return this.load(this.db, 'TRIP', tripId) !== null;
  }

  async fetchRates(): Promise<readonly RemoteRate[]> {
    await this.network();
    return SERVER_RATES;
  }

  // -------------------------------------------------------------------------
  // Demo controls (Sync Inspector)
  // -------------------------------------------------------------------------

  /**
   * Writes a newer version of an entity as if another device had edited it, so the next
   * pull demonstrates LWW. Only fields that cannot break aggregate invariants are patched.
   */
  simulateForeignEdit(entityType: SyncEntityType, entityId: string): EntitySnapshot | null {
    return this.db.transaction((tx) => {
      const current = this.load(tx, entityType, entityId);
      if (!current) return null;
      const stamp = {
        updatedAt: Math.max(this.now(), current.data.updatedAt + 1),
        originDeviceId: SIMULATED_FOREIGN_DEVICE,
      };
      const edited: EntitySnapshot =
        current.entityType === 'TRIP'
          ? { entityType: 'TRIP', data: { ...current.data, ...stamp, name: suffix(current.data.name, 80) } }
          : current.entityType === 'PARTICIPANT'
            ? {
                entityType: 'PARTICIPANT',
                data: { ...current.data, ...stamp, displayName: suffix(current.data.displayName, 40) },
              }
            : {
                entityType: 'EXPENSE',
                data: { ...current.data, ...stamp, description: suffix(current.data.description, 120) },
              };
      this.store(tx, edited);
      return edited;
    });
  }

  /** Entities the server holds, newest change first. Cached: stable until the server changes. */
  getEntitiesSnapshot = (): readonly ServerEntity[] => {
    this.entitiesSnapshot ??= this.db
      .select()
      .from(remoteEntities)
      .orderBy(desc(remoteEntities.serverSeq))
      .all()
      .map((row) => ({
        entityType: row.entityType,
        entityId: row.entityId,
        serverSeq: row.serverSeq,
        updatedAt: row.updatedAt,
        originDeviceId: row.originDeviceId,
        deleted: row.deletedAt !== null,
      }));
    return this.entitiesSnapshot;
  };

  /** For `useSyncExternalStore`: notified whenever the server's data changes. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  // -------------------------------------------------------------------------

  private applyPush(tx: DbExecutor, mutation: OutboundMutation): PushResult {
    const { entityType } = mutation.snapshot;
    const entityId = mutation.snapshot.data.id;

    const processed = tx
      .select()
      .from(remoteMutations)
      .where(eq(remoteMutations.idempotencyKey, mutation.idempotencyKey))
      .get();
    if (processed) {
      const canonical = this.load(tx, processed.entityType, processed.entityId);
      if (canonical) return { status: 'DUPLICATE', canonical, serverUpdatedAt: this.serverUpdatedAt(tx, canonical) };
    }

    const incoming = parseEntitySnapshot(entityType, mutation.snapshot.data);
    if (!incoming) return { status: 'REJECTED', reason: 'INVALID_PAYLOAD', message: `Invalid ${entityType} snapshot` };

    const missing = this.missingParent(tx, incoming);
    if (missing) return { status: 'REJECTED', reason: 'MISSING_PARENT', message: missing };

    const clamped = clampSkew(incoming, this.now());
    const existing = this.load(tx, entityType, entityId);
    const winner = existing ? pickWinner(existing.data, clamped.data) : clamped.data;
    const applied = winner === clamped.data;

    if (applied) this.store(tx, clamped);
    tx.insert(remoteMutations)
      .values({ idempotencyKey: mutation.idempotencyKey, entityType, entityId, processedAt: this.now() })
      .onConflictDoNothing()
      .run();

    const canonical = applied ? clamped : (existing ?? clamped);
    return { status: applied ? 'APPLIED' : 'STALE', canonical, serverUpdatedAt: this.serverUpdatedAt(tx, canonical) };
  }

  private missingParent(tx: DbExecutor, snapshot: EntitySnapshot): string | null {
    const missing = parentsOf(snapshot).find((ref) => this.load(tx, ref.entityType, ref.entityId) === null);
    return missing ? missingParentMessage(missing) : null;
  }

  private load(tx: DbExecutor, entityType: SyncEntityType, entityId: string): EntitySnapshot | null {
    const row = tx
      .select({ data: remoteEntities.data })
      .from(remoteEntities)
      .where(and(eq(remoteEntities.entityType, entityType), eq(remoteEntities.entityId, entityId)))
      .get();
    return row ? parseEntitySnapshot(entityType, row.data) : null;
  }

  private store(tx: DbExecutor, snapshot: EntitySnapshot): void {
    const serverSeq =
      (tx
        .select({ value: max(remoteEntities.serverSeq) })
        .from(remoteEntities)
        .get()?.value ?? 0) + 1;
    const values = {
      entityType: snapshot.entityType,
      entityId: snapshot.data.id,
      data: snapshot.data,
      updatedAt: snapshot.data.updatedAt,
      originDeviceId: snapshot.data.originDeviceId,
      deletedAt: snapshot.data.deletedAt,
      serverSeq,
      serverUpdatedAt: this.now(),
    };
    tx.insert(remoteEntities)
      .values(values)
      .onConflictDoUpdate({ target: [remoteEntities.entityType, remoteEntities.entityId], set: values })
      .run();
    this.entitiesSnapshot = null;
    for (const listener of this.listeners) listener();
  }

  private serverUpdatedAt(tx: DbExecutor, snapshot: EntitySnapshot): number {
    return (
      tx
        .select({ value: remoteEntities.serverUpdatedAt })
        .from(remoteEntities)
        .where(and(eq(remoteEntities.entityType, snapshot.entityType), eq(remoteEntities.entityId, snapshot.data.id)))
        .get()?.value ?? this.now()
    );
  }

  private async network(): Promise<void> {
    const faults = this.faults();
    if (faults.latencyMs > 0) await this.sleep(faults.latencyMs);
    if (faults.offline) throw new RemoteUnavailableError('OFFLINE', 'Network request failed (simulated offline)');
    if (faults.failureRate > 0 && this.random() < faults.failureRate) {
      throw new RemoteUnavailableError('SERVER_ERROR', '503 Service Unavailable (simulated)');
    }
  }
}

function suffix(value: string, maxLength: number): string {
  const tag = ' (edited elsewhere)';
  return value.endsWith(tag) ? value : `${value.slice(0, maxLength - tag.length)}${tag}`;
}
