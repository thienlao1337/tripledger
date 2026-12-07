import { computeBalances } from '@/features/settlements/domain/balances';

import { type MergeableEntry, mergeParticipantInto, type MergeOutcome } from './merge-participant';

const split = (participantId: string, owedMinor: number, inputValue: number | null = null) => ({
  id: `s-${participantId}`,
  participantId,
  inputValue,
  owedMinor,
  owedBaseMinor: owedMinor,
});

/** Balance of `into` after the merge must equal the sum of both before, for everyone else unchanged. */
function expectBalancesPreserved(entries: MergeableEntry[], from: string, into: string) {
  const people = ['alice', 'alice2', 'bob', 'carol'];
  const ledger = (list: { payerId: string; splits: readonly { participantId: string; owedBaseMinor: number }[] }[]) =>
    list.map((e, i) => ({
      id: String(i),
      payerId: e.payerId,
      baseAmountMinor: e.splits.reduce((s, x) => s + x.owedBaseMinor, 0),
      splits: e.splits,
    }));
  const before = new Map(computeBalances(people, ledger(entries)).map((b) => [b.participantId, b.netMinor]));
  const after = entries.flatMap((entry) => {
    const outcome: MergeOutcome = mergeParticipantInto(entry, from, into);
    if (outcome.kind === 'DROP') return [];
    if (outcome.kind === 'UNCHANGED') return [entry];
    return [{ ...entry, payerId: outcome.payerId, splits: outcome.splits }];
  });
  const merged = new Map(computeBalances(people, ledger(after)).map((b) => [b.participantId, b.netMinor]));
  expect(merged.get(into)).toBe((before.get(into) ?? 0) + (before.get(from) ?? 0));
  expect(merged.get(from) ?? 0).toBe(0);
  for (const other of people.filter((p) => p !== from && p !== into)) {
    expect([other, merged.get(other)]).toEqual([other, before.get(other)]);
  }
}

describe('mergeParticipantInto', () => {
  it('leaves entries that do not mention the duplicate alone', () => {
    const entry: MergeableEntry = { kind: 'EXPENSE', payerId: 'bob', splitMode: 'EQUAL', splits: [split('bob', 500)] };
    expect(mergeParticipantInto(entry, 'alice2', 'alice')).toEqual({ kind: 'UNCHANGED' });
  });

  it('moves payer and share to the kept person, keeping an equal split equal', () => {
    const entry: MergeableEntry = {
      kind: 'EXPENSE',
      payerId: 'alice2',
      splitMode: 'EQUAL',
      splits: [split('alice2', 500), split('bob', 500)],
    };
    expect(mergeParticipantInto(entry, 'alice2', 'alice')).toEqual({
      kind: 'REWRITE',
      payerId: 'alice',
      splitMode: 'EQUAL',
      splits: [{ ...split('alice2', 500), participantId: 'alice' }, split('bob', 500)],
    });
  });

  it('adds up two shares; an equal split becomes exact amounts with the same cents', () => {
    const entry: MergeableEntry = {
      kind: 'EXPENSE',
      payerId: 'bob',
      splitMode: 'EQUAL',
      splits: [split('alice', 334), split('alice2', 333), split('bob', 333)],
    };
    expect(mergeParticipantInto(entry, 'alice2', 'alice')).toEqual({
      kind: 'REWRITE',
      payerId: 'bob',
      splitMode: 'EXACT',
      splits: [split('alice', 667, 667), split('bob', 333, 333)],
    });
  });

  it('adds up percentages', () => {
    const entry: MergeableEntry = {
      kind: 'EXPENSE',
      payerId: 'bob',
      splitMode: 'PERCENTAGE',
      splits: [split('alice', 250, 2500), split('alice2', 250, 2500), split('bob', 500, 5000)],
    };
    const outcome = mergeParticipantInto(entry, 'alice2', 'alice');
    expect(outcome).toMatchObject({
      splitMode: 'PERCENTAGE',
      splits: [split('alice', 500, 5000), split('bob', 500, 5000)],
    });
  });

  it('drops a repayment between the two, which would be a payment to oneself', () => {
    const entry: MergeableEntry = {
      kind: 'SETTLEMENT',
      payerId: 'alice2',
      splitMode: 'EXACT',
      splits: [split('alice', 1000, 1000)],
    };
    expect(mergeParticipantInto(entry, 'alice2', 'alice')).toEqual({ kind: 'DROP' });
  });

  it('keeps every balance exact: the kept person ends with the sum of both', () => {
    const entries: MergeableEntry[] = [
      { kind: 'EXPENSE', payerId: 'alice', splitMode: 'EQUAL', splits: [split('alice', 1000), split('bob', 1000)] },
      {
        kind: 'EXPENSE',
        payerId: 'alice2',
        splitMode: 'EQUAL',
        splits: [split('alice', 334), split('alice2', 333), split('carol', 333)],
      },
      {
        kind: 'EXPENSE',
        payerId: 'carol',
        splitMode: 'EXACT',
        splits: [split('alice2', 700, 700), split('bob', 300, 300)],
      },
      { kind: 'SETTLEMENT', payerId: 'alice2', splitMode: 'EXACT', splits: [split('alice', 400, 400)] },
      { kind: 'SETTLEMENT', payerId: 'bob', splitMode: 'EXACT', splits: [split('alice2', 250, 250)] },
    ];
    expectBalancesPreserved(entries, 'alice2', 'alice');
  });
});
