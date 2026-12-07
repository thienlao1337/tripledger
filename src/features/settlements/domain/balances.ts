/** Minimal view of a ledger entry (expense or settlement) in the trip base currency. */
export type LedgerEntry = {
  readonly id: string;
  readonly payerId: string;
  readonly baseAmountMinor: number;
  readonly splits: readonly { readonly participantId: string; readonly owedBaseMinor: number }[];
};

export type ParticipantBalance = {
  readonly participantId: string;
  /** Total paid on behalf of the group (including repayments made). */
  readonly paidMinor: number;
  /** Total consumed (including repayments received). */
  readonly owedMinor: number;
  /** paid − owed. Positive: the group owes them. Negative: they owe the group. */
  readonly netMinor: number;
};

export class LedgerInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LedgerInvariantError';
  }
}

/**
 * Net position of every participant in base-currency minor units.
 *
 * Settlements need no special case: "Bob repays Alice €10" is paid by Bob and owed by
 * Alice, which moves both nets towards zero.
 *
 * Throws `LedgerInvariantError` if an entry's splits do not sum to its amount: that
 * would mean corrupted data, and silently computing balances from it would be worse.
 * The result always satisfies Σ net = 0 and is sorted by participant id.
 */
export function computeBalances(
  participantIds: readonly string[],
  entries: readonly LedgerEntry[],
): ParticipantBalance[] {
  const paid = new Map<string, number>();
  const owed = new Map<string, number>();
  const ensure = (id: string) => {
    if (!paid.has(id)) paid.set(id, 0);
    if (!owed.has(id)) owed.set(id, 0);
  };
  participantIds.forEach(ensure);

  for (const entry of entries) {
    const splitTotal = entry.splits.reduce((sum, split) => sum + split.owedBaseMinor, 0);
    if (splitTotal !== entry.baseAmountMinor) {
      throw new LedgerInvariantError(
        `Entry ${entry.id}: splits sum to ${splitTotal}, expected ${entry.baseAmountMinor}`,
      );
    }
    // Participants removed from the trip still have history: keep them in the result.
    ensure(entry.payerId);
    paid.set(entry.payerId, (paid.get(entry.payerId) ?? 0) + entry.baseAmountMinor);
    for (const split of entry.splits) {
      ensure(split.participantId);
      owed.set(split.participantId, (owed.get(split.participantId) ?? 0) + split.owedBaseMinor);
    }
  }

  return [...paid.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((participantId) => {
      const paidMinor = paid.get(participantId) ?? 0;
      const owedMinor = owed.get(participantId) ?? 0;
      return { participantId, paidMinor, owedMinor, netMinor: paidMinor - owedMinor };
    });
}
