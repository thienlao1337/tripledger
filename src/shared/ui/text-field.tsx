import { type ComponentProps, useId, useState } from 'react';
import { Platform, StyleSheet, TextInput, type TextStyle, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';

/** React 19: `ref` is an ordinary prop, included in TextInput's props. */
type TextFieldProps = ComponentProps<typeof TextInput> & {
  label: string;
  /** Shown in place of the hint, in the negative colour, and announced to screen readers. */
  error?: string | undefined;
  hint?: string | undefined;
  trailing?: string;
};

export function TextField({
  label,
  error,
  hint,
  trailing,
  style,
  accessibilityLabel,
  onFocus,
  onBlur,
  ...rest
}: TextFieldProps) {
  const { colors, radius, spacing, typography } = useTheme();
  const labelId = useId();
  const [focused, setFocused] = useState(false);
  return (
    <View style={{ gap: spacing.xs }}>
      <AppText variant="label" tone="secondary" nativeID={labelId}>
        {label}
      </AppText>
      <View
        style={[
          styles.box,
          {
            backgroundColor: colors.surfaceMuted,
            borderColor: error ? colors.negative : focused ? colors.accent : 'transparent',
            borderRadius: radius.md,
            paddingHorizontal: spacing.md,
          },
        ]}
      >
        <TextInput
          // An explicit label (e.g. "Alice's share" under a visible "Alice") wins over the visible one.
          accessibilityLabel={accessibilityLabel ?? label}
          accessibilityLabelledBy={accessibilityLabel ? undefined : labelId}
          accessibilityHint={error ?? hint}
          placeholderTextColor={colors.textSecondary}
          selectionColor={colors.accent}
          {...rest}
          onFocus={(event) => {
            setFocused(true);
            onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            onBlur?.(event);
          }}
          style={[typography.body, styles.input, { color: colors.textPrimary }, style]}
        />
        {trailing ? (
          <AppText variant="label" tone="secondary">
            {trailing}
          </AppText>
        ) : null}
      </View>
      {error ? (
        <AppText variant="caption" tone="negative" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : hint ? (
        <AppText variant="caption" tone="secondary">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, minHeight: 50 },
  // minWidth 0: on web a flex child defaults to its intrinsic width (large inputs would overflow).
  input: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 12,
    // The box border shows focus; the browser's own outline would draw a second box inside it.
    // (react-native-web supports 'none'; RN's style types only list the native values.)
    ...Platform.select({ web: { outlineStyle: 'none' } as unknown as TextStyle, default: {} }),
  },
});
