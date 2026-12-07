import type { ExpenseCategory, ExpenseKind, FxRateSource, SplitMode } from '@/core/db/enums';
import { convertMinor, type CurrencyCode } from '@/shared/lib/money';
import { err, ok, type Result } from '@/shared/lib/result';

import { ExpenseInputSchema } from './expense-schema';
import { type CachedRate, type RateError, resolveRate } from './fx-rates';
import { allocateSplitsToBase, calculateSplits, type SplitError } from './split-calculator';

export type ExpenseContext = {
  /** Used as the deterministic tie-break seed for leftover cents. */
  readonly expenseId: string;
  readonly tripBaseCurrency: CurrencyCode;
  /** Active (non-deleted) participants of the trip. */
  readonly participantIds: ReadonlySet<string>;
  readonly cachedRates: readonly CachedRate[];
  readonly now: number;
  /**
   * Edits only: the rate frozen on the stored expense. Re-saving in the same currency keeps
   * it, so fixing a typo in a three-week-old expense cannot reprice it at today's rate.
   * A manual rate or a currency change still re-resolves.
   */
  readonly frozenRate?: { readonly currency: string; readonly rate: string; readonly source: FxRateSource };
};

export type PreparedSplit = {
  readonly participantId: string;
  readonly inputValue: number | null;
  readonly owedMinor: number;
  readonly owedBaseMinor: number;
};

/** A fully computed expense aggregate, ready for the repository to persist (ids/clock added there). */
export type PreparedExpense = {
  readonly kind: ExpenseKind;
  readonly description: string;
  readonly category: ExpenseCategory;
  readonly payerId: string;
  readonly amountMinor: number;
  readonly currency: CurrencyCode;
  readonly fxRate: string;
  readonly fxRateSource: FxRateSource;
  readonly fxRateIsStale: boolean;
  readonly baseAmountMinor: number;
  readonly splitMode: SplitMode;
  readonly occurredOn: string;
  readonly notes: string | null;
  readonly splits: readonly PreparedSplit[];
};

export type ValidationIssue = { readonly path: string; readonly message: string };

export type PrepareExpenseError =
  | { readonly code: 'VALIDATION'; readonly issues: readonly ValidationIssue[] }
  | { readonly code: 'UNKNOWN_PARTICIPANT'; readonly participantId: string }
  | { readonly code: 'BASE_AMOUNT_TOO_SMALL'; readonly baseCurrency: CurrencyCode }
  | { readonly code: 'INVALID_SETTLEMENT' }
  | RateError
  | SplitError;

/**
 * The single entry point from "what the user submitted" to "what gets stored":
 * validate → resolve FX → convert → split (expense currency) → split (base currency).
 * Every invariant the schema's comments promise is established here.
 */
export function prepareExpense(raw: unknown, context: ExpenseContext): Result<PreparedExpense, PrepareExpenseError> {
  const parsed = ExpenseInputSchema.safeParse(raw);
  if (!parsed.success) {
    return err({
      code: 'VALIDATION',
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    });
  }
  const input = parsed.data;

  const referenced = [
    input.payerId,
    ...(input.split.mode === 'EQUAL' ? input.split.participantIds : input.split.shares.map((s) => s.participantId)),
  ];
  const unknown = referenced.find((id) => !context.participantIds.has(id));
  if (unknown !== undefined) return err({ code: 'UNKNOWN_PARTICIPANT', participantId: unknown });

  const frozen = context.frozenRate;
  const keepFrozen = frozen !== undefined && frozen.currency === input.currency && !input.manualFxRate;
  const rate = keepFrozen
    ? ok({ rate: frozen.rate, source: frozen.source, isStale: false })
    : resolveRate({
        from: input.currency,
        to: context.tripBaseCurrency,
        cachedRates: context.cachedRates,
        manualRate: input.manualFxRate,
        now: context.now,
      });
  if (!rate.ok) return rate;

  const baseAmountMinor = convertMinor(input.amountMinor, input.currency, context.tripBaseCurrency, rate.value.rate);
  if (baseAmountMinor <= 0) return err({ code: 'BASE_AMOUNT_TOO_SMALL', baseCurrency: context.tripBaseCurrency });

  const splits = calculateSplits(input.amountMinor, input.split, context.expenseId);
  if (!splits.ok) return splits;

  const owing = splits.value.filter((s) => s.owedMinor > 0);
  if (input.kind === 'SETTLEMENT' && (owing.length !== 1 || owing[0]?.participantId === input.payerId)) {
    // A repayment moves money from the payer to exactly one *other* person.
    return err({ code: 'INVALID_SETTLEMENT' });
  }

  const baseShares = allocateSplitsToBase(splits.value, baseAmountMinor, context.expenseId);

  return ok({
    kind: input.kind,
    description: input.description,
    category: input.category,
    payerId: input.payerId,
    amountMinor: input.amountMinor,
    currency: input.currency,
    fxRate: rate.value.rate,
    fxRateSource: rate.value.source,
    fxRateIsStale: rate.value.isStale,
    baseAmountMinor,
    splitMode: input.split.mode,
    occurredOn: input.occurredOn,
    notes: input.notes,
    splits: splits.value.map((split, i) => ({ ...split, owedBaseMinor: baseShares[i] ?? 0 })),
  });
}
