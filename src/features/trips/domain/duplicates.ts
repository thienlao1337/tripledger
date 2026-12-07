import type { ParticipantKind } from '@/core/db/enums';

import { normalizeName } from './trip-schema';

type Person = {
  readonly id: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly createdAt: number;
};

export type DuplicateGroup<P extends Person> = {
  /** The one that stays: this device's own participant, else the first one added. */
  readonly keep: P;
  readonly duplicates: readonly P[];
};

/**
 * People with the same name (ignoring case and spaces) in one trip. They happen when two
 * offline devices add "Dana" at the same time (ADR 013); the UI offers to merge them.
 */
export function findDuplicates<P extends Person>(people: readonly P[]): DuplicateGroup<P>[] {
  const groups = new Map<string, P[]>();
  for (const person of people) {
    const key = normalizeName(person.displayName);
    groups.set(key, [...(groups.get(key) ?? []), person]);
  }
  return [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => {
      const [keep, ...duplicates] = [...group].sort(
        (a, b) =>
          Number(b.kind === 'SELF') - Number(a.kind === 'SELF') ||
          a.createdAt - b.createdAt ||
          a.id.localeCompare(b.id),
      );
      return { keep: keep as P, duplicates };
    });
}
