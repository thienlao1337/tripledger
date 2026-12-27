import { z } from 'zod';

import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import type { DbExecutor } from '@/core/db/types';

const OwnParticipantsSchema = z.record(z.string(), z.string());

/** Trip id → the participant this phone's owner is. Device-local: it must never be replicated. */
function readAll(db: DbExecutor): Record<string, string> {
  const raw = getMeta(db, META_KEYS.ownParticipants);
  if (raw === null) return {};
  try {
    const parsed = OwnParticipantsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function getRememberedParticipant(db: DbExecutor, tripId: string): string | null {
  return readAll(db)[tripId] ?? null;
}

export function rememberOwnParticipant(db: DbExecutor, tripId: string, participantId: string): void {
  setMeta(db, META_KEYS.ownParticipants, JSON.stringify({ ...readAll(db), [tripId]: participantId }));
}
