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
            backgroundColor: pressed ? colors.controlPressed : colors.control,
            borderRadius: radius.lg,
            paddingLeft: spacing.lg,
            paddingRight: spacing.sm,
          },
        ]}
      >
        <AppText tone="onControlMuted" numberOfLines={1} style={styles.grow}>
          {placeholder}
        </AppText>
        <View style={[styles.plus, { backgroundColor: colors.accent }]}>
          <Icon name="plus" size={18} color={colors.textInverse} />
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
    boxShadow: '0 8px 24px rgba(15, 16, 20, 0.28)',
  },
  grow: { flex: 1 },
  plus: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});
