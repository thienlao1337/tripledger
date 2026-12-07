/**
 * Last-Write-Wins with sticky tombstones. The single conflict rule used by the client
 * (on ack and on pull) and by the server (on push), so all replicas converge.
 *
 *   order key  = (updatedAt, originDeviceId), compared lexicographically
 *   tombstones = a deleted version beats any live version ("delete wins")
 *
 * `pickWinner` is commutative, associative and idempotent on version stamps
 * (property-tested), the requirements for convergence regardless of delivery order.
 */
export type VersionStamp = {
  readonly updatedAt: number;
  readonly originDeviceId: string;
  readonly deletedAt: number | null;
};

export function compareStamps(a: VersionStamp, b: VersionStamp): number {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt < b.updatedAt ? -1 : 1;
  if (a.originDeviceId !== b.originDeviceId) return a.originDeviceId < b.originDeviceId ? -1 : 1;
  return 0;
}

/** Returns the winning version. On identical stamps returns `a` (they describe the same write). */
export function pickWinner<T extends VersionStamp>(a: T, b: T): T {
  const aDeleted = a.deletedAt !== null;
  const bDeleted = b.deletedAt !== null;
  if (aDeleted !== bDeleted) return aDeleted ? a : b;
  return compareStamps(a, b) >= 0 ? a : b;
}

/** True when `candidate` would win (or tie) against `other`. */
export function winsOver(candidate: VersionStamp, other: VersionStamp): boolean {
  return pickWinner(candidate, other) === candidate;
}
