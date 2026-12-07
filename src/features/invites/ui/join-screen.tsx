import { Redirect, router } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';
import { AppText, Button } from '@/shared/ui';

import { useJoinTrip } from '../hooks/use-join-trip';

type JoinScreenProps = { params: { tripId?: string | string[]; name?: string | string[] } };

/** Landing screen of an invite deep link. Every state says what happens next. */
export function JoinScreen({ params }: JoinScreenProps) {
  const join = useJoinTrip(params);
  const { colors, spacing } = useTheme();
  const { status } = join;

  if (status.kind === 'JOINED') {
    return <Redirect href={{ pathname: '/trips/[tripId]', params: { tripId: status.tripId } }} />;
  }

  const goHome = () => router.replace('/');
  const cancel = () => {
    join.cancel();
    goHome();
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background, padding: spacing.xl, gap: spacing.md }]}>
      {status.kind === 'INVALID' ? (
        <>
          <AppText variant="heading">Invite link not valid</AppText>
          <AppText tone="secondary">{status.message}</AppText>
          <Button title="Go to my trips" onPress={goHome} />
        </>
      ) : status.kind === 'NOT_FOUND' ? (
        <>
          <AppText variant="heading">Trip not found</AppText>
          <AppText tone="secondary">
            The trip has not reached the server yet, or it was deleted. Ask the organiser to open TripLedger while
            online, then try again.
          </AppText>
          <Button title="Try again" onPress={() => void join.retry()} />
          <Button title="Cancel invite" variant="ghost" onPress={cancel} />
        </>
      ) : (
        <>
          <ActivityIndicator color={colors.accent} />
          <AppText variant="heading" align="center">
            {join.name ? `Joining as ${join.name}` : 'Joining…'}
          </AppText>
          <AppText tone="secondary" align="center" accessibilityLiveRegion="polite">
            {status.kind === 'WAITING_FOR_NETWORK'
              ? "You're offline. We'll add you to the trip as soon as you're back online. You can leave this screen."
              : 'Fetching the trip…'}
          </AppText>
          {status.kind === 'WAITING_FOR_NETWORK' ? (
            <>
              <Button title="Go to my trips" variant="secondary" onPress={goHome} />
              <Button title="Cancel invite" variant="ghost" onPress={cancel} />
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center' },
});
