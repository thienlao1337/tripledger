import { router } from 'expo-router';
import { type ReactNode, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { EXPENSE_CATEGORIES, type SplitMode } from '@/core/db/enums';
import { CURRENCY_CODES, type CurrencyCode, formatMoney } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import {
  AppText,
  Button,
  Card,
  Chip,
  ChipGroup,
  confirmAction,
  EmptyState,
  FormScreen,
  Section,
  SegmentedControl,
  TextField,
} from '@/shared/ui';

import { useExpenseForm } from '../hooks/use-expense-form';
import { CATEGORY_LABEL } from './expense-list';

const SPLIT_SEGMENTS: readonly { value: SplitMode; label: string }[] = [
  { value: 'EQUAL', label: 'Equally' },
  { value: 'EXACT', label: 'Exact amounts' },
  { value: 'PERCENTAGE', label: 'Percentages' },
];

type ExpenseFormScreenProps = { tripId: string; expenseId?: string };

export function ExpenseFormScreen({ tripId, expenseId }: ExpenseFormScreenProps) {
  const form = useExpenseForm({ tripId, expenseId });
  const { spacing } = useTheme();
  const [showManualRate, setShowManualRate] = useState(false);

  if (form.status !== 'READY' || !form.draft || !form.baseCurrency) {
    return (
      <EmptyState
        title={form.status === 'TRIP_NOT_FOUND' ? 'Trip not found' : 'Expense not found'}
        message="It may have been deleted on another device."
        actionLabel="Go back"
        onAction={() => router.back()}
      />
    );
  }

  const { draft, errors, evaluation, baseCurrency } = form;
  const prepared = evaluation?.ok ? evaluation.prepared : null;
  const foreign = draft.currency !== baseCurrency;
  const manualRateVisible =
    foreign && (showManualRate || draft.manualRateText !== '' || errors.manualRate !== undefined);
  const shareOf = (participantId: string) => prepared?.splits.find((s) => s.participantId === participantId);

  const save = () => {
    if (form.submit()) router.back();
  };
  const confirmDelete = async () => {
    const confirmed = await confirmAction({
      title: 'Delete this expense?',
      message: 'Balances are recalculated on every device after sync.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (confirmed && form.remove()) router.back();
  };

  const footer = (
    <View style={{ gap: spacing.sm }}>
      {prepared && foreign ? (
        <AppText variant="caption" tone="secondary" align="center">
          Counts as {formatMoney(prepared.baseAmountMinor, baseCurrency)} in the trip balances
        </AppText>
      ) : null}
      {form.submitError ? (
        <AppText variant="caption" tone="negative" align="center" accessibilityLiveRegion="polite">
          {form.submitError}
        </AppText>
      ) : null}
      <Button title={form.isEditing ? 'Save changes' : 'Add expense'} onPress={save} fullWidth />
    </View>
  );

  return (
    <FormScreen footer={footer}>
      <View style={{ gap: spacing.md }}>
        <TextField
          label={`Amount (${draft.currency})`}
          placeholder="0.00"
          value={draft.amountText}
          onChangeText={(amountText) => form.update({ amountText })}
          keyboardType="decimal-pad"
          error={errors.amount}
          autoFocus={!form.isEditing}
          style={styles.amountInput}
        />
        <ChipGroup label="Currency" scrollable>
          {orderedCurrencies(baseCurrency, draft.currency).map((code) => (
            <Chip
              key={code}
              label={code}
              selected={code === draft.currency}
              onPress={() => form.update({ currency: code })}
            />
          ))}
        </ChipGroup>
        {foreign ? (
          <RateCard
            rateLine={
              prepared
                ? `1 ${draft.currency} = ${prepared.fxRate} ${baseCurrency}`
                : evaluation && !evaluation.ok && evaluation.needsManualRate
                  ? `No ${draft.currency}→${baseCurrency} rate on this device yet`
                  : null
            }
            detail={
              prepared
                ? prepared.fxRateSource === 'MANUAL'
                  ? 'Your rate'
                  : prepared.fxRateIsStale
                    ? 'Cached rate, older than a day: it will be refreshed when you are online'
                    : form.isEditing && draft.manualRateText === ''
                      ? 'Rate frozen when this expense was saved'
                      : 'Cached rate'
                : null
            }
            stale={prepared?.fxRateIsStale ?? false}
          >
            {manualRateVisible ? (
              <TextField
                label={`Your rate: ${baseCurrency} per 1 ${draft.currency}`}
                placeholder="e.g. 0.92"
                value={draft.manualRateText}
                onChangeText={(manualRateText) => form.update({ manualRateText })}
                keyboardType="decimal-pad"
                error={errors.manualRate}
              />
            ) : (
              <Button title="Use my own rate" variant="ghost" size="small" onPress={() => setShowManualRate(true)} />
            )}
          </RateCard>
        ) : null}
      </View>

      <TextField
        label="What was it?"
        placeholder="Dinner at the harbour"
        value={draft.description}
        onChangeText={(description) => form.update({ description })}
        error={errors.description}
        maxLength={120}
        returnKeyType="done"
      />

      <ChipGroup label="Category">
        {EXPENSE_CATEGORIES.map((category) => (
          <Chip
            key={category}
            label={CATEGORY_LABEL[category]}
            selected={category === draft.category}
            onPress={() => form.update({ category })}
          />
        ))}
      </ChipGroup>

      <ChipGroup label="Paid by" error={errors.payer}>
        {form.participants.map((p) => (
          <Chip
            key={p.id}
            label={p.displayName}
            selected={p.id === draft.payerId}
            onPress={() => form.update({ payerId: p.id })}
          />
        ))}
      </ChipGroup>

      <TextField
        label="Date"
        placeholder="YYYY-MM-DD"
        value={draft.occurredOn}
        onChangeText={(occurredOn) => form.update({ occurredOn })}
        error={errors.occurredOn}
        keyboardType="numbers-and-punctuation"
        maxLength={10}
      />

      <Section title="Split">
        <SegmentedControl
          accessibilityLabel="How to split"
          segments={SPLIT_SEGMENTS}
          value={draft.splitMode}
          onChange={(splitMode) => form.update({ splitMode })}
        />
        {form.participants.map((p) => {
          const share = shareOf(p.id);
          const shareText = share ? formatMoney(share.owedMinor, draft.currency) : '–';
          if (draft.splitMode === 'EQUAL') {
            const included = draft.includedIds.includes(p.id);
            return (
              <View key={p.id} style={[styles.shareRow, { gap: spacing.md }]}>
                <Chip
                  label={p.displayName}
                  role="checkbox"
                  selected={included}
                  onPress={() => form.toggleIncluded(p.id)}
                />
                <AppText variant="money" tone={included ? 'primary' : 'secondary'}>
                  {included ? shareText : 'not included'}
                </AppText>
              </View>
            );
          }
          const isPercent = draft.splitMode === 'PERCENTAGE';
          return (
            <TextField
              key={p.id}
              label={p.displayName}
              accessibilityLabel={`${p.displayName}'s share`}
              placeholder="0"
              value={(isPercent ? draft.percentTexts : draft.exactTexts)[p.id] ?? ''}
              onChangeText={(text) => form.setShareText(p.id, text)}
              keyboardType="decimal-pad"
              trailing={isPercent ? `%  ${shareText}` : draft.currency}
            />
          );
        })}
        {errors.split ? (
          <AppText variant="label" tone="warning" accessibilityLiveRegion="polite">
            {errors.split}
          </AppText>
        ) : null}
      </Section>

      <TextField
        label="Notes (optional)"
        value={draft.notes}
        onChangeText={(notes) => form.update({ notes })}
        error={errors.notes}
        multiline
        maxLength={500}
      />

      {form.isEditing ? (
        <Button title="Delete expense" variant="destructive" onPress={() => void confirmDelete()} />
      ) : null}
    </FormScreen>
  );
}

function RateCard({
  rateLine,
  detail,
  stale,
  children,
}: {
  rateLine: string | null;
  detail: string | null;
  stale: boolean;
  children: ReactNode;
}) {
  const { spacing } = useTheme();
  return (
    <Card style={{ gap: spacing.sm }}>
      {rateLine ? <AppText variant="label">{rateLine}</AppText> : null}
      {detail ? (
        <AppText variant="caption" tone={stale ? 'warning' : 'secondary'}>
          {detail}
        </AppText>
      ) : null}
      {children}
    </Card>
  );
}

/** Trip currency first, then the selected one, then the rest. */
function orderedCurrencies(base: CurrencyCode, selected: CurrencyCode): CurrencyCode[] {
  return [
    base,
    ...(selected !== base ? [selected] : []),
    ...CURRENCY_CODES.filter((c) => c !== base && c !== selected),
  ];
}

const styles = StyleSheet.create({
  amountInput: { fontSize: 28, fontWeight: '600' },
  shareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
});
