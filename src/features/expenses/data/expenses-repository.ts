import { and, asc, desc, eq, inArray, isNull, or } from 'drizzle-orm';

import { failWith, type RepositoryContext, runWrite } from '@/core/db/repository-context';
import { expenseSplits, expenses, participants, trips, type ExpenseRow } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';
import type { ExpenseSnapshot } from '@/core/sync/contracts';
import { recordMutation } from '@/core/sync/record-mutation';
import { loadSnapshot, replaceSplits } from '@/core/sync/snapshots';
import { isCurrencyCode } from '@/shared/lib/money';
import { ok, type Result } from '@/shared/lib/result';

import {
  type ExpenseContext,
  type PreparedExpense,
  prepareExpense,
  type PrepareExpenseError,
} from '../domain/prepare-expense';
import { mergeParticipantInto } from '../domain/merge-participant';
import { listCachedRates } from './exchange-rates-repository';

export type ExpenseWriteError =
  | PrepareExpenseError
  | { readonly code: 'TRIP_NOT_FOUND' }
  | { readonly code: 'EXPENSE_NOT_FOUND' }
  | { readonly code: 'UNSUPPORTED_TRIP_CURRENCY'; readonly currency: string };

export type MergeError =
  { readonly code: 'SAME_PERSON' } | { readonly code: 'PARTICIPANT_NOT_FOUND' } | { readonly code: 'DIFFERENT_TRIPS' };

export type MergeSummary = { readonly rewritten: number; readonly dropped: number };

export type ExpenseListItem = Pick<
  ExpenseRow,
  | 'id'
  | 'kind'
  | 'description'
  | 'category'
  | 'amountMinor'
  | 'currency'
  | 'baseAmountMinor'
  | 'fxRateSource'
  | 'payerId'
  | 'occurredOn'
  | 'syncState'
  | 'createdAt'
> & { readonly payerName: string };

export type LedgerEntry = {
  readonly id: string;
  readonly payerId: string;
  readonly baseAmountMinor: number;
  readonly splits: readonly { readonly participantId: string; readonly owedBaseMinor: number }[];
};

export type SettlementInput = {
  readonly fromParticipantId: string;
  readonly toParticipantId: string;
  readonly amountMinor: number;
  readonly occurredOn: string;
  readonly description?: string;
};

export type ExpensesRepository = ReturnType<typeof createExpensesRepository>;

