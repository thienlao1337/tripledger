import { getMeta, META_KEYS, setMeta } from '@/core/db/app-meta';
import type { DbExecutor } from '@/core/db/types';
import { normalizeName } from '@/features/trips/domain/trip-schema';
import type { TripsRepository } from '@/features/trips/data/trips-repository';

import { type PendingInvite, PendingInvitesSchema } from '../domain/join-link';

/**
 * Invites for trips this device does not know yet (the link arrived before the trip did,
 * typically offline). Stored in `app_meta` as validated JSON and retried after every sync.
 * Device-local on purpose: an invite is "I want to join", not shared trip data.
 */
export function listPendingInvites(db: DbExecutor): PendingInvite[] {
  const raw = getMeta(db, META_KEYS.pendingInvites);
  if (raw === null) return [];
  try {
    const parsed = PendingInvitesSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function sameInvite(a: { tripId: string; name: string }, b: { tripId: string; name: string }) {
  return a.tripId === b.tripId && normalizeName(a.name) === normalizeName(b.name);
}

export function savePendingInvite(db: DbExecutor, invite: PendingInvite): void {
  const others = listPendingInvites(db).filter((existing) => !sameInvite(existing, invite));
  setMeta(db, META_KEYS.pendingInvites, JSON.stringify([...others, invite]));
}

export function removePendingInvite(db: DbExecutor, invite: { tripId: string; name: string }): void {
  const remaining = listPendingInvites(db).filter((existing) => !sameInvite(existing, invite));
  setMeta(db, META_KEYS.pendingInvites, JSON.stringify(remaining));
}

/** Completes every invite whose trip has arrived. Returns the trips joined. */
export function resolvePendingInvites(db: DbExecutor, trips: TripsRepository): string[] {
  const joined: string[] = [];
  for (const invite of listPendingInvites(db)) {
    const result = trips.joinTrip(invite.tripId, invite.name);
    if (result.ok) {
      removePendingInvite(db, invite);
      joined.push(invite.tripId);
    } else if (result.error.code !== 'TRIP_NOT_FOUND') {
      removePendingInvite(db, invite); // unrecoverable (e.g. invalid name): do not retry forever
    }
  }
  return joined;
}
