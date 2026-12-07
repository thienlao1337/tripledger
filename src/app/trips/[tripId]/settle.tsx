import { router, useLocalSearchParams } from 'expo-router';

import { SettleUpForm } from '@/features/settlements/ui/settle-up-form';
import { useTrip } from '@/features/trips/hooks/use-trips';
import { isCurrencyCode } from '@/shared/lib/money';
import { EmptyState } from '@/shared/ui';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function SettleRoute() {
  const { tripId, from, to, amount } = useLocalSearchParams<{
    tripId: string;
    from?: string;
    to?: string;
    amount?: string;
  }>();
  const trip = useTrip(tripId);
  if (trip.status === 'error') throw trip.error;
  if (!trip.data || !isCurrencyCode(trip.data.baseCurrency)) {
    return (
      <EmptyState
        title="Trip not found"
        message="It may have been deleted."
        actionLabel="Go back"
        onAction={router.back}
      />
    );
  }
  const amountMinor = amount && /^\d{1,13}$/.test(amount) ? Number(amount) : undefined;
  return <SettleUpForm tripId={tripId} baseCurrency={trip.data.baseCurrency} suggestion={{ from, to, amountMinor }} />;
}
