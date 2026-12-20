import { StyleSheet, View } from 'react-native';

import { skyFor } from '@/shared/theme';

import { AppText } from './app-text';

type AvatarProps = {
  name: string;
  seed?: string;
  size?: number;
  /** A ring in this colour separates overlapping avatars. */
  ringColor?: string;
};

/** Initials on a small dusk gradient: the same person gets the same colours everywhere. */
export function Avatar({ name, seed, size = 40, ringColor }: AvatarProps) {
  const sky = skyFor(seed ?? name);
  const initials =
    name
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((word) => word.charAt(0).toLocaleUpperCase())
      .join('') || '?';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.circle,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: sky.tint, backgroundImage: sky.image },
        ringColor ? { borderWidth: 2, borderColor: ringColor } : null,
      ]}
    >
      <AppText variant="label" tone="onControl" style={{ fontSize: Math.round(size * 0.38) }}>
        {initials}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { alignItems: 'center', justifyContent: 'center' },
});
