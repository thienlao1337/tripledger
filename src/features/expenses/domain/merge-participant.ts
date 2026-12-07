import type { ExpenseKind, SplitMode } from '@/core/db/enums';

/**
 * Merging two participants who turn out to be the same person ("Alice" added on two
 * offline devices): every ledger entry that mentions `fromId` is rewritten to `intoId`,
 * so the merged person's balance is exactly the sum of both, to the cent.
 *
 * - Payer `fromId` → payer `intoId`.
 * - A split of `fromId` becomes a split of `intoId`; if both had one, they are added up.
 *   Two equal shares on one person cannot be expressed as an equal split any more, so the
 *   entry switches to exact amounts (the amounts themselves do not change).
 * - A repayment between the two ("Alice paid alice €10") would become a payment to oneself:
 *   it is dropped. It moved money inside the merged person, so no balance changes.
 */

export type MergeableSplit = {
  readonly id: string;
  readonly participantId: string;
  readonly inputValue: number | null;
  readonly owedMinor: number;
  readonly owedBaseMinor: number;
};

export type MergeableEntry = {
  readonly kind: ExpenseKind;
  readonly payerId: string;
  readonly splitMode: SplitMode;
  readonly splits: readonly MergeableSplit[];
};

export type MergeOutcome =
  | { readonly kind: 'UNCHANGED' }
  | { readonly kind: 'DROP' }
  | {
      readonly kind: 'REWRITE';
      readonly payerId: string;
      readonly splitMode: SplitMode;
      readonly splits: readonly MergeableSplit[];
    };

export function mergeParticipantInto(entry: MergeableEntry, fromId: string, intoId: string): MergeOutcome {
  const mentions = entry.payerId === fromId || entry.splits.some((s) => s.participantId === fromId);
  if (!mentions) return { kind: 'UNCHANGED' };

  const payerId = entry.payerId === fromId ? intoId : entry.payerId;
  const from = entry.splits.find((s) => s.participantId === fromId);
  const into = entry.splits.find((s) => s.participantId === intoId);
  const others = entry.splits.filter((s) => s.participantId !== fromId && s.participantId !== intoId);

  if (entry.kind === 'SETTLEMENT' && others.length === 0 && (from ?? into) && payerId === intoId) {
    return { kind: 'DROP' };
  }

  let splitMode = entry.splitMode;
  let merged: MergeableSplit | null = null;
  if (from && into) {
    merged = {
      ...into,
      inputValue: entry.splitMode === 'EQUAL' ? null : (into.inputValue ?? 0) + (from.inputValue ?? 0),
      owedMinor: into.owedMinor + from.owedMinor,
      owedBaseMinor: into.owedBaseMinor + from.owedBaseMinor,
    };
    if (entry.splitMode === 'EQUAL') splitMode = 'EXACT';
  } else if (from) {
    merged = { ...from, participantId: intoId };
  } else if (into) {
    merged = into;
  }

  const splits = [...others, ...(merged ? [merged] : [])]
    .map((s) => (splitMode === 'EXACT' && entry.splitMode === 'EQUAL' ? { ...s, inputValue: s.owedMinor } : s))
    .sort((a, b) => (a.participantId < b.participantId ? -1 : a.participantId > b.participantId ? 1 : 0));
  return { kind: 'REWRITE', payerId, splitMode, splits };
}
