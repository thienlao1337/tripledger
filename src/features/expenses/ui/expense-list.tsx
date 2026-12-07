import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { ExpenseCategory } from '@/core/db/enums';
import { formatMoney, isCurrencyCode } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, confirmAction, EmptyState, Icon, type IconName, SkeletonList, useDeferredReady } from '@/shared/ui';

import { useExpenseCommands } from '../hooks/use-expense-commands';
import { type ExpenseListItem, useExpenses } from '../hooks/use-expenses';

export const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  FOOD: 'Food & drink',
  GROCERIES: 'Groceries',
  TRANSPORT: 'Transport',
  LODGING: 'Lodging',
  ACTIVITIES: 'Activities',
  SHOPPING: 'Shopping',
  OTHER: 'Other',
};

type ExpenseListProps = { tripId: string; baseCurrency: string; header?: ReactElement };

export function ExpenseList({ tripId, baseCurrency, header }: ExpenseListProps) {
  const expenses = useExpenses(tripId);
  const ready = useDeferredReady();
  const { spacing } = useTheme();
  const insets = useSafeAreaInsets();
  if (expenses.status === 'error') throw expenses.error;

  const addExpense = () => router.push({ pathname: '/trips/[tripId]/expenses/new', params: { tripId } });

  return (
    <FlatList
      data={ready ? expenses.data : []}
      keyExtractor={(item) => item.id}
      contentContainerStyle={[
        styles.list,
        { padding: spacing.lg, gap: spacing.sm, paddingBottom: 112 + insets.bottom },
      ]}
      ListHeaderComponent={header}
      ListHeaderComponentStyle={{ marginBottom: spacing.md }}
      renderItem={({ item }) => <ExpenseRow item={item} tripId={tripId} baseCurrency={baseCurrency} />}
      ListEmptyComponent={
        !ready ? (
          <SkeletonList rows={5} />
        ) : (
          <EmptyState
            title="No expenses yet"
            message="Log what you spend as you go. It works offline and syncs when you are back online."
            actionLabel="Add expense"
            onAction={addExpense}
          />
        )
      }
    />
  );
}

const CATEGORY_ICON: Record<ExpenseCategory, IconName> = {
  FOOD: 'food',
  GROCERIES: 'groceries',
  TRANSPORT: 'transport',
  LODGING: 'lodging',
  ACTIVITIES: 'activities',
  SHOPPING: 'shopping',
  OTHER: 'other',
};

function ExpenseRow({ item, tripId, baseCurrency }: { item: ExpenseListItem; tripId: string; baseCurrency: string }) {
  const { colors, radius, spacing } = useTheme();
  const { deleteExpense } = useExpenseCommands();
  const amount = money(item.amountMinor, item.currency);
  const inBase = item.currency !== baseCurrency ? `≈ ${money(item.baseAmountMinor, baseCurrency)}` : null;
  const isSettlement = item.kind === 'SETTLEMENT';
  const date = formatDay(item.occurredOn);
  const subtitle = isSettlement ? `Repayment · ${date}` : `${item.payerName} paid · ${date}`;

  const open = () =>
    router.push({ pathname: '/trips/[tripId]/expenses/[expenseId]', params: { tripId, expenseId: item.id } });
  // A repayment has no form: it is either right or undone.
  const confirmUndoRepayment = async () => {
    const confirmed = await confirmAction({
      title: 'Undo this repayment?',
      message: `${item.description} (${amount}) will no longer count towards balances.`,
      confirmLabel: 'Undo repayment',
      destructive: true,
    });
    if (confirmed) deleteExpense(item.id);
  };

  return (
    <Pressable
      accessibilityRole="button"
      onPress={isSettlement ? () => void confirmUndoRepayment() : open}
      accessibilityLabel={`${item.description}, ${amount}${inBase ? `, ${inBase}` : ''}, ${isSettlement ? 'repayment' : CATEGORY_LABEL[item.category]}, ${subtitle}${item.syncState === 'PENDING' ? ', not synced yet' : ''}`}
      accessibilityHint={isSettlement ? 'Offers to undo the repayment' : 'Opens the expense to edit it'}
      style={({ pressed }) => [
        styles.row,
        {
          gap: spacing.md,
          padding: spacing.md,
          borderRadius: radius.lg,
          backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
        },
      ]}
    >
      <View style={[styles.icon, { backgroundColor: isSettlement ? colors.accentMuted : colors.surfaceMuted }]}>
        <Icon
          name={isSettlement ? 'settle' : CATEGORY_ICON[item.category]}
          size={18}
          color={isSettlement ? colors.accent : colors.textPrimary}
        />
        {item.syncState === 'PENDING' ? (
          <View
            accessibilityLabel="Not synced yet"
            style={[styles.pendingDot, { backgroundColor: colors.pending, borderColor: colors.surface }]}
          />
        ) : null}
      </View>
      <View style={[styles.grow, { gap: spacing.xxs }]}>
        <AppText variant="label" numberOfLines={1}>
          {item.description}
        </AppText>
        <AppText variant="caption" tone="secondary" numberOfLines={1}>
          {subtitle}
        </AppText>
      </View>
      <View style={styles.amount}>
        <AppText variant="money" tone={isSettlement ? 'accent' : 'primary'}>
          {amount}
        </AppText>
        {inBase ? (
          <AppText variant="caption" tone="secondary">
            {inBase}
            {item.fxRateSource === 'MANUAL' ? ' · manual rate' : ''}
          </AppText>
        ) : null}
      </View>
    </Pressable>
  );
}

/** "2026-12-07" → "7 Dec": trips are short, the year is noise in a list. */
function formatDay(isoDate: string): string {
  const [, month, day] = isoDate.split('-').map(Number);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return month && day ? `${day} ${names[month - 1] ?? ''}`.trim() : isoDate;
}

function money(amountMinor: number, currency: string): string {
  return isCurrencyCode(currency) ? formatMoney(amountMinor, currency) : `${amountMinor} ${currency}`;
}

const styles = StyleSheet.create({
  list: { flexGrow: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
  amount: { alignItems: 'flex-end' },
  icon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  pendingDot: { position: 'absolute', top: 0, right: 0, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
});
