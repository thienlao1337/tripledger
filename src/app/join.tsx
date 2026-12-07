import { useLocalSearchParams } from 'expo-router';

import { JoinScreen } from '@/features/invites/ui/join-screen';

export { RouteError as ErrorBoundary } from '@/shared/ui';

/** `tripledger://join?tripId=<uuid>&name=<display name>`: params are validated by the invites feature. */
export default function JoinRoute() {
  const params = useLocalSearchParams<{ tripId?: string; name?: string }>();
  return <JoinScreen params={params} />;
}
