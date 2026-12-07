import { StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';

/** Per-row "not synced yet" marker, driven by the row's denormalised `sync_state`. */
export function PendingBadge({ visible }: { visible: boolean }) {
  const { colors } = useTheme();
  if (!visible) return null;
  return (
    <View accessibilityLabel="Not synced yet" style={styles.badge}>
      <View style={[styles.dot, { backgroundColor: colors.pending }]} />
      <AppText variant="caption" tone="secondary">
        not synced yet
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4 },
});
