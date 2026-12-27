import { and, asc, count, desc, eq, isNull, or, sql, sum } from 'drizzle-orm';

import type { ParticipantKind } from '@/core/db/enums';
import { failWith, type RepositoryContext, runWrite } from '@/core/db/repository-context';
import { expenseSplits, expenses, participants, type ParticipantRow, trips, type TripRow } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';
import { recordMutation } from '@/core/sync/record-mutation';
import { ok, type Result } from '@/shared/lib/result';

import { findOwnParticipant } from '../domain/own-participant';
import { CreateTripInputSchema, normalizeName, ParticipantNameSchema, TripNameSchema } from '../domain/trip-schema';
import { getRememberedParticipant, rememberOwnParticipant } from './own-participants';

export type TripError =
  | { readonly code: 'VALIDATION'; readonly issues: readonly { path: string; message: string }[] }
  | { readonly code: 'TRIP_NOT_FOUND' }
  | { readonly code: 'PARTICIPANT_NOT_FOUND' }
  | { readonly code: 'NAME_TAKEN'; readonly name: string }
  | { readonly code: 'PARTICIPANT_HAS_EXPENSES' };

export type TripSummary = {
  readonly id: string;
  readonly name: string;
  readonly baseCurrency: string;
  readonly syncState: TripRow['syncState'];
  readonly updatedAt: number;
  readonly participantCount: number;
  readonly expenseCount: number;
  /** Spending only (settlements excluded), trip base currency. */
  readonly totalSpentMinor: number;
};

/** `isSelf`: this is the person holding this phone. */
export type TripMember = ParticipantRow & { readonly isSelf: boolean };

export type TripsRepository = ReturnType<typeof createTripsRepository>;

