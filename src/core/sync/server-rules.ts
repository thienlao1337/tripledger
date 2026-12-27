import type { SyncEntityType } from '@/core/db/enums';

import type { EntitySnapshot } from './contracts';

/**
 * Rules every server applies to a pushed snapshot, shared by the in-app simulator and the
 * real one (`server/`): two implementations of the storage, one implementation of the rules.
 * Pure TypeScript with no React Native or driver imports, so Node can bundle it.
 */

/** Timestamps further than this into the future are clamped to server time. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

export type EntityRef = { readonly entityType: SyncEntityType; readonly entityId: string };

/** The trip a snapshot belongs to (a trip belongs to itself). */
export function tripIdOf(snapshot: EntitySnapshot): string {
  return snapshot.entityType === 'TRIP' ? snapshot.data.id : snapshot.data.tripId;
}

/** Entities that must exist before this one can: the client's foreign keys, parents first. */
export function parentsOf(snapshot: EntitySnapshot): readonly EntityRef[] {
  switch (snapshot.entityType) {
    case 'TRIP':
      return [];
    case 'PARTICIPANT':
      return [{ entityType: 'TRIP', entityId: snapshot.data.tripId }];
    case 'EXPENSE': {
      const people = new Set([snapshot.data.payerId, ...snapshot.data.splits.map((s) => s.participantId)]);
      return [
        { entityType: 'TRIP', entityId: snapshot.data.tripId },
        ...[...people].map((entityId) => ({ entityType: 'PARTICIPANT' as const, entityId })),
      ];
    }
  }
}

export function missingParentMessage(ref: EntityRef): string {
  return `Unknown ${ref.entityType.toLowerCase()} ${ref.entityId}`;
}

const DEPENDENCY_RANK: Record<SyncEntityType, number> = { TRIP: 0, PARTICIPANT: 1, EXPENSE: 2 };

/**
 * Orders changes so that parents come before children. The change feed is ordered by each
 * entity's *latest* change, so a trip renamed after its people were added comes after them.
 * Stable: within one type the feed order is kept.
 */
export function parentsFirst<T extends { readonly snapshot: EntitySnapshot }>(changes: readonly T[]): T[] {
  return [...changes].sort((a, b) => DEPENDENCY_RANK[a.snapshot.entityType] - DEPENDENCY_RANK[b.snapshot.entityType]);
}

/** Stops a phone with a clock in the future from winning every conflict until that date. */
export function clampSkew(snapshot: EntitySnapshot, now: number): EntitySnapshot {
  if (snapshot.data.updatedAt <= now + MAX_CLOCK_SKEW_MS) return snapshot;
  const fix = <T extends { createdAt: number; updatedAt: number; deletedAt: number | null }>(d: T): T => ({
    ...d,
    updatedAt: now,
    createdAt: Math.min(d.createdAt, now),
    deletedAt: d.deletedAt === null ? null : Math.min(d.deletedAt, now),
  });
  switch (snapshot.entityType) {
    case 'TRIP':
      return { entityType: 'TRIP', data: fix(snapshot.data) };
    case 'PARTICIPANT':
      return { entityType: 'PARTICIPANT', data: fix(snapshot.data) };
    case 'EXPENSE':
      return { entityType: 'EXPENSE', data: fix(snapshot.data) };
  }
}
