import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';
import { Icon } from './icon';

type ComposerBarProps = { placeholder: string; accessibilityLabel: string; onPress: () => void };

/**
 * The bottom bar that invites the most common action, like a comment field: it reads as
 * "type here", and a tap opens the full form.
 */
export function ComposerBar({ placeholder, accessibilityLabel, onPress }: ComposerBarProps) {
  const { colors, radius, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingHorizontal: spacing.lg, paddingBottom: Math.max(insets.bottom, spacing.lg) }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        style={({ pressed }) => [
          styles.bar,
          {
            backgroundColor: pressed ? colors.surfaceMuted : colors.surface,
            borderRadius: radius.pill,
            paddingLeft: spacing.lg,
            paddingRight: spacing.sm,
          },
        ]}
      >
        <AppText tone="secondary" numberOfLines={1} style={styles.grow}>
          {placeholder}
        </AppText>
        <View style={[styles.plus, { backgroundColor: colors.control }]}>
          <Icon name="plus" size={18} color={colors.onControl} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 56,
    gap: 12,
    boxShadow: '0 6px 20px rgba(16, 20, 24, 0.22)',
  },
  grow: { flex: 1 },
  plus: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
});
