import { useEffect, useEffectEvent } from 'react';
import { useStore } from 'zustand';

import { useAppServices } from '@/bootstrap/services-context';
import { useDbQuery } from '@/core/db/use-db-query';
import { normalizeName } from '@/features/trips/domain/trip-schema';

import { listPendingInvites, removePendingInvite, savePendingInvite } from '../data/pending-invites-repository';
import { deriveJoinStatus, type JoinStatus, parseJoinParams } from '../domain/join-link';

export type { JoinStatus };

/**
 * Deep-link join (`tripledger://join?tripId=…&name=…`).
 *
 * One write when the link opens: join the trip if it is on this device, otherwise park
 * the invite and ask for a sync. From then on the screen's state is *derived* from the
 * database and the sync status (see `deriveJoinStatus`), so whichever happens first (the
 * trip arriving via sync, the app restarting, the network returning) the UI just follows.
 */
export function useJoinTrip(raw: { tripId?: string | string[]; name?: string | string[] }) {
  const { changes, db, trips, engine, haptics, syncStatus, demoSettings, now } = useAppServices();
  const params = parseJoinParams(raw);
  const key = params.ok ? `${params.params.tripId}\n${normalizeName(params.params.name)}` : 'invalid';

  const view = useDbQuery(
    changes,
    () => {
      if (!params.ok) return null;
      const { tripId, name } = params.params;
      const trip = trips.getTrip(tripId);
      const isMember =
        trip !== null &&
        trips.listParticipants(tripId).some((p) => normalizeName(p.displayName) === normalizeName(name));
      const pending =
        listPendingInvites(db).find((i) => i.tripId === tripId && normalizeName(i.name) === normalizeName(name)) ??
        null;
      return { tripName: trip?.name ?? null, tripExists: trip !== null, isMember, pending };
    },
    ['trips', 'participants', 'app_meta'],
    key,
  );

  const networkConnected = useStore(syncStatus, (s) => s.networkConnected);
  const lastSyncedAt = useStore(syncStatus, (s) => s.lastSyncedAt);
  const simulateOffline = useStore(demoSettings, (s) => s.simulateOffline);

  const join = useEffectEvent(() => {
    if (!params.ok) return;
    const { tripId, name } = params.params;
    const result = trips.joinTrip(tripId, name);
    if (result.ok) {
      haptics.success();
    } else if (result.error.code === 'TRIP_NOT_FOUND') {
      savePendingInvite(db, { tripId, name, savedAt: now() });
      engine.requestSync().catch(() => undefined);
    } else {
      haptics.warning();
    }
  });
  // Runs once per distinct link; joinTrip is idempotent, so a re-run (Strict Mode) is harmless.
  useEffect(() => join(), [key]);

  const data = view.status === 'ready' ? view.data : null;
  const status: JoinStatus = deriveJoinStatus({
    params,
    tripExists: data?.tripExists ?? false,
    isMember: data?.isMember ?? false,
    pending: data?.pending ?? null,
    online: networkConnected && !simulateOffline,
    lastSyncedAt,
  });

  return {
    status,
    name: params.ok ? params.params.name : null,
    tripName: data?.tripName ?? null,
    retry: () => engine.requestSync().catch(() => undefined),
    cancel: () => {
      if (params.ok) removePendingInvite(db, params.params);
    },
  };
}
