import { useColorScheme } from 'react-native';

import { palettes, radius, spacing, typography, type Theme } from './tokens';

export function useTheme(): Theme {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  return { scheme, colors: palettes[scheme], spacing, radius, typography };
}
