import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';
import { Button } from './button';

type EmptyStateProps = {
  title: string;
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  /** A quieter second way out, e.g. "try it with sample data". */
  secondaryLabel?: string;
  onSecondary?: () => void;
};

/** Every empty list explains itself and offers the one action that fills it. */
export function EmptyState({ title, message, actionLabel, onAction, secondaryLabel, onSecondary }: EmptyStateProps) {
  const { spacing } = useTheme();
  return (
    <View style={[styles.root, { gap: spacing.sm, padding: spacing.xl }]}>
      <AppText variant="heading" align="center">
        {title}
      </AppText>
      <AppText tone="secondary" align="center">
        {message}
      </AppText>
      {actionLabel && onAction ? (
        <View style={{ marginTop: spacing.md }}>
          <Button title={actionLabel} onPress={onAction} />
        </View>
      ) : null}
      {secondaryLabel && onSecondary ? <Button title={secondaryLabel} variant="ghost" onPress={onSecondary} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { alignItems: 'center', justifyContent: 'center', flexGrow: 1 },
});
