/**
 * Design tokens: "dusk ledger". Graphite panels and compact graphite controls over soft,
 * per-trip dusk gradients (see `sky.ts`). Every colour comes from a semantic palette, so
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
  /** Focus, selection, links: periwinkle, taken from the dusk skies. */
  accent: string;
  accentMuted: string;
  /** Compact graphite controls (primary buttons, icon buttons, the composer bar). */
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
  background: '#1E1F23',
  surface: '#28292E',
  surfaceMuted: '#33353B',
  border: '#393B42',
  textPrimary: '#F3F3F6',
  textSecondary: '#9C9FA9',
  textInverse: '#1E1F23',
  accent: '#AAB6EC',
  accentMuted: '#343A57',
  control: '#3A3C43',
  controlPressed: '#46484F',
  onControl: '#FFFFFF',
  selected: '#F3F3F6',
  onSelected: '#1E1F23',
  pending: '#FF7A5C',
  positive: '#7FD9B0',
  negative: '#FF8E8E',
  warning: '#FFB86B',
  skeleton: '#2F3137',
};

const light: ColorPalette = {
  background: '#E6E9F0',
  surface: '#F8F9FB',
  surfaceMuted: '#ECEEF4',
  border: '#D8DCE5',
  textPrimary: '#1C1E23',
  textSecondary: '#636977',
  textInverse: '#FFFFFF',
  accent: '#4F5EA6',
  accentMuted: '#DCE1F5',
  control: '#25272C',
  controlPressed: '#3A3C43',
  onControl: '#FFFFFF',
  selected: '#25272C',
  onSelected: '#FFFFFF',
  pending: '#F2643F',
  positive: '#1B8159',
  negative: '#C23C48',
  warning: '#A45A0B',
  skeleton: '#DADEE7',
};

export const palettes = { light, dark } as const;
export type ColorSchemeName = keyof typeof palettes;

export const spacing = { xxs: 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
/** Panels are soft (xl); controls are compact rounded rectangles (sm), as in the reference. */
export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;

/** Mulish, loaded in the root layout; weights select the face. */
export const FONT_FAMILY = 'Mulish';

export const typography = {
  /** The one big number: your balance on the trip hero. */
  display: {
    fontFamily: FONT_FAMILY,
    fontSize: 42,
    lineHeight: 48,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
  },
  title: { fontFamily: FONT_FAMILY, fontSize: 28, lineHeight: 34, fontWeight: '800', letterSpacing: -0.5 },
  heading: { fontFamily: FONT_FAMILY, fontSize: 19, lineHeight: 25, fontWeight: '800', letterSpacing: -0.2 },
  body: { fontFamily: FONT_FAMILY, fontSize: 16, lineHeight: 23, fontWeight: '400' },
  label: { fontFamily: FONT_FAMILY, fontSize: 14, lineHeight: 19, fontWeight: '700' },
  caption: { fontFamily: FONT_FAMILY, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  /** Tabular figures keep money columns aligned. */
  money: { fontFamily: FONT_FAMILY, fontSize: 16, lineHeight: 21, fontWeight: '800', fontVariant: ['tabular-nums'] },
} as const;

export type Theme = {
  scheme: ColorSchemeName;
  colors: ColorPalette;
  spacing: typeof spacing;
  radius: typeof radius;
  typography: typeof typography;
};
