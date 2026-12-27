import { router, Stack, useLocalSearchParams } from 'expo-router';
import { HeaderHeightContext } from 'expo-router/react-navigation';
import { use, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { ExpenseList } from '@/features/expenses/ui/expense-list';
import { InviteButton } from '@/features/invites/ui/invite-button';
import { BalancesPanel } from '@/features/settlements/ui/balances-panel';
import { YourBalanceHero } from '@/features/settlements/ui/your-balance-hero';
import { SyncBadgeButton } from '@/features/sync-inspector/ui/sync-badge-button';
import { useParticipants, useTrip } from '@/features/trips/hooks/use-trips';
import { PeoplePanel } from '@/features/trips/ui/people-panel';
import { isCurrencyCode } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, ComposerBar, EmptyState, SegmentedControl, SkyView } from '@/shared/ui';

export { RouteError as ErrorBoundary } from '@/shared/ui';

type Tab = 'expenses' | 'balances' | 'people';
const TABS: readonly { value: Tab; label: string }[] = [
  { value: 'expenses', label: 'Expenses' },
  { value: 'balances', label: 'Balances' },
  { value: 'people', label: 'People' },
];

const PANEL_OVERLAP = 28;

/**
 * Trip dashboard: the trip's sky with your balance, a graphite panel with the trip's
 * sections, and the "add an expense" bar. Composes the expenses, settlements, trips and
 * invites features.
 */
export default function TripRoute() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  const trip = useTrip(tripId);
  const participants = useParticipants(tripId);
  const [tab, setTab] = useState<Tab>('expenses');
  const { colors, radius, spacing } = useTheme();
  const headerHeight = use(HeaderHeightContext) ?? 0;
  if (trip.status === 'error') throw trip.error;
  if (participants.status === 'error') throw participants.error;

  const row = trip.data;
  if (!row || !isCurrencyCode(row.baseCurrency)) {
    return (
      <EmptyState
        title="This trip is gone"
        message="It was deleted, possibly on another device."
        actionLabel="Back to trips"
        onAction={() => router.replace('/')}
      />
    );
  }
  const baseCurrency = row.baseCurrency;
  const self = participants.data.find((p) => p.isSelf) ?? null;
  const addExpense = () => router.push({ pathname: '/trips/[tripId]/expenses/new', params: { tripId } });

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <Stack.Screen
        options={{
          title: '',
          // The trip name is the page heading below; an empty title would still render an empty <h1> on web.
          headerTitle: () => null,
          headerTransparent: true,
          headerStyle: { backgroundColor: 'transparent' },
          headerTintColor: '#FFFFFF',
          headerRight: () => <SyncBadgeButton variant="glass" />,
        }}
      />
      <SkyView
        seed={tripId}
        style={{
          paddingTop: headerHeight + spacing.sm,
          paddingHorizontal: spacing.xl,
          paddingBottom: PANEL_OVERLAP + spacing.xl,
          gap: spacing.lg,
        }}
      >
        <AppText variant="title" tone="onControl" accessibilityRole="header" numberOfLines={2}>
          {row.name}
        </AppText>
        <YourBalanceHero
          tripId={tripId}
          baseCurrency={baseCurrency}
          selfParticipantId={self?.id ?? null}
          onSettleUp={() => setTab('balances')}
        />
      </SkyView>

      <View
        style={[
          styles.panel,
          {
            backgroundColor: colors.background,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            marginTop: -PANEL_OVERLAP,
          },
        ]}
      >
        <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.lg }}>
          <SegmentedControl accessibilityLabel="Trip sections" segments={TABS} value={tab} onChange={setTab} />
        </View>

        {tab === 'expenses' ? (
          <ExpenseList tripId={tripId} baseCurrency={baseCurrency} />
        ) : tab === 'balances' ? (
          <BalancesPanel tripId={tripId} baseCurrency={baseCurrency} />
        ) : (
          <PeoplePanel
            tripId={tripId}
            onTripDeleted={() => router.replace('/')}
            renderAction={(person) =>
              person.isSelf || person.kind === 'SELF' ? null : (
                <InviteButton tripId={tripId} tripName={row.name} name={person.displayName} />
              )
            }
          />
        )}
      </View>

      {tab === 'expenses' ? (
        <View style={styles.composer}>
          <ComposerBar placeholder="Add an expense…" accessibilityLabel="Add expense" onPress={addExpense} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  panel: { flex: 1, overflow: 'hidden' },
  composer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
});
