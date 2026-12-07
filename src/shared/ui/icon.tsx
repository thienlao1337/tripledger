import { SymbolView } from 'expo-symbols';
import type { ColorValue } from 'react-native';

import { useTheme } from '@/shared/theme';

/** SF Symbols on iOS, Material Symbols on Android and web: one semantic name for both. */
const ICONS = {
  plus: { ios: 'plus', android: 'add', web: 'add' },
  invite: { ios: 'person.crop.circle.badge.plus', android: 'person_add', web: 'person_add' },
  people: { ios: 'person.2', android: 'group', web: 'group' },
  settle: { ios: 'arrow.left.arrow.right', android: 'sync_alt', web: 'sync_alt' },
  share: { ios: 'square.and.arrow.up', android: 'share', web: 'share' },
  chevron: { ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' },
  cloudOff: { ios: 'icloud.slash', android: 'cloud_off', web: 'cloud_off' },
  trash: { ios: 'trash', android: 'delete', web: 'delete' },
  food: { ios: 'fork.knife', android: 'restaurant', web: 'restaurant' },
  groceries: { ios: 'cart', android: 'shopping_cart', web: 'shopping_cart' },
  transport: { ios: 'tram', android: 'tram', web: 'tram' },
  lodging: { ios: 'bed.double', android: 'hotel', web: 'hotel' },
  activities: { ios: 'ticket', android: 'local_activity', web: 'local_activity' },
  shopping: { ios: 'bag', android: 'shopping_bag', web: 'shopping_bag' },
  other: { ios: 'square.grid.2x2', android: 'category', web: 'category' },
} as const;

export type IconName = keyof typeof ICONS;

type IconProps = { name: IconName; size?: number; color?: ColorValue };

export function Icon({ name, size = 20, color }: IconProps) {
  const { colors } = useTheme();
  return (
    <SymbolView
      name={ICONS[name]}
      size={size}
      tintColor={color ?? colors.textPrimary}
      weight="semibold"
      accessibilityElementsHidden
      importantForAccessibility="no"
    />
  );
}