export function createExpensesRepository(ctx: RepositoryContext) {
  const write = <T>(work: (tx: DbExecutor) => Result<T, ExpenseWriteError>) =>
    runWrite<T, ExpenseWriteError>(ctx, work);
  const mutation = () => ({ nextId: () => ctx.ids.next(), now: ctx.wallClock() });

  /** Everything `prepareExpense` needs, read inside the write transaction. */
  function prepare(
    tx: DbExecutor,
    tripId: string,
    expenseId: string,
    input: unknown,
    frozenRate?: ExpenseContext['frozenRate'],
  ): Result<PreparedExpense, ExpenseWriteError> {
    const trip = tx
      .select()
      .from(trips)
      .where(and(eq(trips.id, tripId), isNull(trips.deletedAt)))
      .get();
    if (!trip) return failWith({ code: 'TRIP_NOT_FOUND' });
    if (!isCurrencyCode(trip.baseCurrency))
      return failWith({ code: 'UNSUPPORTED_TRIP_CURRENCY', currency: trip.baseCurrency });
    const participantIds = tx
      .select({ id: participants.id })
      .from(participants)
      .where(and(eq(participants.tripId, tripId), isNull(participants.deletedAt)))
      .all()
      .map((p) => p.id);
    return prepareExpense(input, {
      expenseId,
      tripBaseCurrency: trip.baseCurrency,
      participantIds: new Set(participantIds),
      cachedRates: listCachedRates(tx),
      now: ctx.wallClock(),
      ...(frozenRate ? { frozenRate } : {}),
    });
  }

  function persist(
    tx: DbExecutor,
    expenseId: string,
    tripId: string,
    prepared: PreparedExpense,
    createdAt: number | null,
  ) {
    const at = ctx.clock.now();
    const { splits, fxRateIsStale: _stale, ...fields } = prepared;
    const values = { ...fields, id: expenseId, tripId, updatedAt: at, originDeviceId: ctx.deviceId };
    if (createdAt === null) {
      tx.insert(expenses)
        .values({ ...values, createdAt: at })
        .run();
    } else {
      tx.update(expenses).set(values).where(eq(expenses.id, expenseId)).run();
    }
    replaceSplits(
      tx,
      expenseId,
      splits.map((split) => ({ ...split, id: ctx.ids.next() })),
    );
  }

  const repository = {
    // ------------------------------------------------------------------ writes

    createExpense(
      tripId: string,
      input: unknown,
    ): Result<{ expenseId: string; prepared: PreparedExpense }, ExpenseWriteError> {
      return write((tx) => {
        const expenseId = ctx.ids.next();
        const prepared = prepare(tx, tripId, expenseId, input);
        if (!prepared.ok) return prepared;
        persist(tx, expenseId, tripId, prepared.value, null);
        recordMutation(tx, mutation(), 'EXPENSE', expenseId, 'CREATE');
        return ok({ expenseId, prepared: prepared.value });
      });
    },

    updateExpense(expenseId: string, input: unknown): Result<{ prepared: PreparedExpense }, ExpenseWriteError> {
      return write((tx) => {
        const existing = activeExpense(tx, expenseId);
        if (!existing) return failWith({ code: 'EXPENSE_NOT_FOUND' });
        const prepared = prepare(tx, existing.tripId, expenseId, input, {
          currency: existing.currency,
          rate: existing.fxRate,
          source: existing.fxRateSource,
        });
        if (!prepared.ok) return prepared;
        persist(tx, expenseId, existing.tripId, prepared.value, existing.createdAt);
        recordMutation(tx, mutation(), 'EXPENSE', expenseId, 'UPDATE');
        return ok({ prepared: prepared.value });
      });
    },

    deleteExpense(expenseId: string): Result<void, ExpenseWriteError> {
      return write<void>((tx) => {
        if (!activeExpense(tx, expenseId)) return failWith({ code: 'EXPENSE_NOT_FOUND' });
        const at = ctx.clock.now();
        tx.update(expenses)
          .set({ deletedAt: at, updatedAt: at, originDeviceId: ctx.deviceId })
          .where(eq(expenses.id, expenseId))
          .run();
        recordMutation(tx, mutation(), 'EXPENSE', expenseId, 'DELETE');
        return ok(undefined);
      });
    },

    /** "Bob paid Alice €10": a SETTLEMENT entry, paid by the debtor, owed by the creditor. */
    recordSettlement(tripId: string, input: SettlementInput): Result<{ expenseId: string }, ExpenseWriteError> {
      const trip = ctx.db.select({ baseCurrency: trips.baseCurrency }).from(trips).where(eq(trips.id, tripId)).get();
      if (!trip) return failWith({ code: 'TRIP_NOT_FOUND' });
      const result = repository.createExpense(tripId, {
        kind: 'SETTLEMENT',
        description: input.description ?? 'Settle up',
        category: 'OTHER',
        amountMinor: input.amountMinor,
        currency: trip.baseCurrency,
        payerId: input.fromParticipantId,
        occurredOn: input.occurredOn,
        split: { mode: 'EXACT', shares: [{ participantId: input.toParticipantId, amountMinor: input.amountMinor }] },
      });
      return result.ok ? ok({ expenseId: result.value.expenseId }) : result;
    },

    /**
     * "These two are the same person": rewrites every active entry that mentions `mergeId`
     * to `keepId` (see `merge-participant.ts`), then removes `mergeId`. One transaction;
     * every touched expense and the removed participant are queued for sync.
     */
    mergeParticipants(keepId: string, mergeId: string): Result<MergeSummary, MergeError> {
      return runWrite<MergeSummary, MergeError>(ctx, (tx) => {
        if (keepId === mergeId) return failWith({ code: 'SAME_PERSON' });
        const active = (id: string) =>
          tx
            .select({ id: participants.id, tripId: participants.tripId })
            .from(participants)
            .where(and(eq(participants.id, id), isNull(participants.deletedAt)))
            .get();
        const keep = active(keepId);
        const merge = active(mergeId);
        if (!keep || !merge) return failWith({ code: 'PARTICIPANT_NOT_FOUND' });
        if (keep.tripId !== merge.tripId) return failWith({ code: 'DIFFERENT_TRIPS' });

        const sharedBy = tx
          .select({ id: expenseSplits.expenseId })
          .from(expenseSplits)
          .where(eq(expenseSplits.participantId, mergeId));
        const touched = tx
          .select({ id: expenses.id })
          .from(expenses)
          .where(
            and(
              eq(expenses.tripId, keep.tripId),
              isNull(expenses.deletedAt),
              or(eq(expenses.payerId, mergeId), inArray(expenses.id, sharedBy)),
            ),
          )
          .orderBy(asc(expenses.id))
          .all();

        let rewritten = 0;
        let dropped = 0;
        for (const { id } of touched) {
          const snapshot = loadSnapshot(tx, 'EXPENSE', id);
          if (snapshot?.entityType !== 'EXPENSE') continue;
          const outcome = mergeParticipantInto(snapshot.data, mergeId, keepId);
          if (outcome.kind === 'UNCHANGED') continue;
          const at = ctx.clock.now();
          if (outcome.kind === 'DROP') {
            tx.update(expenses)
              .set({ deletedAt: at, updatedAt: at, originDeviceId: ctx.deviceId })
              .where(eq(expenses.id, id))
              .run();
            recordMutation(tx, mutation(), 'EXPENSE', id, 'DELETE');
            dropped++;
            continue;
          }
          tx.update(expenses)
            .set({
              payerId: outcome.payerId,
              splitMode: outcome.splitMode,
              updatedAt: at,
              originDeviceId: ctx.deviceId,
            })
            .where(eq(expenses.id, id))
            .run();
          replaceSplits(tx, id, [...outcome.splits]);
          recordMutation(tx, mutation(), 'EXPENSE', id, 'UPDATE');
          rewritten++;
        }

        const at = ctx.clock.now();
        tx.update(participants)
          .set({ deletedAt: at, updatedAt: at, originDeviceId: ctx.deviceId })
          .where(eq(participants.id, mergeId))
          .run();
        recordMutation(tx, mutation(), 'PARTICIPANT', mergeId, 'DELETE');
        return ok({ rewritten, dropped });
      });
    },

    // ------------------------------------------------------------------- reads

    listExpenses(tripId: string): ExpenseListItem[] {
      return ctx.db
        .select({
          id: expenses.id,
          kind: expenses.kind,
          description: expenses.description,
          category: expenses.category,
          amountMinor: expenses.amountMinor,
          currency: expenses.currency,
          baseAmountMinor: expenses.baseAmountMinor,
          fxRateSource: expenses.fxRateSource,
          payerId: expenses.payerId,
          payerName: participants.displayName,
          occurredOn: expenses.occurredOn,
          syncState: expenses.syncState,
          createdAt: expenses.createdAt,
        })
        .from(expenses)
        .innerJoin(participants, eq(participants.id, expenses.payerId))
        .where(and(eq(expenses.tripId, tripId), isNull(expenses.deletedAt)))
        .orderBy(desc(expenses.occurredOn), desc(expenses.createdAt), asc(expenses.id))
        .all();
    },

    /** The full aggregate, e.g. to pre-fill the edit form. */
    getExpense(expenseId: string): ExpenseSnapshot | null {
      const snapshot = loadSnapshot(ctx.db, 'EXPENSE', expenseId);
      return snapshot?.entityType === 'EXPENSE' && snapshot.data.deletedAt === null ? snapshot.data : null;
    },

    /** Active entries in base currency: the input to balances and debt simplification. */
    getLedger(tripId: string): LedgerEntry[] {
      const rows = ctx.db
        .select({ id: expenses.id, payerId: expenses.payerId, baseAmountMinor: expenses.baseAmountMinor })
        .from(expenses)
        .where(and(eq(expenses.tripId, tripId), isNull(expenses.deletedAt)))
        .orderBy(asc(expenses.id))
        .all();
      if (rows.length === 0) return [];
      const splits = ctx.db
        .select({
          expenseId: expenseSplits.expenseId,
          participantId: expenseSplits.participantId,
          owedBaseMinor: expenseSplits.owedBaseMinor,
        })
        .from(expenseSplits)
        .where(
          inArray(
            expenseSplits.expenseId,
            rows.map((r) => r.id),
          ),
        )
        .all();
      const byExpense = new Map<string, { participantId: string; owedBaseMinor: number }[]>();
      for (const { expenseId, ...split } of splits) {
        const list = byExpense.get(expenseId) ?? [];
        list.push(split);
        byExpense.set(expenseId, list);
      }
      return rows.map((row) => ({ ...row, splits: byExpense.get(row.id) ?? [] }));
    },
  };
  return repository;
}

function activeExpense(db: DbExecutor, expenseId: string): ExpenseRow | null {
  return (
    db
      .select()
      .from(expenses)
      .where(and(eq(expenses.id, expenseId), isNull(expenses.deletedAt)))
      .get() ?? null
  );
}
