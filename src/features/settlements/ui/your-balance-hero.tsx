import { StyleSheet, View } from 'react-native';

import { type CurrencyCode, formatMoney } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, Button } from '@/shared/ui';

import { useTripSettlement } from '../hooks/use-trip-settlement';

type YourBalanceHeroProps = {
  tripId: string;
  baseCurrency: CurrencyCode;
  selfParticipantId: string | null;
  onSettleUp: () => void;
};

/** The one number a traveller wants first, set large on the trip's sky: where do *I* stand? */
export function YourBalanceHero({ tripId, baseCurrency, selfParticipantId, onSettleUp }: YourBalanceHeroProps) {
  const settlement = useTripSettlement(tripId);
  const { spacing } = useTheme();
  if (settlement.status === 'error') throw settlement.error;
  const { balances, transfers } = settlement.data;
  const mine = balances.find((b) => b.participantId === selfParticipantId);
  const net = mine?.netMinor ?? 0;
  const lead = net > 0 ? 'You are owed' : net < 0 ? 'You owe' : 'Your balance';
  const detail = !mine
    ? 'You are not part of this trip on this device'
    : transfers.length === 0
      ? 'Everyone is square'
      : `${transfers.length} ${transfers.length === 1 ? 'payment settles' : 'payments settle'} the whole trip`;

  return (
    <View style={{ gap: spacing.xs }}>
      <AppText variant="label" tone="onControl">
        {lead}
      </AppText>
      <AppText variant="display" tone="onControl" style={styles.amount}>
        {net === 0 ? formatMoney(0, baseCurrency) : formatMoney(Math.abs(net), baseCurrency)}
      </AppText>
      <View style={[styles.row, { gap: spacing.md, marginTop: spacing.sm }]}>
        <AppText variant="caption" tone="onControl" style={styles.grow}>
          {detail}
        </AppText>
        {transfers.length > 0 ? <Button title="Settle up" size="small" onPress={onSettleUp} /> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  amount: { textShadowColor: 'rgba(20, 20, 40, 0.18)', textShadowRadius: 12 },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
});
