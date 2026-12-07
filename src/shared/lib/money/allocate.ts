/**
 * Splits an integer `total` across `weights` proportionally, so that the parts are
 * integers that sum to `total` *exactly*. Largest-remainder (Hamilton) method:
 *
 *   1. every part gets floor(total · wᵢ / W)
 *   2. the k leftover units go to the k largest remainders
 *   3. equal remainders are ordered by `priority` (default: index order)
 *
 * Guarantees (property-tested):
 *   - Σ parts = total
 *   - every part is floor(ideal) or ceil(ideal), so nobody is off by more than one unit
 *   - zero-weight entries always get 0
 *   - fully deterministic for the same inputs
 *
 * Arithmetic is BigInt: `total · wᵢ` can exceed 2^53 (e.g. weights that are themselves amounts).
 */
export function allocate(total: number, weights: readonly number[], priority?: readonly number[]): number[] {
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new RangeError(`allocate: total must be a non-negative safe integer, got ${total}`);
  }
  if (weights.length === 0) throw new RangeError('allocate: weights must not be empty');
  for (const w of weights) {
    if (!Number.isSafeInteger(w) || w < 0) {
      throw new RangeError(`allocate: weights must be non-negative safe integers, got ${w}`);
    }
  }
  const order = priority ?? weights.map((_, i) => i);
  assertPermutation(order, weights.length);

  const bigWeights = weights.map(BigInt);
  const weightSum = bigWeights.reduce((sum, w) => sum + w, 0n);
  if (weightSum === 0n) throw new RangeError('allocate: at least one weight must be positive');

  const bigTotal = BigInt(total);
  const parts = bigWeights.map((w) => (bigTotal * w) / weightSum);
  const remainders = bigWeights.map((w) => (bigTotal * w) % weightSum);
  let leftover = Number(bigTotal - parts.reduce((sum, p) => sum + p, 0n));

  const rank = new Array<number>(weights.length);
  order.forEach((index, position) => {
    rank[index] = position;
  });

  const byRemainder = weights
    .map((_, i) => i)
    .sort((a, b) => {
      const ra = remainders[a] ?? 0n;
      const rb = remainders[b] ?? 0n;
      if (ra !== rb) return ra > rb ? -1 : 1;
      return (rank[a] ?? 0) - (rank[b] ?? 0);
    });

  const result = parts.map(Number);
  for (const index of byRemainder) {
    if (leftover === 0) break;
    result[index] = (result[index] ?? 0) + 1;
    leftover--;
  }
  return result;
}

/** [0..n-1] rotated left by `offset`: spreads leftover units fairly across many allocations. */
export function rotatedOrder(length: number, offset: number): number[] {
  if (length === 0) return [];
  const start = ((offset % length) + length) % length;
  return Array.from({ length }, (_, i) => (start + i) % length);
}

function assertPermutation(order: readonly number[], length: number): void {
  if (order.length !== length) throw new RangeError('allocate: priority must be a permutation of indices');
  const seen = new Set<number>();
  for (const index of order) {
    if (!Number.isInteger(index) || index < 0 || index >= length || seen.has(index)) {
      throw new RangeError('allocate: priority must be a permutation of indices');
    }
    seen.add(index);
  }
}
