import { ActivityIndicator, Pressable, type PressableProps, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText, type TextTone } from './app-text';
import { Icon, type IconName } from './icon';

type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'ghost';

type ButtonProps = Omit<PressableProps, 'children' | 'style'> & {
  title: string;
  variant?: ButtonVariant;
  size?: 'regular' | 'small';
  loading?: boolean;
  fullWidth?: boolean;
  icon?: IconName;
};

/**
 * Compact graphite buttons with bold labels. `primary` is the graphite control in both
 * modes; `secondary` is a quiet filled button; `ghost` is text only.
 */
export function Button({
  title,
  variant = 'primary',
  size = 'regular',
  loading = false,
  fullWidth = false,
  icon,
  disabled,
  ...rest
}: ButtonProps) {
  const { colors, radius, spacing } = useTheme();
  const isDisabled = disabled === true || loading;
  const look: Record<ButtonVariant, { background: string; pressed: string; tone: TextTone; ink: string }> = {
    primary: { background: colors.control, pressed: colors.controlPressed, tone: 'onControl', ink: colors.onControl },
    secondary: { background: colors.surfaceMuted, pressed: colors.border, tone: 'primary', ink: colors.textPrimary },
    destructive: { background: 'transparent', pressed: colors.surfaceMuted, tone: 'negative', ink: colors.negative },
    ghost: { background: 'transparent', pressed: colors.surfaceMuted, tone: 'accent', ink: colors.accent },
  };
  const { background, pressed: pressedBackground, tone, ink } = look[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      disabled={isDisabled}
      hitSlop={size === 'small' ? 6 : 0}
      {...rest}
      style={({ pressed }) => [
        styles.base,
        {
          backgroundColor: pressed ? pressedBackground : background,
          borderRadius: radius.sm,
          paddingHorizontal: size === 'small' ? spacing.md : spacing.lg + 2,
          minHeight: size === 'small' ? 36 : 48,
          opacity: isDisabled ? 0.45 : 1,
        },
        fullWidth && styles.fullWidth,
      ]}
    >
      <View style={styles.content}>
        {loading ? <ActivityIndicator size="small" color={ink} /> : null}
        {icon && !loading ? <Icon name={icon} size={size === 'small' ? 15 : 17} color={ink} /> : null}
        <AppText variant="label" tone={tone} numberOfLines={1}>
          {title}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center' },
  content: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fullWidth: { alignSelf: 'stretch' },
});