export function createTripsRepository(ctx: RepositoryContext) {
  const mutation = () => ({ nextId: () => ctx.ids.next(), now: ctx.wallClock() });
  const write = <T>(work: (tx: DbExecutor) => Result<T, TripError>) => runWrite<T, TripError>(ctx, work);
  const stamp = () => {
    const at = ctx.clock.now();
    return { updatedAt: at, originDeviceId: ctx.deviceId };
  };

  return {
    // ------------------------------------------------------------------ writes

    createTrip(input: unknown): Result<{ tripId: string; selfParticipantId: string }, TripError> {
      const parsed = CreateTripInputSchema.safeParse(input);
      if (!parsed.success) return validationError(parsed.error.issues);
      const { name, baseCurrency, ownerName, otherNames } = parsed.data;
      const seen = new Set<string>();
      for (const member of [ownerName, ...otherNames]) {
        const key = normalizeName(member);
        if (seen.has(key)) return failWith({ code: 'NAME_TAKEN', name: member });
        seen.add(key);
      }

      return write<{ tripId: string; selfParticipantId: string }>((tx) => {
        const tripId = ctx.ids.next();
        const selfParticipantId = ctx.ids.next();
        const s = stamp();
        tx.insert(trips)
          .values({ id: tripId, name, baseCurrency, createdAt: s.updatedAt, ...s })
          .run();
        recordMutation(tx, mutation(), 'TRIP', tripId, 'CREATE');
        insertParticipant(tx, { id: selfParticipantId, tripId, displayName: ownerName, kind: 'SELF' }, stamp());
        recordMutation(tx, mutation(), 'PARTICIPANT', selfParticipantId, 'CREATE');
        rememberOwnParticipant(tx, tripId, selfParticipantId);
        for (const displayName of otherNames) {
          const participantId = ctx.ids.next();
          insertParticipant(tx, { id: participantId, tripId, displayName, kind: 'LOCAL' }, stamp());
          recordMutation(tx, mutation(), 'PARTICIPANT', participantId, 'CREATE');
        }
        return ok({ tripId, selfParticipantId });
      });
    },

    renameTrip(tripId: string, name: string): Result<void, TripError> {
      const parsed = TripNameSchema.safeParse(name);
      if (!parsed.success) return validationError(parsed.error.issues);
      return write<void>((tx) => {
        if (!activeTrip(tx, tripId)) return failWith({ code: 'TRIP_NOT_FOUND' });
        tx.update(trips)
          .set({ name: parsed.data, ...stamp() })
          .where(eq(trips.id, tripId))
          .run();
        recordMutation(tx, mutation(), 'TRIP', tripId, 'UPDATE');
        return ok<void>(undefined);
      });
    },

    deleteTrip(tripId: string): Result<void, TripError> {
      return write<void>((tx) => {
        if (!activeTrip(tx, tripId)) return failWith({ code: 'TRIP_NOT_FOUND' });
        const s = stamp();
        tx.update(trips)
          .set({ deletedAt: s.updatedAt, ...s })
          .where(eq(trips.id, tripId))
          .run();
        recordMutation(tx, mutation(), 'TRIP', tripId, 'DELETE');
        return ok<void>(undefined);
      });
    },

    addParticipant(
      tripId: string,
      displayName: string,
      kind: Exclude<ParticipantKind, 'SELF'> = 'LOCAL',
    ): Result<{ participantId: string }, TripError> {
      const parsed = ParticipantNameSchema.safeParse(displayName);
      if (!parsed.success) return validationError(parsed.error.issues);
      return write<{ participantId: string }>((tx) => {
        if (!activeTrip(tx, tripId)) return failWith({ code: 'TRIP_NOT_FOUND' });
        if (findActiveByName(tx, tripId, parsed.data)) return failWith({ code: 'NAME_TAKEN', name: parsed.data });
        const participantId = ctx.ids.next();
        insertParticipant(tx, { id: participantId, tripId, displayName: parsed.data, kind }, stamp());
        recordMutation(tx, mutation(), 'PARTICIPANT', participantId, 'CREATE');
        return ok({ participantId });
      });
    },

    /**
     * Deep-link join: reuse an active participant with the same name, otherwise add an INVITED one.
     * The first join also says who this phone's owner is; opening someone else's link later (say,
     * to check it) does not change that.
     */
    joinTrip(tripId: string, displayName: string): Result<{ participantId: string; created: boolean }, TripError> {
      const parsed = ParticipantNameSchema.safeParse(displayName);
      if (!parsed.success) return validationError(parsed.error.issues);
      return write<{ participantId: string; created: boolean }>((tx) => {
        if (!activeTrip(tx, tripId)) return failWith({ code: 'TRIP_NOT_FOUND' });
        const existing = findActiveByName(tx, tripId, parsed.data);
        const participantId = existing?.id ?? ctx.ids.next();
        if (getRememberedParticipant(tx, tripId) === null) rememberOwnParticipant(tx, tripId, participantId);
        if (existing) return ok({ participantId, created: false });
        insertParticipant(tx, { id: participantId, tripId, displayName: parsed.data, kind: 'INVITED' }, stamp());
        recordMutation(tx, mutation(), 'PARTICIPANT', participantId, 'CREATE');
        return ok({ participantId, created: true });
      });
    },

    renameParticipant(participantId: string, displayName: string): Result<void, TripError> {
      const parsed = ParticipantNameSchema.safeParse(displayName);
      if (!parsed.success) return validationError(parsed.error.issues);
      return write<void>((tx) => {
        const participant = activeParticipant(tx, participantId);
        if (!participant) return failWith({ code: 'PARTICIPANT_NOT_FOUND' });
        const clash = findActiveByName(tx, participant.tripId, parsed.data);
        if (clash && clash.id !== participantId) return failWith({ code: 'NAME_TAKEN', name: parsed.data });
        tx.update(participants)
          .set({ displayName: parsed.data, ...stamp() })
          .where(eq(participants.id, participantId))
          .run();
        recordMutation(tx, mutation(), 'PARTICIPANT', participantId, 'UPDATE');
        return ok<void>(undefined);
      });
    },

    /** Only people with no active expenses can be removed: balances must never silently change. */
    removeParticipant(participantId: string): Result<void, TripError> {
      return write<void>((tx) => {
        if (!activeParticipant(tx, participantId)) return failWith({ code: 'PARTICIPANT_NOT_FOUND' });
        if (isReferencedByActiveExpense(tx, participantId)) return failWith({ code: 'PARTICIPANT_HAS_EXPENSES' });
        const s = stamp();
        tx.update(participants)
          .set({ deletedAt: s.updatedAt, ...s })
          .where(eq(participants.id, participantId))
          .run();
        recordMutation(tx, mutation(), 'PARTICIPANT', participantId, 'DELETE');
        return ok<void>(undefined);
      });
    },

    // ------------------------------------------------------------------- reads

    listTrips(): TripSummary[] {
      const participantCounts = ctx.db
        .select({ tripId: participants.tripId, n: count().as('participant_n') })
        .from(participants)
        .where(isNull(participants.deletedAt))
        .groupBy(participants.tripId)
        .as('pc');
      const expenseTotals = ctx.db
        .select({
          tripId: expenses.tripId,
          n: count().as('expense_n'),
          spent: sum(sql`CASE WHEN ${expenses.kind} = 'EXPENSE' THEN ${expenses.baseAmountMinor} ELSE 0 END`).as(
            'spent',
          ),
        })
        .from(expenses)
        .where(isNull(expenses.deletedAt))
        .groupBy(expenses.tripId)
        .as('et');
      return ctx.db
        .select({
          id: trips.id,
          name: trips.name,
          baseCurrency: trips.baseCurrency,
          syncState: trips.syncState,
          updatedAt: trips.updatedAt,
          participantCount: sql<number>`coalesce(${participantCounts.n}, 0)`,
          expenseCount: sql<number>`coalesce(${expenseTotals.n}, 0)`,
          totalSpentMinor: sql<number>`coalesce(${expenseTotals.spent}, 0)`,
        })
        .from(trips)
        .leftJoin(participantCounts, eq(participantCounts.tripId, trips.id))
        .leftJoin(expenseTotals, eq(expenseTotals.tripId, trips.id))
        .where(isNull(trips.deletedAt))
        .orderBy(desc(trips.updatedAt))
        .all()
        .map((row) => ({
          ...row,
          participantCount: Number(row.participantCount),
          expenseCount: Number(row.expenseCount),
          totalSpentMinor: Number(row.totalSpentMinor),
        }));
    },

    getTrip(tripId: string): TripRow | null {
      return activeTrip(ctx.db, tripId);
    },

    listParticipants(tripId: string): TripMember[] {
      const everyone = ctx.db
        .select()
        .from(participants)
        .where(eq(participants.tripId, tripId))
        .orderBy(asc(participants.createdAt), asc(participants.id))
        .all();
      const own = findOwnParticipant(everyone, getRememberedParticipant(ctx.db, tripId));
      return everyone.filter((p) => p.deletedAt === null).map((p) => ({ ...p, isSelf: p.id === own?.id }));
    },
  };
}

