import { createPrng } from '@/shared/lib/testing/prng';

import { type Balance, simplifyDebts, simplifyDebtsGreedy, type Transfer } from './simplifyDebts';

const balances = (entries: Record<string, number>): Balance[] =>
  Object.entries(entries).map(([participantId, netMinor]) => ({ participantId, netMinor }));

/** Applies transfers to balances; a correct settlement leaves everyone at zero. */
function applyTransfers(input: readonly Balance[], transfers: readonly Transfer[]): Map<string, number> {
  const net = new Map(input.map((b) => [b.participantId, b.netMinor]));
  for (const t of transfers) {
    net.set(t.fromParticipantId, (net.get(t.fromParticipantId) ?? NaN) + t.amountMinor);
    net.set(t.toParticipantId, (net.get(t.toParticipantId) ?? NaN) - t.amountMinor);
  }
  return net;
}

function expectSettles(input: readonly Balance[], transfers: readonly Transfer[]): void {
  for (const [id, remaining] of applyTransfers(input, transfers)) {
    if (remaining !== 0) throw new Error(`${id} left with ${remaining}`);
  }
  for (const t of transfers) {
    expect(Number.isSafeInteger(t.amountMinor) && t.amountMinor > 0).toBe(true);
    expect(t.fromParticipantId).not.toBe(t.toParticipantId);
  }
}

/**
 * Independent oracle: the true minimum is k − (max number of zero-sum blocks), found by
 * brute-force enumeration of blocks: a different formulation from the DP under test.
 */
function bruteForceMinimumTransfers(input: readonly Balance[]): number {
  const values = input.map((b) => b.netMinor).filter((v) => v !== 0);
  const maxBlocks = (items: readonly number[]): number => {
    if (items.length === 0) return 0;
    const [first, ...rest] = items as [number, ...number[]];
    let best = 0;
    for (let mask = 0; mask < 1 << rest.length; mask++) {
      let sum = first;
      const remaining: number[] = [];
      rest.forEach((v, i) => (mask & (1 << i) ? (sum += v) : remaining.push(v)));
      if (sum === 0) best = Math.max(best, 1 + maxBlocks(remaining));
    }
    return best;
  };
  return values.length - maxBlocks(values);
}

/** Random balances that sum to zero, with some exact zero-sum structure planted. */
function randomBalances(prng: ReturnType<typeof createPrng>, count: number): Balance[] {
  const values: number[] = [];
  while (values.length < count - 1) {
    if (prng.next() < 0.25 && values.length < count - 2) {
      const v = prng.int(1, 50) * 100;
      values.push(v, -v); // planted pair: the case plain greedy tends to miss
    } else {
      values.push(prng.int(-20, 20) * 100);
    }
  }
  values.push(-values.reduce((a, b) => a + b, 0));
  // Shuffle so planted pairs are not adjacent.
  for (let i = values.length - 1; i > 0; i--) {
    const j = prng.int(0, i);
    [values[i], values[j]] = [values[j] as number, values[i] as number];
  }
  return values.map((netMinor, i) => ({ participantId: `p${String(i).padStart(2, '0')}`, netMinor }));
}

