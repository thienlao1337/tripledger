import { Pressable, StyleSheet } from 'react-native';

import { useTheme } from '@/shared/theme';

import { AppText } from './app-text';

type ChipProps = {
  label: string;
  selected: boolean;
  onPress: () => void;
  /** Single choice (radio) or multiple choice (checkbox) semantics for screen readers. */
  role?: 'radio' | 'checkbox';
};

export function Chip({ label, selected, onPress, role = 'radio' }: ChipProps) {
  const { colors, radius, spacing } = useTheme();
  return (
    <Pressable
      accessibilityRole={role}
      // Radios and checkboxes report `checked`; react-native-web only maps the aria-* form to the DOM.
      aria-checked={selected}
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={4}
      style={({ pressed }) => [
        styles.chip,
        {
          borderRadius: radius.sm,
          paddingHorizontal: spacing.md + 2,
          backgroundColor: selected ? colors.selected : pressed ? colors.border : colors.surfaceMuted,
        },
      ]}
    >
      <AppText variant="label" tone={selected ? 'onSelected' : 'primary'} numberOfLines={1}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { minHeight: 38, justifyContent: 'center' },
});
