import { type CachedRate } from '@/features/expenses/domain/fx-rates';
import { type ExpenseContext, type PreparedExpense, prepareExpense } from '@/features/expenses/domain/prepare-expense';

import { simplifyDebts } from '../simplifyDebts';
import { computeBalances, type LedgerEntry } from './balances';

/**
 * End-to-end through every pure module of the domain: a multi-currency trip is logged,
 * balanced, simplified, settled via recorded repayments, and must end at exactly zero.
 */
const NOW = 1_765_000_000_000;
const people = ['alice', 'bob', 'carol', 'dmytro'];
const rates: CachedRate[] = [
  { baseCurrency: 'EUR', quoteCurrency: 'USD', rate: '0.92', fetchedAt: NOW },
  { baseCurrency: 'EUR', quoteCurrency: 'UAH', rate: '0.0219', fetchedAt: NOW },
];

let counter = 0;
function log(input: Record<string, unknown>): LedgerEntry & { prepared: PreparedExpense } {
  const context: ExpenseContext = {
    expenseId: `exp-${++counter}`,
    tripBaseCurrency: 'EUR',
    participantIds: new Set(people),
    cachedRates: rates,
    now: NOW,
  };
  const result = prepareExpense({ category: 'OTHER', occurredOn: '2026-05-01', ...input }, context);
  if (!result.ok) throw new Error(`prepareExpense failed: ${JSON.stringify(result.error)}`);
  return {
    id: context.expenseId,
    payerId: result.value.payerId,
    baseAmountMinor: result.value.baseAmountMinor,
    splits: result.value.splits,
    prepared: result.value,
  };
}

describe('a multi-currency trip, end to end', () => {
  const ledger = [
    log({
      description: 'Hotel',
      amountMinor: 45_000,
      currency: 'EUR',
      payerId: 'alice',
      split: { mode: 'EQUAL', participantIds: people },
    }),
    log({
      description: 'Car rental',
      amountMinor: 18_999,
      currency: 'USD',
      payerId: 'bob',
      split: {
        mode: 'PERCENTAGE',
        shares: [
          { participantId: 'alice', basisPoints: 2500 },
          { participantId: 'bob', basisPoints: 2500 },
          { participantId: 'carol', basisPoints: 3333 },
          { participantId: 'dmytro', basisPoints: 1667 },
        ],
      },
    }),
    log({
      description: 'Borscht night',
      amountMinor: 210_000,
      currency: 'UAH',
      payerId: 'dmytro',
      split: { mode: 'EQUAL', participantIds: ['carol', 'dmytro', 'bob'] },
    }),
    log({
      description: 'Museum',
      amountMinor: 3_600,
      currency: 'EUR',
      payerId: 'carol',
      split: {
        mode: 'EXACT',
        shares: [
          { participantId: 'alice', amountMinor: 1_200 },
          { participantId: 'carol', amountMinor: 2_400 },
        ],
      },
    }),
    log({
      description: 'Coffee',
      amountMinor: 1_000,
      currency: 'EUR',
      payerId: 'alice',
      split: { mode: 'EQUAL', participantIds: ['alice', 'bob', 'carol'] },
    }),
  ];

  it('converts each expense once and keeps every split exact in both currencies', () => {
    for (const { prepared } of ledger) {
      expect(prepared.splits.reduce((s, x) => s + x.owedMinor, 0)).toBe(prepared.amountMinor);
      expect(prepared.splits.reduce((s, x) => s + x.owedBaseMinor, 0)).toBe(prepared.baseAmountMinor);
    }
    expect(ledger.map((e) => e.baseAmountMinor)).toEqual([45_000, 17_479, 4_599, 3_600, 1_000]);
  });

  it('balances sum to zero and simplify to at most n − 1 transfers', () => {
    const balances = computeBalances(people, ledger);
    expect(balances.reduce((s, b) => s + b.netMinor, 0)).toBe(0);
    expect(simplifyDebts(balances).length).toBeLessThanOrEqual(people.length - 1);
  });

  it('recording the suggested transfers as settlements leaves everyone at exactly zero', () => {
    const transfers = simplifyDebts(computeBalances(people, ledger));
    const repayments = transfers.map((t) =>
      log({
        kind: 'SETTLEMENT',
        description: `${t.fromParticipantId} → ${t.toParticipantId}`,
        amountMinor: t.amountMinor,
        currency: 'EUR',
        payerId: t.fromParticipantId,
        split: { mode: 'EXACT', shares: [{ participantId: t.toParticipantId, amountMinor: t.amountMinor }] },
      }),
    );

    const after = computeBalances(people, [...ledger, ...repayments]);
    expect(after.every((b) => b.netMinor === 0)).toBe(true);
    expect(simplifyDebts(after)).toEqual([]);
  });
});
