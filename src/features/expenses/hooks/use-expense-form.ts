import { useState } from 'react';

import { useAppServices } from '@/bootstrap/services-context';

import { isCurrencyCode, type CurrencyCode } from '@/shared/lib/money';
import { toCalendarDate } from '@/shared/lib/dates';
import { useParticipants, useTrip } from '@/features/trips/hooks/use-trips';

import {
  describeExpenseError,
  draftFromExpense,
  evaluateDraft,
  type ExpenseDraft,
  type FieldErrors,
  newExpenseDraft,
} from '../domain/expense-draft';
import { useExpenseCommands } from './use-expense-commands';
import { useCachedRates, useExpense } from './use-expenses';

export type { ExpenseDraft, FieldErrors };

type Options = { readonly tripId: string; readonly expenseId?: string | undefined };

/**
 * State and behaviour of the add/edit expense form. The form re-runs the same pure
 * `prepareExpense` the repository will run, so the preview (rate, base amount, each
 * person's share) and the errors are exactly what saving will produce.
 */
export function useExpenseForm({ tripId, expenseId }: Options) {
  const trip = useTrip(tripId);
  const participants = useParticipants(tripId);
  const rates = useCachedRates();
  const existing = useExpense(expenseId ?? '');
  const commands = useExpenseCommands();
  const { now, haptics } = useAppServices();
  // Rate staleness is judged against when the form opened: stable across re-renders.
  const [openedAt] = useState(now);

  const tripRow = trip.status === 'ready' ? trip.data : null;
  const people = participants.status === 'ready' ? participants.data : [];
  const baseCurrency: CurrencyCode | null =
    tripRow && isCurrencyCode(tripRow.baseCurrency) ? tripRow.baseCurrency : null;
  const stored = expenseId && existing.status === 'ready' ? existing.data : null;

  const [draft, setDraft] = useState<ExpenseDraft | null>(() => {
    if (!baseCurrency) return null;
    if (expenseId) return stored ? draftFromExpense(stored, baseCurrency) : null;
    return newExpenseDraft({
      participantIds: people.map((p) => p.id),
      baseCurrency,
      payerId: people.find((p) => p.kind === 'SELF')?.id ?? people[0]?.id ?? null,
      today: toCalendarDate(new Date(now())),
    });
  });
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const participantOrder = people.map((p) => p.id);
  const evaluation =
    draft && baseCurrency
      ? evaluateDraft(draft, participantOrder, {
          expenseId: expenseId ?? 'new-expense',
          tripBaseCurrency: baseCurrency,
          participantIds: new Set(participantOrder),
          cachedRates: rates.status === 'ready' ? rates.data : [],
          now: openedAt,
          ...(stored
            ? { frozenRate: { currency: stored.currency, rate: stored.fxRate, source: stored.fxRateSource } }
            : {}),
        })
      : null;

  /** Errors appear after the first save attempt; the split hint ("€5 left") is always live. */
  const errors: FieldErrors =
    evaluation && !evaluation.ok
      ? submitted
        ? evaluation.errors
        : pick(evaluation.errors, ['split', 'manualRate'])
      : {};

  const update = (patch: Partial<ExpenseDraft>) => {
    setSubmitError(null);
    setDraft((current) => (current ? { ...current, ...patch } : current));
  };

  return {
    status: !tripRow ? ('TRIP_NOT_FOUND' as const) : !draft ? ('EXPENSE_NOT_FOUND' as const) : ('READY' as const),
    isEditing: expenseId !== undefined,
    trip: tripRow,
    baseCurrency,
    participants: people,
    draft,
    evaluation,
    errors,
    submitError,
    update,
    toggleIncluded: (participantId: string) =>
      setDraft((current) =>
        current
          ? {
              ...current,
              includedIds: current.includedIds.includes(participantId)
                ? current.includedIds.filter((id) => id !== participantId)
                : [...current.includedIds, participantId],
            }
          : current,
      ),
    setShareText: (participantId: string, text: string) =>
      setDraft((current) => {
        if (!current) return current;
        return current.splitMode === 'PERCENTAGE'
          ? { ...current, percentTexts: { ...current.percentTexts, [participantId]: text } }
          : { ...current, exactTexts: { ...current.exactTexts, [participantId]: text } };
      }),
    /** Returns true when saved; the caller navigates back. */
    submit: (): boolean => {
      setSubmitted(true);
      if (!draft || !baseCurrency) return false;
      if (!evaluation?.ok) {
        haptics.warning();
        return false;
      }
      const result = expenseId
        ? commands.updateExpense(expenseId, evaluation.input)
        : commands.createExpense(tripId, evaluation.input);
      if (result.ok) return true;
      setSubmitError(describeExpenseError(result.error, draft.currency, baseCurrency).message);
      return false;
    },
    remove: (): boolean => (expenseId ? commands.deleteExpense(expenseId).ok : false),
  };
}

function pick(errors: FieldErrors, keys: readonly (keyof FieldErrors)[]): FieldErrors {
  const picked: FieldErrors = {};
  for (const key of keys) if (errors[key]) picked[key] = errors[key];
  return picked;
}
