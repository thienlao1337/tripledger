import { StyleSheet, Text, type TextProps } from 'react-native';

import { type ColorPalette, typography, useTheme } from '@/shared/theme';

export type TextVariant = keyof typeof typography;
export type TextTone =
  | 'primary'
  | 'secondary'
  | 'accent'
  | 'positive'
  | 'negative'
  | 'warning'
  | 'inverse'
  /** White: on graphite controls and on trip skies, in both modes. */
  | 'onControl'
  | 'onControlMuted'
  | 'onSelected';

const TONE_COLOR: Record<Exclude<TextTone, 'onControlMuted'>, keyof ColorPalette> = {
  primary: 'textPrimary',
  secondary: 'textSecondary',
  accent: 'accent',
  positive: 'positive',
  negative: 'negative',
  warning: 'warning',
  inverse: 'textInverse',
  onControl: 'onControl',
  onSelected: 'onSelected',
};
const ON_CONTROL_MUTED = 'rgba(255, 255, 255, 0.8)';

type AppTextProps = TextProps & { variant?: TextVariant; tone?: TextTone; align?: 'left' | 'center' | 'right' };

/** The only text primitive: every string on screen uses a typography token and a semantic colour. */
export function AppText({ variant = 'body', tone = 'primary', align, style, ...rest }: AppTextProps) {
  const { colors } = useTheme();
  return (
    <Text
      maxFontSizeMultiplier={1.6}
      {...rest}
      style={[
        typography[variant],
        { color: tone === 'onControlMuted' ? ON_CONTROL_MUTED : colors[TONE_COLOR[tone]] },
        align && { textAlign: align },
        styles.base,
        style,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  base: { flexShrink: 1 },
});
