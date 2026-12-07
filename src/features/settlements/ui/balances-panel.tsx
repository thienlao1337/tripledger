import { router } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { type CurrencyCode, formatMoney } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, Avatar, Button, Card, EmptyState, Section } from '@/shared/ui';

import type { NamedBalance, NamedTransfer } from '../domain/settlement-summary';
import { useTripSettlement } from '../hooks/use-trip-settlement';

type BalancesPanelProps = { tripId: string; baseCurrency: CurrencyCode };

/**
 * Who is up, who is down, and the fewest payments that settle everyone
 * (`simplifyDebts`: exact for up to 16 people with a balance).
 */
export function BalancesPanel({ tripId, baseCurrency }: BalancesPanelProps) {
  const settlement = useTripSettlement(tripId);
  const { spacing } = useTheme();
  if (settlement.status === 'error') throw settlement.error;
  const { balances, transfers, isSettled } = settlement.data;
  const nonZero = balances.filter((b) => b.netMinor !== 0 || b.isActive);
  const largest = Math.max(1, ...balances.map((b) => Math.abs(b.netMinor)));

  if (balances.every((b) => b.paidMinor === 0 && b.owedMinor === 0)) {
    return (
      <EmptyState title="Nothing to settle yet" message="Balances appear here as soon as the first expense is added." />
    );
  }

  return (
    <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl * 2 }}>
      <Section
        title={
          isSettled
            ? 'All settled'
            : `${transfers.length} ${transfers.length === 1 ? 'payment' : 'payments'} to settle up`
        }
      >
        {isSettled ? (
          <Card>
            <AppText variant="label" tone="positive">
              Everyone is square.
            </AppText>
            <AppText variant="caption" tone="secondary">
              New expenses will show up here as who owes whom.
            </AppText>
          </Card>
        ) : (
          transfers.map((transfer) => (
            <TransferRow
              key={`${transfer.fromParticipantId}>${transfer.toParticipantId}`}
              transfer={transfer}
              tripId={tripId}
              currency={baseCurrency}
            />
          ))
        )}
      </Section>

      <Section title={`Balances in ${baseCurrency}`}>
        <Card style={{ gap: spacing.lg }}>
          {nonZero.map((balance) => (
            <BalanceRow key={balance.participantId} balance={balance} largest={largest} currency={baseCurrency} />
          ))}
        </Card>
      </Section>
    </ScrollView>
  );
}

function TransferRow({
  transfer,
  tripId,
  currency,
}: {
  transfer: NamedTransfer;
  tripId: string;
  currency: CurrencyCode;
}) {
  const { colors, spacing } = useTheme();
  const amount = formatMoney(transfer.amountMinor, currency);
  return (
    <Card style={{ padding: spacing.md }}>
      <View style={[styles.row, { gap: spacing.md }]}>
        <View style={styles.pair}>
          <Avatar name={transfer.fromName} seed={transfer.fromParticipantId} size={36} />
          <View style={styles.overlap}>
            <Avatar name={transfer.toName} seed={transfer.toParticipantId} size={36} ringColor={colors.surface} />
          </View>
        </View>
        <View style={[styles.grow, { gap: spacing.xxs }]}>
          <AppText variant="caption" tone="secondary" numberOfLines={1}>
            {transfer.fromName} pays {transfer.toName}
          </AppText>
          <AppText variant="money">{amount}</AppText>
        </View>
        <Button
          title="Record"
          size="small"
          accessibilityLabel={`Record that ${transfer.fromName} paid ${transfer.toName} ${amount}`}
          onPress={() =>
            router.push({
              pathname: '/trips/[tripId]/settle',
              params: {
                tripId,
                from: transfer.fromParticipantId,
                to: transfer.toParticipantId,
                amount: String(transfer.amountMinor),
              },
            })
          }
        />
      </View>
    </Card>
  );
}

function BalanceRow({
  balance,
  largest,
  currency,
}: {
  balance: NamedBalance;
  largest: number;
  currency: CurrencyCode;
}) {
  const { colors, radius, spacing } = useTheme();
  const net = balance.netMinor;
  const tone = net > 0 ? 'positive' : net < 0 ? 'negative' : 'secondary';
  const label = net > 0 ? 'gets back' : net < 0 ? 'owes' : 'settled';
  const width = `${Math.round((Math.abs(net) / largest) * 100)}%` as const;
  return (
    <View
      accessible
      accessibilityLabel={`${balance.displayName} ${label} ${formatMoney(Math.abs(net), currency)}`}
      style={[styles.row, { gap: spacing.md }]}
    >
      <Avatar name={balance.displayName} seed={balance.participantId} size={36} />
      <View style={[styles.grow, { gap: spacing.xs }]}>
        <View style={[styles.row, styles.between]}>
          <AppText variant="label" tone={balance.isActive ? 'primary' : 'secondary'}>
            {balance.displayName}
          </AppText>
          <AppText variant="money" tone={tone}>
            {net === 0 ? formatMoney(0, currency) : `${net > 0 ? '+' : '−'}${formatMoney(Math.abs(net), currency)}`}
          </AppText>
        </View>
        <View style={[styles.track, { backgroundColor: colors.surfaceMuted, borderRadius: radius.pill }]}>
          <View
            style={{
              width,
              height: '100%',
              borderRadius: radius.pill,
              backgroundColor: net >= 0 ? colors.positive : colors.negative,
            }}
          />
        </View>
        <AppText variant="caption" tone="secondary">
          paid {formatMoney(balance.paidMinor, currency)} · share {formatMoney(balance.owedMinor, currency)}
        </AppText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  between: { justifyContent: 'space-between' },
  grow: { flex: 1 },
  track: { height: 6, overflow: 'hidden' },
  pair: { flexDirection: 'row' },
  overlap: { marginLeft: -12 },
});
