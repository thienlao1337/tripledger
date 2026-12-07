import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTheme } from '@/shared/theme';

type FatalErrorScreenProps = {
  title: string;
  message: string;
};

/** Last-resort screen for unrecoverable startup failures (e.g. a failed migration). */
export function FatalErrorScreen({ title, message }: FatalErrorScreenProps) {
  const { colors, spacing, typography } = useTheme();
  return (
    <SafeAreaView style={[styles.root, { backgroundColor: colors.background }]}>
      <View style={{ gap: spacing.sm, padding: spacing.xl }}>
        <Text style={[typography.heading, { color: colors.negative }]}>{title}</Text>
        <Text selectable style={[typography.body, { color: colors.textSecondary }]}>
          {message}
        </Text>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'center' },
});
