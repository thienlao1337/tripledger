import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';

type ChipGroupProps = {
  label: string;
  children: ReactNode;
  /** One scrollable row (long lists like currencies) instead of wrapping lines. */
  scrollable?: boolean;
  error?: string | undefined;
};

export function ChipGroup({ label, children, scrollable = false, error }: ChipGroupProps) {
  const { spacing } = useTheme();
  return (
    <View style={{ gap: spacing.xs }} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <AppText variant="label" tone="secondary">
        {label}
      </AppText>
      {scrollable ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.row, { gap: spacing.sm }]}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.row, styles.wrap, { gap: spacing.sm }]}>{children}</View>
      )}
      {error ? (
        <AppText variant="caption" tone="negative" accessibilityLiveRegion="polite">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  wrap: { flexWrap: 'wrap' },
});
