import { createPrng } from '@/shared/lib/testing/prng';

import { allocateSplitsToBase, calculateSplits, type ComputedSplit } from './split-calculator';

const owed = (splits: ComputedSplit[]) => Object.fromEntries(splits.map((s) => [s.participantId, s.owedMinor]));
const total = (values: number[]) => values.reduce((a, b) => a + b, 0);

function expectOk<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(`Expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
}

describe('calculateSplits: EQUAL', () => {
  it('splits €10.00 between three people as 3.34 + 3.33 + 3.33', () => {
    const splits = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['a', 'b', 'c'] }, 'exp-1'));
    expect(splits.map((s) => s.owedMinor).sort()).toEqual([333, 333, 334]);
    expect(total(splits.map((s) => s.owedMinor))).toBe(1000);
    expect(splits.every((s) => s.inputValue === null)).toBe(true);
  });

  it('returns splits in canonical (sorted id) order regardless of input order', () => {
    const a = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['c', 'a', 'b'] }, 'exp-1'));
    const b = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['b', 'c', 'a'] }, 'exp-1'));
    expect(a.map((s) => s.participantId)).toEqual(['a', 'b', 'c']);
    expect(a).toEqual(b);
  });

  it('is deterministic per expense, but rotates who absorbs the extra cent across expenses', () => {
    const extraCentTakers = new Map<string, number>();
    for (let i = 0; i < 300; i++) {
      const splits = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['a', 'b', 'c'] }, `exp-${i}`));
      const again = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['a', 'b', 'c'] }, `exp-${i}`));
      expect(again).toEqual(splits);
      const taker = splits.find((s) => s.owedMinor === 334)?.participantId ?? '?';
      extraCentTakers.set(taker, (extraCentTakers.get(taker) ?? 0) + 1);
    }
    // Each of the three people absorbs the extra cent for a fair share of expenses.
    for (const id of ['a', 'b', 'c']) expect(extraCentTakers.get(id)).toBeGreaterThan(60);
  });

  it('handles one cent among three people', () => {
    const splits = expectOk(calculateSplits(1, { mode: 'EQUAL', participantIds: ['a', 'b', 'c'] }, 'exp-1'));
    expect(splits.map((s) => s.owedMinor).sort()).toEqual([0, 0, 1]);
  });

  it('rejects duplicates and empty participant lists', () => {
    expect(calculateSplits(1000, { mode: 'EQUAL', participantIds: [] }, 'e')).toEqual({
      ok: false,
      error: { code: 'NO_PARTICIPANTS' },
    });
    expect(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['a', 'b', 'a'] }, 'e')).toEqual({
      ok: false,
      error: { code: 'DUPLICATE_PARTICIPANT', participantId: 'a' },
    });
  });

  it('treats a non-positive amount as a programming error', () => {
    expect(() => calculateSplits(0, { mode: 'EQUAL', participantIds: ['a'] }, 'e')).toThrow(RangeError);
  });
});

describe('calculateSplits: EXACT', () => {
  it('uses the entered amounts verbatim and keeps them for editing', () => {
    const splits = expectOk(
      calculateSplits(
        2500,
        {
          mode: 'EXACT',
          shares: [
            { participantId: 'b', amountMinor: 1000 },
            { participantId: 'a', amountMinor: 1500 },
          ],
        },
        'e',
      ),
    );
    expect(splits).toEqual([
      { participantId: 'a', inputValue: 1500, owedMinor: 1500 },
      { participantId: 'b', inputValue: 1000, owedMinor: 1000 },
    ]);
  });

  it('reports how much is left to assign when the shares fall short', () => {
    expect(
      calculateSplits(
        2500,
        {
          mode: 'EXACT',
          shares: [
            { participantId: 'a', amountMinor: 1000 },
            { participantId: 'b', amountMinor: 1000 },
          ],
        },
        'e',
      ),
    ).toEqual({
      ok: false,
      error: { code: 'EXACT_SUM_MISMATCH', expectedMinor: 2500, actualMinor: 2000, remainingMinor: 500 },
    });
  });

  it('reports over-assignment as a negative remainder', () => {
    const result = calculateSplits(1000, { mode: 'EXACT', shares: [{ participantId: 'a', amountMinor: 1001 }] }, 'e');
    expect(result).toMatchObject({ ok: false, error: { code: 'EXACT_SUM_MISMATCH', remainingMinor: -1 } });
  });

  it('allows zero shares for people who were present but did not partake', () => {
    const splits = expectOk(
      calculateSplits(
        1000,
        {
          mode: 'EXACT',
          shares: [
            { participantId: 'a', amountMinor: 1000 },
            { participantId: 'b', amountMinor: 0 },
          ],
        },
        'e',
      ),
    );
    expect(owed(splits)).toEqual({ a: 1000, b: 0 });
  });

  it('rejects negative or fractional shares', () => {
    expect(calculateSplits(1000, { mode: 'EXACT', shares: [{ participantId: 'a', amountMinor: -1 }] }, 'e')).toEqual({
      ok: false,
      error: { code: 'INVALID_SHARE', participantId: 'a' },
    });
    expect(
      calculateSplits(1000, { mode: 'EXACT', shares: [{ participantId: 'a', amountMinor: 999.5 }] }, 'e'),
    ).toMatchObject({
      ok: false,
      error: { code: 'INVALID_SHARE' },
    });
  });
});

describe('calculateSplits: PERCENTAGE', () => {
  it('splits €10.00 as 33.33 % / 33.33 % / 33.34 % without losing a cent', () => {
    const splits = expectOk(
      calculateSplits(
        1000,
        {
          mode: 'PERCENTAGE',
          shares: [
            { participantId: 'a', basisPoints: 3333 },
            { participantId: 'b', basisPoints: 3333 },
            { participantId: 'c', basisPoints: 3334 },
          ],
        },
        'e',
      ),
    );
    expect(total(splits.map((s) => s.owedMinor))).toBe(1000);
    expect(splits.map((s) => s.inputValue)).toEqual([3333, 3333, 3334]);
    // 333.3 / 333.3 / 333.4 cents → one leftover cent goes to the largest remainder (c).
    expect(owed(splits)).toEqual({ a: 333, b: 333, c: 334 });
  });

  it('rejects 33.33 % × 3 (= 99.99 %) and reports what is missing', () => {
    expect(
      calculateSplits(
        1000,
        {
          mode: 'PERCENTAGE',
          shares: ['a', 'b', 'c'].map((participantId) => ({ participantId, basisPoints: 3333 })),
        },
        'e',
      ),
    ).toEqual({
      ok: false,
      error: {
        code: 'PERCENTAGE_SUM_MISMATCH',
        expectedBasisPoints: 10000,
        actualBasisPoints: 9999,
        remainingBasisPoints: 1,
      },
    });
  });

  it('rejects all-zero percentages distinctly', () => {
    expect(
      calculateSplits(1000, { mode: 'PERCENTAGE', shares: [{ participantId: 'a', basisPoints: 0 }] }, 'e'),
    ).toEqual({
      ok: false,
      error: { code: 'ALL_SHARES_ZERO' },
    });
  });

  it('gives exactly 0 to a 0 % participant', () => {
    const splits = expectOk(
      calculateSplits(
        999,
        {
          mode: 'PERCENTAGE',
          shares: [
            { participantId: 'a', basisPoints: 5000 },
            { participantId: 'b', basisPoints: 0 },
            { participantId: 'c', basisPoints: 5000 },
          ],
        },
        'e',
      ),
    );
    expect(owed(splits).b).toBe(0);
    expect(total(splits.map((s) => s.owedMinor))).toBe(999);
  });
});

describe('allocateSplitsToBase', () => {
  it('converts a $10.00 three-way split into exactly €9.20 of base shares', () => {
    const splits = expectOk(calculateSplits(1000, { mode: 'EQUAL', participantIds: ['a', 'b', 'c'] }, 'exp-usd'));
    const base = allocateSplitsToBase(splits, 920, 'exp-usd');
    expect(total(base)).toBe(920);
    expect([...base].sort()).toEqual([306, 307, 307]);
  });

  it('keeps zero shares at zero in the base currency', () => {
    const splits: ComputedSplit[] = [
      { participantId: 'a', inputValue: 1000, owedMinor: 1000 },
      { participantId: 'b', inputValue: 0, owedMinor: 0 },
    ];
    expect(allocateSplitsToBase(splits, 3712, 'e')).toEqual([3712, 0]);
  });

  it('always sums exactly to the base amount (seeded, 1 000 random expenses)', () => {
    const prng = createPrng(42);
    for (let i = 0; i < 1000; i++) {
      const people = Array.from({ length: prng.int(1, 9) }, (_, k) => `p${k}`);
      const amount = prng.int(1, 1_000_000);
      const splits = expectOk(calculateSplits(amount, { mode: 'EQUAL', participantIds: people }, `e${i}`));
      const baseAmount = prng.int(1, 5_000_000);
      expect(total(allocateSplitsToBase(splits, baseAmount, `e${i}`))).toBe(baseAmount);
    }
  });
});
