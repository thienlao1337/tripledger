import type { ExpenseCategory, FxRateSource, SplitMode } from '@/core/db/enums';
import {
  type CurrencyCode,
  formatMinorForInput,
  formatMoney,
  isCurrencyCode,
  type MoneyInputError,
  parseMoneyInput,
} from '@/shared/lib/money';
import { err, ok, type Result } from '@/shared/lib/result';

import type { ExpenseInput } from './expense-schema';
import { type ExpenseContext, type PreparedExpense, prepareExpense, type PrepareExpenseError } from './prepare-expense';
import { FULL_PERCENTAGE_BPS } from './split-calculator';

/**
 * The expense form as the user sees it: raw text fields, before any parsing.
 * Pure state + pure functions, so every rule the form enforces is unit-tested
 * here and the React component stays a thin renderer.
 */
export type ExpenseDraft = {
  readonly description: string;
  readonly amountText: string;
  readonly currency: CurrencyCode;
  readonly payerId: string | null;
  readonly occurredOn: string;
  readonly category: ExpenseCategory;
  readonly notes: string;
  /** Empty = use the cached (or, when editing, the frozen) rate. */
  readonly manualRateText: string;
  readonly splitMode: SplitMode;
  /** EQUAL: who shares the cost. */
  readonly includedIds: readonly string[];
  /** EXACT: per-participant amount text. Missing or empty = 0. */
  readonly exactTexts: Readonly<Record<string, string>>;
  /** PERCENTAGE: per-participant percent text ("33.33"). Missing or empty = 0. */
  readonly percentTexts: Readonly<Record<string, string>>;
};

export type DraftField = 'description' | 'amount' | 'payer' | 'occurredOn' | 'manualRate' | 'split' | 'notes' | 'form';
export type FieldErrors = Partial<Record<DraftField, string>>;

export function newExpenseDraft(params: {
  readonly participantIds: readonly string[];
  readonly baseCurrency: CurrencyCode;
  readonly payerId: string | null;
  readonly today: string;
}): ExpenseDraft {
  return {
    description: '',
    amountText: '',
    currency: params.baseCurrency,
    payerId: params.payerId,
    occurredOn: params.today,
    category: 'FOOD',
    notes: '',
    manualRateText: '',
    splitMode: 'EQUAL',
    includedIds: params.participantIds,
    exactTexts: {},
    percentTexts: {},
  };
}

/** What the edit form needs from a stored expense (a subset of its sync snapshot). */
export type StoredExpense = {
  readonly description: string;
  readonly category: ExpenseCategory;
  readonly amountMinor: number;
  readonly currency: string;
  readonly payerId: string;
  readonly occurredOn: string;
  readonly notes: string | null;
  readonly fxRate: string;
  readonly fxRateSource: FxRateSource;
  readonly splitMode: SplitMode;
  readonly splits: readonly {
    readonly participantId: string;
    readonly inputValue: number | null;
    readonly owedMinor: number;
  }[];
};

