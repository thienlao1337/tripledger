import { createPrng } from '@/shared/lib/testing/prng';

import { compareStamps, pickWinner, type VersionStamp, winsOver } from './lww';

const v = (updatedAt: number, originDeviceId = 'a', deletedAt: number | null = null): VersionStamp => ({
  updatedAt,
  originDeviceId,
  deletedAt,
});

describe('LWW', () => {
  it('prefers the later timestamp', () => {
    expect(pickWinner(v(1), v(2))).toEqual(v(2));
    expect(pickWinner(v(2), v(1))).toEqual(v(2));
  });

  it('breaks exact timestamp ties by device id, identically on every replica', () => {
    expect(pickWinner(v(5, 'phone-a'), v(5, 'phone-b'))).toEqual(v(5, 'phone-b'));
    expect(pickWinner(v(5, 'phone-b'), v(5, 'phone-a'))).toEqual(v(5, 'phone-b'));
  });

  it('makes tombstones sticky: a delete beats a later edit', () => {
    expect(pickWinner(v(10), v(1, 'a', 1))).toEqual(v(1, 'a', 1));
    expect(winsOver(v(1, 'a', 1), v(999))).toBe(true);
  });

  it('orders two tombstones by LWW', () => {
    expect(pickWinner(v(3, 'a', 3), v(4, 'a', 4))).toEqual(v(4, 'a', 4));
  });

  it('compares stamps lexicographically', () => {
    expect(compareStamps(v(1, 'z'), v(2, 'a'))).toBe(-1);
    expect(compareStamps(v(2, 'b'), v(2, 'a'))).toBe(1);
    expect(compareStamps(v(2, 'a'), v(2, 'a'))).toBe(0);
  });

  describe('convergence properties (seeded, 5 000 triples)', () => {
    const prng = createPrng(99);
    const randomStamp = (): VersionStamp => {
      const updatedAt = prng.int(1, 6);
      return v(updatedAt, prng.pick(['a', 'b', 'c']), prng.next() < 0.25 ? updatedAt : null);
    };
    const triples = Array.from({ length: 5000 }, () => [randomStamp(), randomStamp(), randomStamp()] as const);

    it('is commutative', () => {
      for (const [a, b] of triples) expect(pickWinner(a, b)).toEqual(pickWinner(b, a));
    });

    it('is associative', () => {
      for (const [a, b, c] of triples) {
        expect(pickWinner(pickWinner(a, b), c)).toEqual(pickWinner(a, pickWinner(b, c)));
      }
    });

    it('is idempotent', () => {
      for (const [a] of triples) expect(pickWinner(a, a)).toEqual(a);
    });

    it('converges regardless of the order versions arrive in', () => {
      for (const [a, b, c] of triples) {
        const orders = [
          [a, b, c],
          [c, b, a],
          [b, a, c],
          [c, a, b],
        ];
        const results = orders.map((o) => o.reduce((acc, x) => pickWinner(acc, x)));
        for (const r of results) expect(r).toEqual(results[0]);
      }
    });
  });
});
