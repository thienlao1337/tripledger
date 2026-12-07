import { useEffect, useState } from 'react';
import { AccessibilityInfo, Animated, StyleSheet, View, type DimensionValue } from 'react-native';

import { useTheme } from '@/shared/theme';

type SkeletonProps = { width?: DimensionValue; height?: number };

/** Placeholder block with a gentle pulse (static when the OS asks for reduced motion). */
export function Skeleton({ width = '100%', height = 16 }: SkeletonProps) {
  const { colors, radius } = useTheme();
  const [opacity] = useState(() => new Animated.Value(1));

  useEffect(() => {
    let loop: Animated.CompositeAnimation | null = null;
    let cancelled = false;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (reduce || cancelled) return;
      loop = Animated.loop(
        Animated.sequence([
          Animated.timing(opacity, { toValue: 0.45, duration: 700, useNativeDriver: true }),
          Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: true }),
        ]),
      );
      loop.start();
    });
    return () => {
      cancelled = true;
      loop?.stop();
    };
  }, [opacity]);

  return (
    <Animated.View
      style={{ width, height, opacity, backgroundColor: colors.skeleton, borderRadius: radius.sm }}
      importantForAccessibility="no-hide-descendants"
    />
  );
}

/** A list of card-shaped skeletons, announced once as "Loading". */
export function SkeletonList({ rows = 4 }: { rows?: number }) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View accessible accessibilityLabel="Loading" accessibilityRole="progressbar" style={{ gap: spacing.md }}>
      {Array.from({ length: rows }, (_, i) => (
        <View
          key={i}
          style={[
            styles.card,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderRadius: radius.lg,
              padding: spacing.lg,
              gap: spacing.sm,
            },
          ]}
        >
          <Skeleton width="55%" height={18} />
          <Skeleton width="35%" height={14} />
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderWidth: StyleSheet.hairlineWidth },
});
