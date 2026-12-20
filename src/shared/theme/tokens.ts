/**
 * Design tokens: "dusk ledger". Material 3 surfaces, blue controls and Roboto, shared with
 * the KeyVault 2FA Android app so the projects read as one family, over soft per-trip dusk
 * gradients (see `sky.ts`). Every colour comes from a semantic palette, so
 * light and dark mode need no per-component conditionals.
 * (StyleSheet tokens over NativeWind: zero build-time config, fully typed, no runtime
 * class parsing. See ARCHITECTURE.md, ADR-007.)
 */

export type ColorPalette = {
  /** Screen canvas behind panels. */
  background: string;
  /** Panels, rows, sheets. */
  surface: string;
  /** Inputs, selected tabs, pressed rows. */
  surfaceMuted: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textInverse: string;
  /** Focus, selection, links: the Material 3 primary. */
  accent: string;
  accentMuted: string;
  /** Filled controls (primary buttons, icon buttons, the composer bar). */
  control: string;
  controlPressed: string;
  onControl: string;
  /** The chosen chip or tab: must stand out from `control` and `surfaceMuted` in both modes. */
  selected: string;
  onSelected: string;
  /** "Not synced yet": the small coral dot. */
  pending: string;
  positive: string;
  negative: string;
  warning: string;
  skeleton: string;
};

const dark: ColorPalette = {
  background: '#101418',
  surface: '#1D2024',
  surfaceMuted: '#272A2F',
  border: '#44474E',
  textPrimary: '#E1E2E8',
  textSecondary: '#C4C6CF',
  textInverse: '#101418',
  accent: '#ACC7FF',
  accentMuted: '#0F2D52',
  control: '#ACC7FF',
  controlPressed: '#C2D5FF',
  onControl: '#002F65',
  selected: '#284777',
  onSelected: '#D7E3FF',
  pending: '#FF7A5C',
  positive: '#7FD9B0',
  negative: '#FF8E8E',
  warning: '#FFB86B',
  skeleton: '#272A2F',
};

const light: ColorPalette = {
  background: '#EDEDF4',
  surface: '#F9F9FF',
  surfaceMuted: '#E7E8EE',
  border: '#C4C6CF',
  textPrimary: '#191C20',
  textSecondary: '#44474E',
  textInverse: '#FFFFFF',
  accent: '#2B5EA7',
  accentMuted: '#D7E3FF',
  control: '#2B5EA7',
  controlPressed: '#24518F',
  onControl: '#FFFFFF',
  selected: '#D7E3FF',
  onSelected: '#001B3E',
  pending: '#F2643F',
  positive: '#1B8159',
  negative: '#C23C48',
  warning: '#A45A0B',
  skeleton: '#E1E2E8',
};

export const palettes = { light, dark } as const;
export type ColorSchemeName = keyof typeof palettes;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Material 3 shape scale: chips and fields (sm, md), cards (lg), sheets (xl), buttons (pill). */
export const radius = { sm: 8, md: 12, lg: 16, xl: 28, pill: 999 } as const;

/** Roboto, loaded in the root layout; weights select the face (400, 500, 700). */
export const FONT_FAMILY = 'Roboto';

export const typography = {
  /** The one big number: your balance on the trip hero. */
  display: {
    fontFamily: FONT_FAMILY,
    fontSize: 42,
    lineHeight: 48,
    fontWeight: '400',
    letterSpacing: -0.5,
    fontVariant: ['tabular-nums'],
  },
  title: { fontFamily: FONT_FAMILY, fontSize: 28, lineHeight: 36, fontWeight: '400', letterSpacing: 0 },
  heading: { fontFamily: FONT_FAMILY, fontSize: 19, lineHeight: 25, fontWeight: '500', letterSpacing: 0 },
  body: { fontFamily: FONT_FAMILY, fontSize: 16, lineHeight: 23, fontWeight: '400' },
  label: { fontFamily: FONT_FAMILY, fontSize: 14, lineHeight: 19, fontWeight: '500' },
  caption: { fontFamily: FONT_FAMILY, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  /** Tabular figures keep money columns aligned. */
  money: { fontFamily: FONT_FAMILY, fontSize: 16, lineHeight: 21, fontWeight: '500', fontVariant: ['tabular-nums'] },
} as const;

export type Theme = {
  scheme: ColorSchemeName;
  colors: ColorPalette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
};
