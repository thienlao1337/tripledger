/**
 * Debt simplification: the fewest transfers that bring every balance to zero.
 *
 * Input: net balances in minor units (positive = is owed, negative = owes), Σ = 0.
 * Output: transfers `from → to` that settle everything.
 *
 * Algorithm
 * ---------
 * 1. **Zero-sum partition (exact, small groups).** The minimum number of transfers for
 *    k non-zero balances is k − m, where m is the largest number of disjoint groups
 *    that each sum to zero (each group of size s needs s − 1 transfers, and no group
 *    can do better). Finding m is NP-hard in general, but a subset DP solves it in
 *    O(2^k · k) which is instant for k ≤ 16, i.e. any realistic trip.
 * 2. **Greedy minimum cash flow, inside each group.** Repeatedly match the largest
 *    creditor with the largest debtor and transfer min(credit, debt). Every step
 *    zeroes at least one person, so a group of size s needs at most s − 1 transfers,
 *    which is exactly optimal for a group with no zero-sum subgroup.
 *
 * Plain greedy alone (step 2 on everyone) is NOT optimal: for [+7, +10, −6, −4, −7]
 * it needs 4 transfers, while {+7, −7} {+10, −6, −4} needs 3. Above the exact limit
 * we fall back to plain greedy, which still guarantees ≤ k − 1 transfers.
 *
 * Determinism: inputs are canonicalised by participant id and every tie is broken by
 * id, so all devices suggest the same transfers for the same balances.
 */

export type Balance = { readonly participantId: string; readonly netMinor: number };

export type Transfer = {
  readonly fromParticipantId: string;
  readonly toParticipantId: string;
  readonly amountMinor: number;
};

export type SimplifyDebtsOptions = {
  /** Max non-zero balances for the exact partition step. 0 disables it (pure greedy). */
  readonly exactPartitionLimit?: number;
};

export const DEFAULT_EXACT_PARTITION_LIMIT = 16;

export function simplifyDebts(balances: readonly Balance[], options: SimplifyDebtsOptions = {}): Transfer[] {
  const limit = options.exactPartitionLimit ?? DEFAULT_EXACT_PARTITION_LIMIT;
  const nonZero = canonicalize(balances).filter((b) => b.netMinor !== 0);
  if (nonZero.length === 0) return [];

  const groups = nonZero.length <= limit ? partitionIntoZeroSumGroups(nonZero) : [nonZero];
  return groups.flatMap(settleGreedily).sort(compareTransfers);
}

