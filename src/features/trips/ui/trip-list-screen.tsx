import { router } from 'expo-router';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { createExampleTrip } from '@/bootstrap/example-trip';
import { useAppServices } from '@/bootstrap/services-context';

import { formatMoney, isCurrencyCode } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, Button, EmptyState, Icon, notify, SkeletonList, SkyView, useDeferredReady } from '@/shared/ui';

import { type TripSummary, useTrips } from '../hooks/use-trips';

export function TripListScreen() {
  const trips = useTrips();
  const ready = useDeferredReady();
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  // Read failures go to the route's error boundary ("Try again"), not a silent empty list.
  if (trips.status === 'error') throw trips.error;

  const openNewTrip = () => router.push('/trips/new');
  const services = useAppServices();
  const openExampleTrip = () => {
    const result = createExampleTrip(services);
    if (!result.ok) {
      notify('Could not create the example', 'Try again, or create a trip of your own.');
      return;
    }
    services.haptics.success();
    router.push({ pathname: '/trips/[tripId]', params: { tripId: result.value.tripId } });
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      {!ready ? (
        <View style={{ padding: spacing.lg }}>
          <SkeletonList rows={3} />
        </View>
      ) : (
        <FlatList
          data={trips.data}
          keyExtractor={(trip) => trip.id}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={[
            styles.list,
            { padding: spacing.lg, gap: spacing.lg, paddingBottom: 96 + insets.bottom },
          ]}
          renderItem={({ item }) => <TripCard trip={item} />}
          ListEmptyComponent={
            <EmptyState
              title="No trips yet"
              message="Create a trip, add your travel companions and start logging shared expenses, even offline."
              actionLabel="Create your first trip"
              onAction={openNewTrip}
              secondaryLabel="Try an example trip"
              onSecondary={openExampleTrip}
            />
          }
        />
      )}
      {trips.data.length > 0 ? (
        <View style={[styles.fab, { bottom: Math.max(insets.bottom, spacing.lg), right: spacing.lg }]}>
          <Button title="New trip" icon="plus" onPress={openNewTrip} />
        </View>
      ) : null}
    </View>
  );
}

function TripCard({ trip }: { trip: TripSummary }) {
  const { colors, radius, spacing } = useTheme();
  const total = isCurrencyCode(trip.baseCurrency)
    ? formatMoney(trip.totalSpentMinor, trip.baseCurrency)
    : `${trip.totalSpentMinor} ${trip.baseCurrency}`;
  const people = `${trip.participantCount} ${trip.participantCount === 1 ? 'person' : 'people'}`;
  const expenses = `${trip.expenseCount} ${trip.expenseCount === 1 ? 'expense' : 'expenses'}`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${trip.name}, ${people}, ${expenses}, ${total} spent${trip.syncState === 'PENDING' ? ', not synced yet' : ''}`}
      onPress={() => router.push({ pathname: '/trips/[tripId]', params: { tripId: trip.id } })}
      style={({ pressed }) => [
        styles.card,
        { borderRadius: radius.xl, backgroundColor: colors.surface, opacity: pressed ? 0.88 : 1 },
      ]}
    >
      <SkyView seed={trip.id} style={[styles.cover, { padding: spacing.lg }]}>
        {trip.syncState === 'PENDING' ? (
          <View accessibilityLabel="Not synced yet" style={[styles.pendingDot, { backgroundColor: colors.pending }]} />
        ) : null}
        <AppText variant="title" tone="onControl" numberOfLines={2}>
          {trip.name}
        </AppText>
      </SkyView>
      <View style={[styles.row, { padding: spacing.lg, gap: spacing.md }]}>
        <View style={[styles.grow, { gap: spacing.xxs }]}>
          <AppText variant="money">{total}</AppText>
          <AppText variant="caption" tone="secondary">
            {people} · {expenses}
          </AppText>
        </View>
        <Icon name="chevron" size={16} color={colors.textSecondary} />
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  list: { flexGrow: 1 },
  card: { overflow: 'hidden' },
  cover: { height: 128, justifyContent: 'flex-end' },
  pendingDot: { position: 'absolute', top: 18, right: 18, width: 10, height: 10, borderRadius: 5 },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
  fab: { position: 'absolute' },
});
