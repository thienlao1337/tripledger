import { useAppServices } from '@/bootstrap/services-context';
import { useDbQuery } from '@/core/db/use-db-query';

import type { TripsRepository } from '../data/trips-repository';

export type { TripSummary } from '../data/trips-repository';

/** A trip member as the UI sees it. */
export type Participant = ReturnType<TripsRepository['listParticipants']>[number];

/** All active trips with counts and totals; refreshes on any relevant local or synced write. */
export function useTrips() {
  const { changes, trips } = useAppServices();
  return useDbQuery(changes, () => trips.listTrips(), ['trips', 'participants', 'expenses'], 'all');
}

export function useTrip(tripId: string) {
  const { changes, trips } = useAppServices();
  return useDbQuery(changes, () => trips.getTrip(tripId), ['trips'], tripId);
}

export function useParticipants(tripId: string) {
  const { changes, trips } = useAppServices();
  return useDbQuery(changes, () => trips.listParticipants(tripId), ['participants', 'app_meta'], tripId);
}
