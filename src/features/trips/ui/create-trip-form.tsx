import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { CURRENCIES, CURRENCY_CODES, type CurrencyCode } from '@/shared/lib/money';
import { useTheme } from '@/shared/theme';
import { AppText, Button, Chip, ChipGroup, FormScreen, TextField } from '@/shared/ui';

import { type TripError, useTripCommands } from '../hooks/use-trip-commands';

type Errors = Partial<Record<'name' | 'ownerName' | 'companions' | 'form', string>>;

/** New trip: name, base currency, your name and (optionally) your companions, in one atomic write. */
export function CreateTripForm() {
  const { createTrip } = useTripCommands();
  const { spacing } = useTheme();
  const [name, setName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [baseCurrency, setBaseCurrency] = useState<CurrencyCode>('EUR');
  const [companion, setCompanion] = useState('');
  const [companions, setCompanions] = useState<string[]>([]);
  const [errors, setErrors] = useState<Errors>({});

  const addCompanion = () => {
    const trimmed = companion.trim();
    if (!trimmed) return;
    const taken = [ownerName, ...companions].some((n) => n.trim().toLowerCase() === trimmed.toLowerCase());
    if (taken) {
      setErrors((e) => ({ ...e, companions: `${trimmed} is already on the list` }));
      return;
    }
    setCompanions((list) => [...list, trimmed]);
    setCompanion('');
    setErrors((e) => ({ ...e, companions: undefined }));
  };

  const submit = () => {
    const pending = companion.trim() ? [...companions, companion.trim()] : companions;
    const result = createTrip({ name, baseCurrency, ownerName, otherNames: pending });
    if (!result.ok) {
      setErrors(describe(result.error));
      return;
    }
    router.replace({ pathname: '/trips/[tripId]', params: { tripId: result.value.tripId } });
  };

  return (
    <FormScreen footer={<Button title="Create trip" onPress={submit} fullWidth />}>
      <TextField
        label="Trip name"
        placeholder="Lisbon, spring 2026"
        value={name}
        onChangeText={setName}
        error={errors.name}
        autoFocus
        returnKeyType="next"
        maxLength={80}
      />
      <TextField
        label="Your name"
        placeholder="How others see you in this trip"
        value={ownerName}
        onChangeText={setOwnerName}
        error={errors.ownerName}
        autoComplete="given-name"
        maxLength={40}
      />
      <ChipGroup label="Trip currency (balances are settled in it)" scrollable>
        {CURRENCY_CODES.map((code) => (
          <Chip key={code} label={code} selected={code === baseCurrency} onPress={() => setBaseCurrency(code)} />
        ))}
      </ChipGroup>
      <AppText variant="caption" tone="secondary">
        {CURRENCIES[baseCurrency].name}. Expenses can still be entered in any currency.
      </AppText>

      <View style={{ gap: spacing.sm }}>
        <TextField
          label="Travel companions (optional)"
          placeholder="Add a name"
          value={companion}
          onChangeText={setCompanion}
          onSubmitEditing={addCompanion}
          submitBehavior="submit"
          returnKeyType="done"
          error={errors.companions}
          maxLength={40}
        />
        <View style={[styles.wrap, { gap: spacing.sm }]}>
          {companions.map((person) => (
            <Chip
              key={person}
              label={`${person}  ✕`}
              selected={false}
              role="checkbox"
              onPress={() => setCompanions((list) => list.filter((n) => n !== person))}
            />
          ))}
        </View>
        <Button
          title="Add companion"
          variant="secondary"
          size="small"
          onPress={addCompanion}
          disabled={!companion.trim()}
        />
        <AppText variant="caption" tone="secondary">
          You can add people later, or send them an invite link.
        </AppText>
      </View>
      {errors.form ? (
        <AppText tone="negative" accessibilityLiveRegion="polite">
          {errors.form}
        </AppText>
      ) : null}
    </FormScreen>
  );
}

function describe(error: TripError): Errors {
  switch (error.code) {
    case 'VALIDATION': {
      const out: Errors = {};
      for (const issue of error.issues) {
        const field = issue.path.split('.')[0];
        if (field === 'name') out.name ??= issue.message;
        else if (field === 'ownerName') out.ownerName ??= 'Enter your name';
        else if (field === 'otherNames') out.companions ??= 'Each name needs 1–40 characters';
        else out.form ??= issue.message;
      }
      return out;
    }
    case 'NAME_TAKEN':
      return { companions: `"${error.name}" appears twice. Names must be unique in a trip.` };
    default:
      return { form: 'Could not create the trip. Please try again.' };
  }
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
});
