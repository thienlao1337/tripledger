import { createPrng } from '../testing/prng';
import { allocate, rotatedOrder } from './allocate';

describe('allocate', () => {
  it('splits €10.00 three ways as 3.34 / 3.33 / 3.33, never losing a cent', () => {
    expect(allocate(1000, [1, 1, 1])).toEqual([334, 333, 333]);
  });

  it('gives leftover cents by priority when remainders tie', () => {
    expect(allocate(1000, [1, 1, 1], [2, 0, 1])).toEqual([333, 333, 334]);
    expect(allocate(1001, [1, 1, 1], [1, 2, 0])).toEqual([333, 334, 334]);
  });

  it('gives leftovers to the largest remainders before consulting priority', () => {
    // ideal: 333.33…, 666.66…: the larger remainder wins even though index 0 has priority.
    expect(allocate(1000, [1, 2], [0, 1])).toEqual([333, 667]);
  });

  it('distributes one cent among three people without inventing money', () => {
    expect(allocate(1, [1, 1, 1])).toEqual([1, 0, 0]);
    expect(allocate(0, [1, 1, 1])).toEqual([0, 0, 0]);
  });

  it('never gives anything to zero-weight entries', () => {
    expect(allocate(1000, [0, 1, 0, 1, 0])).toEqual([0, 500, 0, 500, 0]);
    expect(allocate(1001, [0, 1, 0, 1, 0], [0, 1, 2, 3, 4])).toEqual([0, 501, 0, 500, 0]);
  });

  it('stays exact where float maths would not (weights that overflow 2^53 when multiplied)', () => {
    const total = 9_999_999_999;
    const parts = allocate(total, [3_333_333_333, 3_333_333_333, 3_333_333_333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
    expect(parts).toEqual([3_333_333_333, 3_333_333_333, 3_333_333_333]);
  });

  it.each([
    ['negative total', () => allocate(-1, [1])],
    ['fractional total', () => allocate(10.5, [1])],
    ['empty weights', () => allocate(10, [])],
    ['all-zero weights', () => allocate(10, [0, 0])],
    ['negative weight', () => allocate(10, [1, -1])],
    ['priority that is not a permutation', () => allocate(10, [1, 1], [0, 0])],
  ])('rejects %s', (_label, run) => {
    expect(run).toThrow(RangeError);
  });

  describe('properties (seeded, 2 000 random cases)', () => {
    const prng = createPrng(0xc0ffee);
    const cases = Array.from({ length: 2000 }, () => {
      const n = prng.int(1, 12);
      const weights: number[] = Array.from({ length: n }, () => (prng.next() < 0.15 ? 0 : prng.int(1, 50_000)));
      if (!weights.some((w) => w > 0)) weights[0] = 1;
      const priority = rotatedOrder(n, prng.int(0, 100));
      return { total: prng.int(0, 5_000_000), weights, priority };
    });

    it('always sums exactly to the total', () => {
      for (const { total, weights, priority } of cases) {
        expect(allocate(total, weights, priority).reduce((a, b) => a + b, 0)).toBe(total);
      }
    });

    it('keeps every part within one unit of its ideal share (floor or ceil)', () => {
      for (const { total, weights, priority } of cases) {
        const sum = weights.reduce((a, b) => a + b, 0);
        allocate(total, weights, priority).forEach((part, i) => {
          const ideal = (total * (weights[i] ?? 0)) / sum;
          expect(part).toBeGreaterThanOrEqual(Math.floor(ideal) - 1e-9);
          expect(part).toBeLessThanOrEqual(Math.ceil(ideal) + 1e-9);
        });
      }
    });

    it('is deterministic', () => {
      for (const { total, weights, priority } of cases.slice(0, 200)) {
        expect(allocate(total, weights, priority)).toEqual(allocate(total, weights, priority));
      }
    });
  });
});

describe('rotatedOrder', () => {
  it('rotates indices left, wrapping offsets of any size or sign', () => {
    expect(rotatedOrder(4, 1)).toEqual([1, 2, 3, 0]);
    expect(rotatedOrder(4, 9)).toEqual([1, 2, 3, 0]);
    expect(rotatedOrder(4, -1)).toEqual([3, 0, 1, 2]);
    expect(rotatedOrder(0, 3)).toEqual([]);
  });
});
