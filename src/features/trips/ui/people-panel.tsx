import { type ReactNode, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';
import { AppText, Avatar, Button, Card, confirmAction, notify, PendingBadge, Section, TextField } from '@/shared/ui';

import { findDuplicates } from '../domain/duplicates';
import { useTripCommands } from '../hooks/use-trip-commands';
import { type Participant, useParticipants } from '../hooks/use-trips';

type PeoplePanelProps = {
  tripId: string;
  /** Per-person extra action supplied by the route (e.g. the invites feature's "Invite" button). */
  renderAction?: (participant: Participant) => ReactNode;
  onTripDeleted: () => void;
};

const KIND_LABEL: Record<Participant['kind'], string> = {
  SELF: 'Created the trip',
  LOCAL: 'Added here',
  INVITED: 'Joined by link',
};

export function PeoplePanel({ tripId, renderAction, onTripDeleted }: PeoplePanelProps) {
  const participants = useParticipants(tripId);
  const commands = useTripCommands();
  const { spacing } = useTheme();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | undefined>();
  if (participants.status === 'error') throw participants.error;

  const add = () => {
    const result = commands.addParticipant(tripId, name);
    if (result.ok) {
      setName('');
      setError(undefined);
    } else {
      setError(
        result.error.code === 'NAME_TAKEN'
          ? `${result.error.name} is already in this trip`
          : 'Enter a name (1–40 characters)',
      );
    }
  };

  const confirmRemove = async (participant: Participant) => {
    const confirmed = await confirmAction({
      title: `Remove ${participant.displayName}?`,
      message: 'Only people with no expenses can be removed.',
      confirmLabel: 'Remove',
      destructive: true,
    });
    if (!confirmed) return;
    const result = commands.removeParticipant(participant.id);
    if (!result.ok && result.error.code === 'PARTICIPANT_HAS_EXPENSES') {
      notify(
        `${participant.displayName} has expenses`,
        'Delete or reassign their expenses first, so the balances stay correct.',
      );
    }
  };

  const confirmMerge = async (keep: Participant, duplicates: readonly Participant[]) => {
    const confirmed = await confirmAction({
      title: `Merge into one ${keep.displayName}?`,
      message: `Their expenses and balances are combined. Payments between them are dropped, since they cancel out.`,
      confirmLabel: 'Merge',
    });
    if (!confirmed) return;
    for (const duplicate of duplicates) {
      const result = commands.mergeParticipants(keep.id, duplicate.id);
      if (!result.ok)
        notify('Could not merge', 'One of them was just removed on another device. Try again after sync.');
    }
  };

  const confirmDeleteTrip = async () => {
    const confirmed = await confirmAction({
      title: 'Delete this trip?',
      message: 'It disappears on every device after the next sync.',
      confirmLabel: 'Delete trip',
      destructive: true,
    });
    if (confirmed && commands.deleteTrip(tripId).ok) onTripDeleted();
  };

  return (
    <ScrollView
      contentContainerStyle={{ padding: spacing.lg, gap: spacing.xl }}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
    >
      {findDuplicates(participants.data).map(({ keep, duplicates }) => (
        <Card key={keep.id} style={{ gap: spacing.sm }}>
          <AppText variant="label">
            {duplicates.length + 1} people are called {keep.displayName}
          </AppText>
          <AppText variant="caption" tone="secondary">
            That happens when two phones add someone while offline. If it is the same person, merge them.
          </AppText>
          <Button
            title={`Merge into one ${keep.displayName}`}
            variant="secondary"
            size="small"
            onPress={() => void confirmMerge(keep, duplicates)}
          />
        </Card>
      ))}
      <Section title={`${participants.data.length} people`}>
        {participants.data.map((participant) => (
          <Card key={participant.id} style={{ padding: spacing.md }}>
            <View style={[styles.row, { gap: spacing.md }]}>
              <Avatar name={participant.displayName} seed={participant.id} />
              <View style={[styles.grow, { gap: spacing.xxs }]}>
                <AppText variant="label">{participant.displayName}</AppText>
                <AppText variant="caption" tone="secondary">
                  {participant.isSelf ? 'You' : KIND_LABEL[participant.kind]}
                </AppText>
                <PendingBadge visible={participant.syncState === 'PENDING'} />
              </View>
              {renderAction?.(participant)}
              {participant.isSelf || participant.kind === 'SELF' ? null : (
                <Button title="Remove" variant="ghost" size="small" onPress={() => void confirmRemove(participant)} />
              )}
            </View>
          </Card>
        ))}
      </Section>

      <Section title="Add someone">
        <TextField
          label="Name"
          placeholder="e.g. Marta"
          value={name}
          onChangeText={(text) => {
            setName(text);
            setError(undefined);
          }}
          onSubmitEditing={add}
          returnKeyType="done"
          error={error}
          maxLength={40}
        />
        <Button title="Add to trip" variant="secondary" onPress={add} disabled={!name.trim()} />
      </Section>

      <Button title="Delete trip" variant="destructive" onPress={() => void confirmDeleteTrip()} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  grow: { flex: 1 },
});
