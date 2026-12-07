import { TripListScreen } from '@/features/trips/ui/trip-list-screen';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function TripsRoute() {
  return <TripListScreen />;
}
