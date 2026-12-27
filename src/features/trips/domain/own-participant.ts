import type { ParticipantKind } from '@/core/db/enums';

import { normalizeName } from './trip-schema';

type Person = {
  readonly id: string;
  readonly displayName: string;
  readonly kind: ParticipantKind;
  readonly deletedAt: number | null;
};

/**
 * Which participant is the person holding this phone. `kind = 'SELF'` cannot answer that: it
 * is replicated and marks whoever created the trip, on every device.
 *
 * `rememberedId` is what this device noted when it created or joined the trip. If those two
 * people were merged since (here or on another phone), the one that was kept has the same name.
 * Without a note (a trip from before there was one) only the creator can have it.
 */
export function findOwnParticipant<P extends Person>(people: readonly P[], rememberedId: string | null): P | null {
  const active = people.filter((p) => p.deletedAt === null);
  if (rememberedId === null) return active.find((p) => p.kind === 'SELF') ?? null;
  const remembered = people.find((p) => p.id === rememberedId);
  if (!remembered || remembered.deletedAt === null) return remembered ?? null;
  return active.find((p) => normalizeName(p.displayName) === normalizeName(remembered.displayName)) ?? null;
}