// ---------------------------------------------------------------------------

function insertParticipant(
  tx: DbExecutor,
  p: { id: string; tripId: string; displayName: string; kind: ParticipantKind },
  s: { updatedAt: number; originDeviceId: string },
): void {
  tx.insert(participants)
    .values({ ...p, createdAt: s.updatedAt, ...s })
    .run();
}

function activeTrip(db: DbExecutor, tripId: string): TripRow | null {
  return (
    db
      .select()
      .from(trips)
      .where(and(eq(trips.id, tripId), isNull(trips.deletedAt)))
      .get() ?? null
  );
}

function activeParticipant(db: DbExecutor, participantId: string): ParticipantRow | null {
  return (
    db
      .select()
      .from(participants)
      .where(and(eq(participants.id, participantId), isNull(participants.deletedAt)))
      .get() ?? null
  );
}

function findActiveByName(db: DbExecutor, tripId: string, name: string): ParticipantRow | null {
  return (
    db
      .select()
      .from(participants)
      .where(
        and(
          eq(participants.tripId, tripId),
          isNull(participants.deletedAt),
          sql`lower(${participants.displayName}) = ${normalizeName(name)}`,
        ),
      )
      .get() ?? null
  );
}

function isReferencedByActiveExpense(db: DbExecutor, participantId: string): boolean {
  const row = db
    .select({ id: expenses.id })
    .from(expenses)
    .leftJoin(expenseSplits, eq(expenseSplits.expenseId, expenses.id))
    .where(
      and(
        isNull(expenses.deletedAt),
        or(eq(expenses.payerId, participantId), eq(expenseSplits.participantId, participantId)),
      ),
    )
    .limit(1)
    .get();
  return row !== undefined;
}

function validationError(issues: readonly { path: PropertyKey[]; message: string }[]) {
  return failWith({
    code: 'VALIDATION' as const,
    issues: issues.map((issue) => ({ path: issue.path.map(String).join('.'), message: issue.message })),
  });
}
