import { computeBalances, type LedgerEntry, LedgerInvariantError } from './balances';

const entry = (id: string, payerId: string, splits: Record<string, number>): LedgerEntry => ({
  id,
  payerId,
  baseAmountMinor: Object.values(splits).reduce((a, b) => a + b, 0),
  splits: Object.entries(splits).map(([participantId, owedBaseMinor]) => ({ participantId, owedBaseMinor })),
});

const nets = (result: ReturnType<typeof computeBalances>) =>
  Object.fromEntries(result.map((b) => [b.participantId, b.netMinor]));

describe('computeBalances', () => {
  it('returns zero balances for a trip with no expenses', () => {
    expect(computeBalances(['bob', 'alice'], [])).toEqual([
      { participantId: 'alice', paidMinor: 0, owedMinor: 0, netMinor: 0 },
      { participantId: 'bob', paidMinor: 0, owedMinor: 0, netMinor: 0 },
    ]);
  });

  it('credits the payer and debits each split', () => {
    const result = computeBalances(
      ['alice', 'bob', 'carol'],
      [entry('e1', 'alice', { alice: 334, bob: 333, carol: 333 })],
    );
    expect(result).toEqual([
      { participantId: 'alice', paidMinor: 1000, owedMinor: 334, netMinor: 666 },
      { participantId: 'bob', paidMinor: 0, owedMinor: 333, netMinor: -333 },
      { participantId: 'carol', paidMinor: 0, owedMinor: 333, netMinor: -333 },
    ]);
  });

  it('nets out a recorded settlement (payer = debtor, split = creditor)', () => {
    const result = computeBalances(
      ['alice', 'bob'],
      [entry('dinner', 'alice', { alice: 1000, bob: 1000 }), entry('repay', 'bob', { alice: 1000 })],
    );
    expect(nets(result)).toEqual({ alice: 0, bob: 0 });
  });

  it('keeps participants who left the trip but still have history', () => {
    expect(nets(computeBalances(['alice'], [entry('e1', 'alice', { alice: 500, ghost: 500 })]))).toEqual({
      alice: 500,
      ghost: -500,
    });
  });

  it('always sums to zero', () => {
    const result = computeBalances(
      ['a', 'b', 'c', 'd'],
      [
        entry('1', 'a', { a: 10, b: 20, c: 30 }),
        entry('2', 'b', { d: 99 }),
        entry('3', 'd', { a: 1, b: 1, c: 1, d: 1 }),
      ],
    );
    expect(result.reduce((sum, b) => sum + b.netMinor, 0)).toBe(0);
  });

  it('refuses corrupted entries whose splits do not add up', () => {
    const corrupt: LedgerEntry = {
      id: 'bad',
      payerId: 'a',
      baseAmountMinor: 1000,
      splits: [{ participantId: 'a', owedBaseMinor: 999 }],
    };
    expect(() => computeBalances(['a'], [corrupt])).toThrow(LedgerInvariantError);
  });
});
