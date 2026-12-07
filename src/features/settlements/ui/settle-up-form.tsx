import { router } from 'expo-router';
import { useState } from 'react';

import { useExpenseCommands } from '@/features/expenses/hooks/use-expense-commands';
import { useParticipants } from '@/features/trips/hooks/use-trips';
import { describeMoneyInputError } from '@/features/expenses/domain/expense-draft';
import { type CurrencyCode, formatMinorForInput, formatMoney, parseMoneyInput } from '@/shared/lib/money';
import { AppText, Button, Chip, ChipGroup, FormScreen, TextField } from '@/shared/ui';

type SettleUpFormProps = {
  tripId: string;
  baseCurrency: CurrencyCode;
  /** Pre-filled from a suggested transfer; all editable (e.g. a partial repayment). */
  suggestion: { from?: string | undefined; to?: string | undefined; amountMinor?: number | undefined };
};

/** Records "A paid B" as a SETTLEMENT ledger entry, in the trip currency. */
export function SettleUpForm({ tripId, baseCurrency, suggestion }: SettleUpFormProps) {
  const participants = useParticipants(tripId);
  const { recordSettlement } = useExpenseCommands();
  const people = participants.status === 'ready' ? participants.data : [];
  const known = (id: string | undefined) => (id && people.some((p) => p.id === id) ? id : null);

  const [from, setFrom] = useState<string | null>(() => known(suggestion.from));
  const [to, setTo] = useState<string | null>(() => known(suggestion.to));
  const [amountText, setAmountText] = useState(() =>
    suggestion.amountMinor ? formatMinorForInput(suggestion.amountMinor, baseCurrency) : '',
  );
  const [error, setError] = useState<string | null>(null);

  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.displayName ?? '…';
  const amount = parseMoneyInput(amountText, baseCurrency);

  const save = () => {
    if (!from || !to) return setError('Choose who paid and who received the money');
    if (from === to) return setError('Choose two different people');
    if (!amount.ok) return setError(describeMoneyInputError(amount.error));
    const result = recordSettlement(tripId, {
      fromParticipantId: from,
      toParticipantId: to,
      amountMinor: amount.value,
      description: `${nameOf(from)} paid ${nameOf(to)}`,
    });
    if (result.ok) router.back();
    else setError('Could not record the payment. One of them may have been removed from the trip.');
  };

  return (
    <FormScreen
      footer={
        <Button
          title={amount.ok && from && to ? `Record ${formatMoney(amount.value, baseCurrency)}` : 'Record payment'}
          onPress={save}
          fullWidth
        />
      }
    >
      <ChipGroup label="Who paid">
        {people.map((p) => (
          <Chip
            key={p.id}
            label={p.displayName}
            selected={p.id === from}
            onPress={() => (setFrom(p.id), setError(null))}
          />
        ))}
      </ChipGroup>
      <ChipGroup label="Who received it">
        {people.map((p) => (
          <Chip key={p.id} label={p.displayName} selected={p.id === to} onPress={() => (setTo(p.id), setError(null))} />
        ))}
      </ChipGroup>
      <TextField
        label={`Amount (${baseCurrency})`}
        value={amountText}
        onChangeText={(text) => {
          setAmountText(text);
          setError(null);
        }}
        keyboardType="decimal-pad"
        hint="A partial repayment is fine: the remaining balance stays."
      />
      {error ? (
        <AppText tone="negative" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </FormScreen>
  );
}
