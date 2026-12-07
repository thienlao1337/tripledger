import type { ReactNode } from 'react';
import { Pressable, View, type ViewStyle } from 'react-native';

import { useTheme } from '@/shared/theme';

type CardProps = {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: ViewStyle;
};

export function Card({ children, onPress, onLongPress, accessibilityLabel, accessibilityHint, style }: CardProps) {
  const { colors, radius, spacing } = useTheme();
  const surface = [{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: spacing.lg }, style];
  if (!onPress) return <View style={surface}>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [surface, pressed && { backgroundColor: colors.surfaceMuted }]}
    >
      {children}
    </Pressable>
  );
}
