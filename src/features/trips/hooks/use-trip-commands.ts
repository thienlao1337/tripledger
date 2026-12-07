import { useAppServices } from '@/bootstrap/services-context';
import type { Result } from '@/shared/lib/result';

import type { TripError } from '../data/trips-repository';
import type { CreateTripInput } from '../domain/trip-schema';

export type { TripError };

/**
 * Trip mutations for the UI. Each call writes locally (instant), queues the change for
 * sync and gives haptic feedback; the screen re-renders from the database, never from
 * the return value, so there is no optimistic state to roll back.
 */
export function useTripCommands() {
  const { trips, expenses, haptics } = useAppServices();
  const withFeedback = <T>(result: Result<T, TripError>): Result<T, TripError> => {
    if (result.ok) haptics.selection();
    else haptics.warning();
    return result;
  };
  return {
    createTrip: (input: CreateTripInput) => withFeedback(trips.createTrip(input)),
    renameTrip: (tripId: string, name: string) => withFeedback(trips.renameTrip(tripId, name)),
    deleteTrip: (tripId: string) => withFeedback(trips.deleteTrip(tripId)),
    addParticipant: (tripId: string, name: string) => withFeedback(trips.addParticipant(tripId, name)),
    renameParticipant: (participantId: string, name: string) =>
      withFeedback(trips.renameParticipant(participantId, name)),
    removeParticipant: (participantId: string) => withFeedback(trips.removeParticipant(participantId)),
    joinTrip: (tripId: string, name: string) => withFeedback(trips.joinTrip(tripId, name)),
    /** Same person added twice: their expenses and balances combine into `keepId`. */
    mergeParticipants: (keepId: string, mergeId: string) => {
      const result = expenses.mergeParticipants(keepId, mergeId);
      if (result.ok) haptics.success();
      else haptics.warning();
      return result;
    },
  };
}
