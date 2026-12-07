import type { ErrorBoundaryProps } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';
import { Button } from './button';

/**
 * Fallback for a route's `ErrorBoundary` export: a crash in one screen never takes the
 * app down, the user's data is untouched (it lives in SQLite) and "Try again" re-renders.
 */
export function RouteError({ error, retry }: ErrorBoundaryProps) {
  const { colors, spacing } = useTheme();
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={{ gap: spacing.md, padding: spacing.xl }}>
        <AppText variant="heading">Something went wrong on this screen</AppText>
        <AppText tone="secondary">
          Your trips and expenses are safe on this device. Try again, or go back and reopen the screen.
        </AppText>
        <AppText variant="caption" tone="secondary" selectable numberOfLines={4}>
          {error.message}
        </AppText>
        <Button title="Try again" onPress={() => void retry()} />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center' },
});
