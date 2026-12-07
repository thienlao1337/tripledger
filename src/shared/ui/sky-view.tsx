import type { ReactNode } from 'react';
import { type StyleProp, View, type ViewStyle } from 'react-native';

import { skyFor } from '@/shared/theme';

type SkyViewProps = { seed: string; style?: StyleProp<ViewStyle>; children?: ReactNode };

/** A trip's dusk gradient (see `skyFor`). Children are expected to use white text. */
export function SkyView({ seed, style, children }: SkyViewProps) {
  const sky = skyFor(seed);
  return <View style={[{ backgroundColor: sky.tint, backgroundImage: sky.image }, style]}>{children}</View>;
}
