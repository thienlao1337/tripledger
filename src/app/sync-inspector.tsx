import { View } from 'react-native';

import { SyncInspectorScreen } from '@/features/sync-inspector/ui/sync-inspector-screen';
import { useTheme } from '@/shared/theme';
import { AppText } from '@/shared/ui';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function SyncInspectorRoute() {
  const { colors, spacing } = useTheme();
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.xl }}>
        <AppText variant="title" accessibilityRole="header">
          Sync Inspector
        </AppText>
      </View>
      <SyncInspectorScreen />
    </View>
  );
}
