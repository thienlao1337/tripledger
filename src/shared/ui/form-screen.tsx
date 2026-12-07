import { HeaderHeightContext } from 'expo-router/react-navigation';
import { type ReactNode, use } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/shared/theme';

type FormScreenProps = {
  children: ReactNode;
  /** Pinned below the scroll view and lifted above the keyboard (e.g. the Save button). */
  footer?: ReactNode;
};

/**
 * Every form: scrolls, keeps taps working while the keyboard is up, lifts its footer
 * above the keyboard on iOS (Android resizes the window itself), and respects the
 * home-indicator / gesture-nav inset.
 */
export function FormScreen({ children, footer }: FormScreenProps) {
  const { colors, spacing } = useTheme();
  const insets = useSafeAreaInsets();
  // The keyboard is measured from the window, the view starts below the header (0 outside a navigator).
  const headerHeight = use(HeaderHeightContext) ?? 0;
  return (
    <KeyboardAvoidingView
      style={[styles.root, { backgroundColor: colors.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={headerHeight}
    >
      <ScrollView
        style={styles.root}
        contentContainerStyle={{ padding: spacing.lg, gap: spacing.xl, paddingBottom: spacing.xxl }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        contentInsetAdjustmentBehavior="automatic"
      >
        {children}
      </ScrollView>
      {footer ? (
        <View
          style={[
            styles.footer,
            {
              backgroundColor: colors.background,
              borderTopColor: colors.border,
              padding: spacing.lg,
              paddingBottom: Math.max(insets.bottom, spacing.lg),
            },
          ]}
        >
          {footer}
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  footer: { borderTopWidth: StyleSheet.hairlineWidth },
});
