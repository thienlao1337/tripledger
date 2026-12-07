import { Pressable, StyleSheet } from 'react-native';

import { useTheme } from '@/shared/theme';

import { Icon, type IconName } from './icon';

type IconButtonProps = {
  icon: IconName;
  /** Required: an icon alone says nothing to a screen reader. */
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
  /** `glass` sits on a sky (translucent graphite); `control` on a panel. */
  variant?: 'control' | 'glass';
  size?: number;
};

/** Round graphite button, as in the floating action rail of the reference design. */
export function IconButton({
  icon,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  variant = 'control',
  size = 44,
}: IconButtonProps) {
  const { colors } = useTheme();
  const background = variant === 'glass' ? 'rgba(24, 25, 29, 0.55)' : colors.control;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.base,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: pressed ? colors.controlPressed : background,
        },
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.42)} color={colors.onControl} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
