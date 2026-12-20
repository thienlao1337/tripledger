import { Pressable, StyleSheet } from 'react-native';

import { useTheme } from '@/shared/theme';

import { Icon, type IconName } from './icon';

type IconButtonProps = {
  icon: IconName;
  /** Required: an icon alone says nothing to a screen reader. */
  accessibilityLabel: string;
  accessibilityHint?: string;
  onPress: () => void;
  /** `glass` sits on a sky (translucent, white icon); `control` is a filled button on a panel. */
  variant?: 'control' | 'glass';
  size?: number;
};

/** Round icon button: filled with the primary colour, or glass over a sky. */
export function IconButton({
  icon,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  variant = 'control',
  size = 44,
}: IconButtonProps) {
  const { colors } = useTheme();
  const glass = variant === 'glass';
  const background = glass ? GLASS : colors.control;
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
          backgroundColor: pressed ? (glass ? GLASS_PRESSED : colors.controlPressed) : background,
        },
      ]}
    >
      <Icon name={icon} size={Math.round(size * 0.42)} color={glass ? '#FFFFFF' : colors.onControl} />
    </Pressable>
  );
}

const GLASS = 'rgba(16, 20, 24, 0.5)';
const GLASS_PRESSED = 'rgba(16, 20, 24, 0.68)';

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
});