/** Step 2 on its own, exported for comparison and benchmarking. Same validation and determinism. */
export function simplifyDebtsGreedy(balances: readonly Balance[]): Transfer[] {
  return simplifyDebts(balances, { exactPartitionLimit: 0 });
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function canonicalize(balances: readonly Balance[]): Balance[] {
  const seen = new Set<string>();
  let sum = 0;
  for (const { participantId, netMinor } of balances) {
    if (!Number.isSafeInteger(netMinor)) {
      throw new RangeError(`simplifyDebts: ${participantId} has a non-integer balance ${netMinor}`);
    }
    if (seen.has(participantId)) throw new RangeError(`simplifyDebts: duplicate participant ${participantId}`);
    seen.add(participantId);
    sum += netMinor;
  }
  if (sum !== 0) throw new RangeError(`simplifyDebts: balances must sum to zero, got ${sum}`);
  return [...balances].sort((a, b) => compareIds(a.participantId, b.participantId));
}

// ---------------------------------------------------------------------------
// Step 1: maximum zero-sum partition (subset DP)
// ---------------------------------------------------------------------------

/**
 * dp[mask] = the most zero-sum groups that the members of `mask` can be split into,
 * when members are peeled off one at a time and a group closes whenever the remaining
 * set sums to zero. Reconstruction walks from the full set down to the empty set, always
 * removing the lowest-index member that keeps the optimum (deterministic).
 */
function partitionIntoZeroSumGroups(balances: readonly Balance[]): Balance[][] {
  const n = balances.length;
  const full = (1 << n) - 1;
  const sums = new Float64Array(1 << n); // exact: |Σ| < 2^53 for safe-integer inputs in practice
  const dp = new Int8Array(1 << n);

  for (let mask = 1; mask <= full; mask++) {
    const lowBit = mask & -mask;
    sums[mask] = (sums[mask ^ lowBit] ?? 0) + (balances[31 - Math.clz32(lowBit)]?.netMinor ?? 0);
    let best = 0;
    for (let rest = mask; rest !== 0; rest &= rest - 1) {
      const candidate = dp[mask ^ (rest & -rest)] ?? 0;
      if (candidate > best) best = candidate;
    }
    dp[mask] = best + (sums[mask] === 0 ? 1 : 0);
  }

  const groups: Balance[][] = [];
  let current: Balance[] = [];
  let mask = full;
  while (mask !== 0) {
    const target = (dp[mask] ?? 0) - (sums[mask] === 0 ? 1 : 0);
    let chosen = -1;
    for (let i = 0; i < n; i++) {
      if (mask & (1 << i) && dp[mask ^ (1 << i)] === target) {
        chosen = i;
        break;
      }
    }
    const member = balances[chosen];
    if (member === undefined) throw new Error('simplifyDebts: partition reconstruction failed');
    current.push(member);
    mask ^= 1 << chosen;
    if (sums[mask] === 0) {
      groups.push(current);
      current = [];
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Step 2: greedy minimum cash flow
// ---------------------------------------------------------------------------

type Party = { participantId: string; amount: number };

/** Larger amount first; ties broken by id so the result never depends on input order. */
const largestFirst = (a: Party, b: Party) => b.amount - a.amount || compareIds(a.participantId, b.participantId);

function settleGreedily(group: readonly Balance[]): Transfer[] {
  const creditors = new MaxHeap<Party>(largestFirst);
  const debtors = new MaxHeap<Party>(largestFirst);
  for (const { participantId, netMinor } of group) {
    if (netMinor > 0) creditors.push({ participantId, amount: netMinor });
    else if (netMinor < 0) debtors.push({ participantId, amount: -netMinor });
  }

  const transfers: Transfer[] = [];
  for (;;) {
    const creditor = creditors.pop();
    const debtor = debtors.pop();
    if (!creditor || !debtor) break;

    const amountMinor = Math.min(creditor.amount, debtor.amount);
    transfers.push({ fromParticipantId: debtor.participantId, toParticipantId: creditor.participantId, amountMinor });

    if (creditor.amount > amountMinor) creditors.push({ ...creditor, amount: creditor.amount - amountMinor });
    if (debtor.amount > amountMinor) debtors.push({ ...debtor, amount: debtor.amount - amountMinor });
  }
  return transfers;
}

/** Binary heap; `compare(a, b) < 0` means `a` comes out first. */
class MaxHeap<T> {
  private readonly items: T[] = [];
  constructor(private readonly compare: (a: T, b: T) => number) {}

  push(item: T): void {
    const items = this.items;
    items.push(item);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(items[i] as T, items[parent] as T) >= 0) break;
      [items[i], items[parent]] = [items[parent] as T, items[i] as T];
      i = parent;
    }
  }

  pop(): T | undefined {
    const items = this.items;
    const top = items[0];
    const last = items.pop();
    if (items.length === 0 || last === undefined) return top;
    items[0] = last;
    let i = 0;
    for (;;) {
      const left = 2 * i + 1;
      const right = left + 1;
      let first = i;
      if (left < items.length && this.compare(items[left] as T, items[first] as T) < 0) first = left;
      if (right < items.length && this.compare(items[right] as T, items[first] as T) < 0) first = right;
      if (first === i) return top;
      [items[i], items[first]] = [items[first] as T, items[i] as T];
      i = first;
    }
  }
}

function compareTransfers(a: Transfer, b: Transfer): number {
  return (
    compareIds(a.fromParticipantId, b.fromParticipantId) ||
    compareIds(a.toParticipantId, b.toParticipantId) ||
    b.amountMinor - a.amountMinor
  );
}

function compareIds(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