export function draftFromExpense(expense: StoredExpense, fallbackCurrency: CurrencyCode): ExpenseDraft {
  const currency = isCurrencyCode(expense.currency) ? expense.currency : fallbackCurrency;
  const exactTexts: Record<string, string> = {};
  const percentTexts: Record<string, string> = {};
  for (const split of expense.splits) {
    exactTexts[split.participantId] = formatMinorForInput(split.owedMinor, currency);
    if (expense.splitMode === 'PERCENTAGE' && split.inputValue !== null) {
      percentTexts[split.participantId] = formatBasisPoints(split.inputValue);
    }
  }
  return {
    description: expense.description,
    amountText: formatMinorForInput(expense.amountMinor, currency),
    currency,
    payerId: expense.payerId,
    occurredOn: expense.occurredOn,
    category: expense.category,
    notes: expense.notes ?? '',
    // A manual rate is shown so it can be corrected; a cached one stays frozen (see prepareExpense).
    manualRateText: expense.fxRateSource === 'MANUAL' ? expense.fxRate : '',
    splitMode: expense.splitMode,
    includedIds: expense.splits
      .filter((s) => s.owedMinor > 0 || expense.splitMode === 'EQUAL')
      .map((s) => s.participantId),
    exactTexts,
    percentTexts,
  };
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

const PERCENT = /^(\d{1,3})(?:[.,](\d{1,2}))?$/;

/** "33.33" → 3333 bps, "" → 0. Exact: no floats. */
export function parsePercentToBps(text: string): Result<number, 'INVALID'> {
  const trimmed = text.trim();
  if (trimmed === '') return ok(0);
  const match = PERCENT.exec(trimmed);
  if (!match) return err('INVALID');
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return bps > FULL_PERCENTAGE_BPS ? err('INVALID') : ok(bps);
}

export function formatBasisPoints(bps: number): string {
  const whole = Math.trunc(bps / 100);
  const fraction = bps % 100;
  return fraction === 0 ? String(whole) : `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}`;
}

export function describeMoneyInputError(error: MoneyInputError): string {
  switch (error.code) {
    case 'EMPTY':
      return 'Enter an amount';
    case 'INVALID_FORMAT':
      return 'Use digits and one decimal separator, e.g. 12.50';
    case 'TOO_MANY_DECIMALS':
      return error.maxDecimals === 0
        ? 'This currency has no decimals'
        : `At most ${error.maxDecimals} decimal${error.maxDecimals === 1 ? '' : 's'}`;
    case 'NOT_POSITIVE':
      return 'The amount must be greater than zero';
    case 'TOO_LARGE':
      return 'That amount is too large';
  }
}

/** Draft → command payload. Field-level errors for anything that is not even parseable. */
export function toExpenseInput(
  draft: ExpenseDraft,
  participantOrder: readonly string[],
): Result<ExpenseInput, FieldErrors> {
  const errors: FieldErrors = {};

  if (draft.description.trim() === '') errors.description = 'Description is required';
  const amount = parseMoneyInput(draft.amountText, draft.currency);
  if (!amount.ok) errors.amount = describeMoneyInputError(amount.error);
  if (draft.payerId === null) errors.payer = 'Choose who paid';

  let split: ExpenseInput['split'] | null = null;
  switch (draft.splitMode) {
    case 'EQUAL':
      if (draft.includedIds.length === 0) errors.split = 'Choose at least one person';
      else split = { mode: 'EQUAL', participantIds: participantOrder.filter((id) => draft.includedIds.includes(id)) };
      break;
    case 'EXACT': {
      const shares: { participantId: string; amountMinor: number }[] = [];
      for (const participantId of participantOrder) {
        const text = draft.exactTexts[participantId]?.trim() ?? '';
        if (text === '') continue;
        const parsed = parseMoneyInput(text, draft.currency);
        if (parsed.ok) shares.push({ participantId, amountMinor: parsed.value });
        else if (parsed.error.code === 'NOT_POSITIVE')
          continue; // "0" is a valid "owes nothing"
        else errors.split = describeMoneyInputError(parsed.error);
      }
      if (!errors.split) {
        if (shares.length === 0) errors.split = "Enter each person's share";
        else split = { mode: 'EXACT', shares };
      }
      break;
    }
    case 'PERCENTAGE': {
      const shares: { participantId: string; basisPoints: number }[] = [];
      for (const participantId of participantOrder) {
        const parsed = parsePercentToBps(draft.percentTexts[participantId] ?? '');
        if (!parsed.ok) errors.split = 'Percentages look like 25 or 33.33 (0–100)';
        else if (parsed.value > 0) shares.push({ participantId, basisPoints: parsed.value });
      }
      if (!errors.split) {
        if (shares.length === 0) errors.split = 'Enter at least one percentage';
        else split = { mode: 'PERCENTAGE', shares };
      }
      break;
    }
  }

  if (!amount.ok || draft.payerId === null || split === null || Object.keys(errors).length > 0) return err(errors);

  const manualRate = draft.manualRateText.trim().replace(',', '.');
  return ok({
    kind: 'EXPENSE',
    description: draft.description,
    category: draft.category,
    amountMinor: amount.value,
    currency: draft.currency,
    payerId: draft.payerId,
    occurredOn: draft.occurredOn.trim(),
    notes: draft.notes,
    ...(manualRate !== '' ? { manualFxRate: manualRate } : {}),
    split,
  });
}

// ---------------------------------------------------------------------------
// Live evaluation (preview + errors), exactly what the repository will compute
// ---------------------------------------------------------------------------

export type DraftEvaluation =
  | { readonly ok: true; readonly input: ExpenseInput; readonly prepared: PreparedExpense }
  | { readonly ok: false; readonly errors: FieldErrors; readonly needsManualRate: boolean };

/**
 * Runs the same `prepareExpense` the repository runs, so what the form previews
 * (base amount, rate, per-person shares) is what will be stored. Leftover cents may
 * land on a different person once the real expense id seeds the rotation.
 */
export function evaluateDraft(
  draft: ExpenseDraft,
  participantOrder: readonly string[],
  context: ExpenseContext,
): DraftEvaluation {
  const input = toExpenseInput(draft, participantOrder);
  if (!input.ok) return { ok: false, errors: input.error, needsManualRate: false };
  const prepared = prepareExpense(input.value, context);
  if (prepared.ok) return { ok: true, input: input.value, prepared: prepared.value };
  if (prepared.error.code === 'VALIDATION') {
    const errors: FieldErrors = {};
    for (const issue of prepared.error.issues) {
      const one = describeExpenseError(
        { code: 'VALIDATION', issues: [issue] },
        draft.currency,
        context.tripBaseCurrency,
      );
      errors[one.field] ??= one.message;
    }
    return { ok: false, errors, needsManualRate: false };
  }
  const described = describeExpenseError(prepared.error, draft.currency, context.tripBaseCurrency);
  return {
    ok: false,
    errors: { [described.field]: described.message },
    needsManualRate: prepared.error.code === 'RATE_UNAVAILABLE',
  };
}

export type DescribedError = { readonly field: DraftField; readonly message: string };

type KnownError =
  | PrepareExpenseError
  | { readonly code: 'TRIP_NOT_FOUND' }
  | { readonly code: 'EXPENSE_NOT_FOUND' }
  | { readonly code: 'UNSUPPORTED_TRIP_CURRENCY'; readonly currency: string };

const VALIDATION_FIELDS: Record<string, DraftField> = {
  description: 'description',
  amountMinor: 'amount',
  payerId: 'payer',
  occurredOn: 'occurredOn',
  manualFxRate: 'manualRate',
  notes: 'notes',
  split: 'split',
};

/** One human sentence per domain error, attached to the field the user has to fix. */
export function describeExpenseError(
  error: KnownError,
  currency: CurrencyCode,
  baseCurrency: CurrencyCode,
): DescribedError {
  switch (error.code) {
    case 'VALIDATION': {
      const issue = error.issues[0];
      const field = VALIDATION_FIELDS[issue?.path.split('.')[0] ?? ''] ?? 'form';
      const message = field === 'occurredOn' ? 'Use a real date like 2026-12-07' : (issue?.message ?? 'Check the form');
      return { field, message };
    }
    case 'UNKNOWN_PARTICIPANT':
      return { field: 'split', message: 'Someone in this split is no longer in the trip' };
    case 'BASE_AMOUNT_TOO_SMALL':
      return { field: 'amount', message: `Too small to record in ${baseCurrency}` };
    case 'INVALID_SETTLEMENT':
      return { field: 'split', message: 'A repayment goes from one person to one other person' };
    case 'RATE_UNAVAILABLE':
      return {
        field: 'manualRate',
        message: `No ${error.from}→${error.to} rate cached yet. Enter today's rate to continue offline.`,
      };
    case 'INVALID_MANUAL_RATE':
      return { field: 'manualRate', message: 'Enter a positive rate like 0.92' };
    case 'NO_PARTICIPANTS':
      return { field: 'split', message: 'Choose at least one person' };
    case 'DUPLICATE_PARTICIPANT':
    case 'INVALID_SHARE':
      return { field: 'split', message: 'Check the shares' };
    case 'ALL_SHARES_ZERO':
      return { field: 'split', message: 'At least one share must be above zero' };
    case 'EXACT_SUM_MISMATCH': {
      const left = formatMoney(Math.abs(error.remainingMinor), currency);
      return {
        field: 'split',
        message: error.remainingMinor > 0 ? `${left} left to assign` : `${left} more than the total`,
      };
    }
    case 'PERCENTAGE_SUM_MISMATCH': {
      const left = formatBasisPoints(Math.abs(error.remainingBasisPoints));
      return {
        field: 'split',
        message: error.remainingBasisPoints > 0 ? `${left}% left to assign` : `${left}% over 100%`,
      };
    }
    case 'TRIP_NOT_FOUND':
      return { field: 'form', message: 'This trip no longer exists' };
    case 'EXPENSE_NOT_FOUND':
      return { field: 'form', message: 'This expense was deleted, possibly on another device' };
    case 'UNSUPPORTED_TRIP_CURRENCY':
      return { field: 'form', message: `The trip currency ${error.currency} is not supported` };
  }
}
