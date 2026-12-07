import { CreateTripForm } from '@/features/trips/ui/create-trip-form';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function NewTripRoute() {
  return <CreateTripForm />;
}