describe('simplifyDebts', () => {
  it('returns no transfers when everyone is settled', () => {
    expect(simplifyDebts([])).toEqual([]);
    expect(simplifyDebts(balances({ alice: 0, bob: 0 }))).toEqual([]);
  });

  it('collapses a chain: A owes B €10 and B owes C €10 → A pays C €10', () => {
    // Nets: A −10, B 0, C +10
    expect(simplifyDebts(balances({ A: -1000, B: 0, C: 1000 }))).toEqual([
      { fromParticipantId: 'A', toParticipantId: 'C', amountMinor: 1000 },
    ]);
  });

  it('cancels a circular debt entirely (A→B→C→A, €10 each)', () => {
    // Each person pays €10 and receives €10, so every net is 0.
    expect(simplifyDebts(balances({ A: 0, B: 0, C: 0 }))).toEqual([]);
  });

  it('settles a partial cycle with the residual only', () => {
    // A→B €10, B→C €10, C→A €4  ⇒  A −6, B 0, C +6
    expect(simplifyDebts(balances({ A: -600, B: 0, C: 600 }))).toEqual([
      { fromParticipantId: 'A', toParticipantId: 'C', amountMinor: 600 },
    ]);
  });

  it('handles the classic "one person paid for everyone" star', () => {
    expect(simplifyDebts(balances({ alice: 2000, bob: -1000, carol: -1000 }))).toEqual([
      { fromParticipantId: 'bob', toParticipantId: 'alice', amountMinor: 1000 },
      { fromParticipantId: 'carol', toParticipantId: 'alice', amountMinor: 1000 },
    ]);
  });

  it('settles rounding remainders down to the last cent', () => {
    // €10.00 dinner paid by A, split 3.34 / 3.33 / 3.33
    const input = balances({ A: 666, B: -333, C: -333 });
    const transfers = simplifyDebts(input);
    expectSettles(input, transfers);
    expect(transfers).toHaveLength(2);
  });

  it('beats plain greedy where greedy is suboptimal: [+7, +10, −6, −4, −7]', () => {
    const input = balances({ a: 700, b: 1000, c: -600, d: -400, e: -700 });

    const greedy = simplifyDebtsGreedy(input);
    const optimal = simplifyDebts(input);

    expectSettles(input, greedy);
    expectSettles(input, optimal);
    expect(greedy).toHaveLength(4);
    expect(optimal).toHaveLength(3);
    expect(optimal).toEqual([
      { fromParticipantId: 'c', toParticipantId: 'b', amountMinor: 600 },
      { fromParticipantId: 'd', toParticipantId: 'b', amountMinor: 400 },
      { fromParticipantId: 'e', toParticipantId: 'a', amountMinor: 700 },
    ]);
  });

  it('is deterministic: input order never changes the suggestion', () => {
    const input = balances({ zoe: 1500, adam: -500, mia: -1000, li: 300, ola: -300 });
    const expected = simplifyDebts(input);
    expect(simplifyDebts([...input].reverse())).toEqual(expected);
    expect(simplifyDebts([input[2]!, input[0]!, input[4]!, input[1]!, input[3]!])).toEqual(expected);
  });

  it('breaks ties between equal creditors by id', () => {
    expect(simplifyDebts(balances({ x: -1000, b: 500, a: 500 }))).toEqual([
      { fromParticipantId: 'x', toParticipantId: 'a', amountMinor: 500 },
      { fromParticipantId: 'x', toParticipantId: 'b', amountMinor: 500 },
    ]);
  });

  it.each([
    ['balances that do not sum to zero', balances({ a: 100, b: -99 }), /sum to zero/],
    [
      'duplicate participants',
      [
        { participantId: 'a', netMinor: 1 },
        { participantId: 'a', netMinor: -1 },
      ],
      /duplicate/,
    ],
    ['fractional amounts', balances({ a: 0.5, b: -0.5 }), /non-integer/],
  ])('rejects %s', (_label, input, message) => {
    expect(() => simplifyDebts(input)).toThrow(message);
  });

  describe('properties (seeded random trips)', () => {
    const prng = createPrng(20261207);

    it('matches the brute-force optimum for up to 8 people (300 cases)', () => {
      for (let i = 0; i < 300; i++) {
        const input = randomBalances(prng, prng.int(2, 8));
        const transfers = simplifyDebts(input);
        expectSettles(input, transfers);
        expect(transfers).toHaveLength(bruteForceMinimumTransfers(input));
      }
    });

    it('is never worse than plain greedy, which is never worse than k − 1 (500 cases, ≤ 16 people)', () => {
      for (let i = 0; i < 500; i++) {
        const input = randomBalances(prng, prng.int(2, 16));
        const k = input.filter((b) => b.netMinor !== 0).length;
        const optimal = simplifyDebts(input);
        const greedy = simplifyDebtsGreedy(input);
        expectSettles(input, optimal);
        expectSettles(input, greedy);
        expect(optimal.length).toBeLessThanOrEqual(greedy.length);
        expect(greedy.length).toBeLessThanOrEqual(Math.max(0, k - 1));
      }
    });

    it('never makes anyone both pay and receive', () => {
      for (let i = 0; i < 200; i++) {
        const transfers = simplifyDebts(randomBalances(prng, prng.int(2, 12)));
        const payers = new Set(transfers.map((t) => t.fromParticipantId));
        expect(transfers.some((t) => payers.has(t.toParticipantId))).toBe(false);
      }
    });
  });

  describe('scale', () => {
    it('solves 16 people exactly in well under a frame budget', () => {
      const input = randomBalances(createPrng(7), 16);
      const started = performance.now();
      const transfers = simplifyDebts(input);
      expect(performance.now() - started).toBeLessThan(200);
      expectSettles(input, transfers);
    });

    it('falls back to greedy for very large groups and still settles in ≤ k − 1 transfers', () => {
      const input = randomBalances(createPrng(8), 500);
      const started = performance.now();
      const transfers = simplifyDebts(input);
      expect(performance.now() - started).toBeLessThan(200);
      expectSettles(input, transfers);
      expect(transfers.length).toBeLessThan(input.filter((b) => b.netMinor !== 0).length);
    });
  });
});
