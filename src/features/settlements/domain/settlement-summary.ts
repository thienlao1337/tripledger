import { simplifyDebts, type Transfer } from '../simplifyDebts';
import { computeBalances, type LedgerEntry, type ParticipantBalance } from './balances';

export type NamedBalance = ParticipantBalance & { readonly displayName: string; readonly isActive: boolean };
export type NamedTransfer = Transfer & { readonly fromName: string; readonly toName: string };

export type SettlementSummary = {
  readonly balances: readonly NamedBalance[];
  readonly transfers: readonly NamedTransfer[];
  readonly isSettled: boolean;
};

export const FORMER_PARTICIPANT_NAME = 'Former participant';

/**
 * Everything the trip dashboard shows about money owed, in one pure function:
 * balances (largest creditor first) and the minimal set of transfers to settle up.
 */
export function summarizeSettlement(
  participants: readonly { readonly id: string; readonly displayName: string }[],
  ledger: readonly LedgerEntry[],
): SettlementSummary {
  const names = new Map(participants.map((p) => [p.id, p.displayName]));
  const nameOf = (id: string) => names.get(id) ?? FORMER_PARTICIPANT_NAME;

  const balances = computeBalances(
    participants.map((p) => p.id),
    ledger,
  )
    .map((b) => ({ ...b, displayName: nameOf(b.participantId), isActive: names.has(b.participantId) }))
    .sort((a, b) => b.netMinor - a.netMinor || a.displayName.localeCompare(b.displayName));

  const transfers = simplifyDebts(balances).map((t) => ({
    ...t,
    fromName: nameOf(t.fromParticipantId),
    toName: nameOf(t.toParticipantId),
  }));

  return { balances, transfers, isSettled: transfers.length === 0 };
}
