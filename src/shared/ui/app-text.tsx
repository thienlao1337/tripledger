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
  /** On filled controls (primary buttons, icon buttons). */
  | 'onControl'
  | 'onSelected'
  /** White: on trip skies and glass, in both modes. */
  | 'onSky';

const TONE_COLOR: Record<Exclude<TextTone, 'onSky'>, keyof ColorPalette> = {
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
const ON_SKY = '#FFFFFF';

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
        { color: tone === 'onSky' ? ON_SKY : colors[TONE_COLOR[tone]] },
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
