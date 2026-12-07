import { fnv1a32 } from '@/shared/lib/hash';
import { allocate, rotatedOrder } from '@/shared/lib/money';
import { err, ok, type Result } from '@/shared/lib/result';

export const FULL_PERCENTAGE_BPS = 10_000;

export type SplitInput =
  | { readonly mode: 'EQUAL'; readonly participantIds: readonly string[] }
  | {
      readonly mode: 'EXACT';
      readonly shares: readonly { readonly participantId: string; readonly amountMinor: number }[];
    }
  | {
      readonly mode: 'PERCENTAGE';
      /** Basis points: 3 333 = 33.33 %. Integers avoid "33.33 + 33.33 + 33.34 ≠ 100" float bugs. */
      readonly shares: readonly { readonly participantId: string; readonly basisPoints: number }[];
    };

export type ComputedSplit = {
  readonly participantId: string;
  /** Raw input kept for lossless editing: bps (PERCENTAGE), minor units (EXACT), null (EQUAL). */
  readonly inputValue: number | null;
  /** Share in the expense currency. */
  readonly owedMinor: number;
};

export type SplitError =
  | { readonly code: 'NO_PARTICIPANTS' }
  | { readonly code: 'DUPLICATE_PARTICIPANT'; readonly participantId: string }
  | { readonly code: 'INVALID_SHARE'; readonly participantId: string }
  | { readonly code: 'ALL_SHARES_ZERO' }
  | {
      readonly code: 'EXACT_SUM_MISMATCH';
      readonly expectedMinor: number;
      readonly actualMinor: number;
      /** Positive: still to assign. Negative: over-assigned. */
      readonly remainingMinor: number;
    }
  | {
      readonly code: 'PERCENTAGE_SUM_MISMATCH';
      readonly expectedBasisPoints: typeof FULL_PERCENTAGE_BPS;
      readonly actualBasisPoints: number;
      readonly remainingBasisPoints: number;
    };

/**
 * Splits `amountMinor` according to `input`.
 *
 * Determinism across devices is a hard requirement (two replicas must compute identical
 * splits), so: participants are processed in sorted-id order, and leftover cents go to
 * a rotation of that order seeded by `tieBreakSeed` (the expense id). The extra cent of
 * "€10.00 / 3" therefore lands on a different person per expense: fair over a trip,
 * yet always the same person for a given expense.
 */
export function calculateSplits(
  amountMinor: number,
  input: SplitInput,
  tieBreakSeed: string,
): Result<ComputedSplit[], SplitError> {
  if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    throw new RangeError(`calculateSplits: amount must be a positive safe integer, got ${amountMinor}`);
  }

  const rows = toRows(input);
  if (rows.length === 0) return err({ code: 'NO_PARTICIPANTS' });

  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.participantId)) return err({ code: 'DUPLICATE_PARTICIPANT', participantId: row.participantId });
    seen.add(row.participantId);
    if (row.value !== null && (!Number.isSafeInteger(row.value) || row.value < 0)) {
      return err({ code: 'INVALID_SHARE', participantId: row.participantId });
    }
  }

  const sorted = [...rows].sort((a, b) => compareIds(a.participantId, b.participantId));
  const priority = rotatedOrder(sorted.length, fnv1a32(tieBreakSeed));

  switch (input.mode) {
    case 'EQUAL': {
      const owed = allocate(
        amountMinor,
        sorted.map(() => 1),
        priority,
      );
      return ok(
        sorted.map((row, i) => ({ participantId: row.participantId, inputValue: null, owedMinor: owed[i] ?? 0 })),
      );
    }
    case 'EXACT': {
      const actualMinor = sum(sorted.map((row) => row.value ?? 0));
      if (actualMinor !== amountMinor) {
        return err({
          code: 'EXACT_SUM_MISMATCH',
          expectedMinor: amountMinor,
          actualMinor,
          remainingMinor: amountMinor - actualMinor,
        });
      }
      return ok(
        sorted.map((row) => ({ participantId: row.participantId, inputValue: row.value, owedMinor: row.value ?? 0 })),
      );
    }
    case 'PERCENTAGE': {
      const actualBasisPoints = sum(sorted.map((row) => row.value ?? 0));
      if (actualBasisPoints === 0) return err({ code: 'ALL_SHARES_ZERO' });
      if (actualBasisPoints !== FULL_PERCENTAGE_BPS) {
        return err({
          code: 'PERCENTAGE_SUM_MISMATCH',
          expectedBasisPoints: FULL_PERCENTAGE_BPS,
          actualBasisPoints,
          remainingBasisPoints: FULL_PERCENTAGE_BPS - actualBasisPoints,
        });
      }
      const owed = allocate(
        amountMinor,
        sorted.map((row) => row.value ?? 0),
        priority,
      );
      return ok(
        sorted.map((row, i) => ({ participantId: row.participantId, inputValue: row.value, owedMinor: owed[i] ?? 0 })),
      );
    }
  }
}

/**
 * Re-expresses splits in the trip base currency so they sum *exactly* to
 * `baseAmountMinor`, by allocating the converted total with the expense-currency shares
 * as weights. Converting each share individually could drift by a cent per person.
 */
export function allocateSplitsToBase(
  splits: readonly ComputedSplit[],
  baseAmountMinor: number,
  tieBreakSeed: string,
): number[] {
  return allocate(
    baseAmountMinor,
    splits.map((split) => split.owedMinor),
    rotatedOrder(splits.length, fnv1a32(tieBreakSeed)),
  );
}

type Row = { participantId: string; value: number | null };

function toRows(input: SplitInput): Row[] {
  switch (input.mode) {
    case 'EQUAL':
      return input.participantIds.map((participantId) => ({ participantId, value: null }));
    case 'EXACT':
      return input.shares.map((s) => ({ participantId: s.participantId, value: s.amountMinor }));
    case 'PERCENTAGE':
      return input.shares.map((s) => ({ participantId: s.participantId, value: s.basisPoints }));
  }
}

/** Locale-independent ordering: `localeCompare` can differ between Hermes and V8. */
function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0);
}
