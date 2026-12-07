import { Pressable, StyleSheet, View } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';

type Segment<T extends string> = { readonly value: T; readonly label: string };

type SegmentedControlProps<T extends string> = {
  segments: readonly Segment<T>[];
  value: T;
  onChange: (value: T) => void;
  accessibilityLabel: string;
};

export function SegmentedControl<T extends string>({
  segments,
  value,
  onChange,
  accessibilityLabel,
}: SegmentedControlProps<T>) {
  const { colors, radius, spacing } = useTheme();
  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      style={[styles.track, { gap: spacing.xs }]}
    >
      {segments.map((segment) => {
        const selected = segment.value === value;
        return (
          <Pressable
            key={segment.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(segment.value)}
            style={({ pressed }) => [
              styles.segment,
              { borderRadius: radius.sm, paddingHorizontal: spacing.lg },
              { backgroundColor: selected ? colors.selected : pressed ? colors.surfaceMuted : 'transparent' },
            ]}
          >
            <AppText variant="label" tone={selected ? 'onSelected' : 'secondary'} numberOfLines={1}>
              {segment.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  track: { flexDirection: 'row', alignItems: 'center' },
  segment: { minHeight: 38, alignItems: 'center', justifyContent: 'center' },
});
