import { router } from 'expo-router';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';
import { AppText } from '@/shared/ui';

import { type SyncBadge, useSyncBadge } from '../hooks/use-sync-badge';

/** Header pill: live sync state; opens the Sync Inspector. */
export function SyncBadgeButton({ variant = 'control' }: { variant?: 'control' | 'glass' }) {
  const badge = useSyncBadge();
  const { colors, radius, spacing } = useTheme();
  const background = variant === 'glass' ? 'rgba(24, 25, 29, 0.55)' : colors.control;
  const dot = dotColor(badge, colors);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Sync status: ${badge.label}`}
      accessibilityHint="Opens the Sync Inspector"
      hitSlop={8}
      onPress={() => router.push('/sync-inspector')}
      style={({ pressed }) => [
        styles.pill,
        {
          backgroundColor: pressed ? colors.controlPressed : background,
          borderRadius: radius.sm,
          paddingHorizontal: spacing.md,
        },
      ]}
    >
      <View style={[styles.dot, { backgroundColor: dot }]} />
      <AppText variant="caption" tone="onControl" numberOfLines={1}>
        {badge.label}
      </AppText>
    </Pressable>
  );
}

function dotColor(badge: SyncBadge, colors: ReturnType<typeof useTheme>['colors']): string {
  switch (badge.kind) {
    case 'SYNCED':
      return '#7FD9B0';
    case 'PENDING':
    case 'SYNCING':
      return colors.pending;
    case 'OFFLINE':
      return '#9C9FA9';
    case 'FAILED':
      return '#FF8E8E';
  }
}

const styles = StyleSheet.create({
  // The badge is always graphite, so its dot colours are fixed (the dark palette's).
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 32,
    // Native headers inset their items; the web header does not.
    marginRight: Platform.OS === 'web' ? 16 : 0,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
