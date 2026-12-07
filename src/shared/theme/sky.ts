/**
 * Every trip gets its own dusk: a gradient picked deterministically from its id, so the
 * same trip looks the same on every device and in every list. It stands in for a cover
 * photo and tells trips apart at a glance. Text on a sky is always white.
 */

export type Sky = {
  /** CSS gradients for the `backgroundImage` style: base wash, a scrim for text, a low sun glow. */
  readonly image: string;
  /** Solid fallback and the colour of small marks that echo the sky (dots, avatars). */
  readonly tint: string;
};

const GLOW = 'radial-gradient(circle at 82% 16%, rgba(255, 236, 214, 0.55) 0%, rgba(255, 236, 214, 0) 42%)';
/** Keeps white text at 4.5:1 or more (WCAG AA) anywhere on any sky, light end included (see sky.test.ts). */
export const SCRIM = { rgb: [40, 30, 86], top: 0.2, bottom: 0.6 } as const;
const SCRIM_CSS = `linear-gradient(180deg, rgba(${SCRIM.rgb.join(', ')}, ${SCRIM.top}) 0%, rgba(${SCRIM.rgb.join(', ')}, ${SCRIM.bottom}) 100%)`;

export const SKY_STOPS: readonly (readonly [string, string, string])[] = [
  ['#56649F', '#8C84B6', '#D6A3B2'], // orchid dusk
  ['#7584BE', '#B19FC6', '#EBB596'], // sea at sunset
  ['#4A5A8E', '#7D8FC6', '#CDB9DA'], // blue hour
  ['#6B5A8C', '#B9708B', '#EE9F7C'], // ember
  ['#5F7FA6', '#93A9C9', '#E3C2B4'], // harbour haze
  ['#7B6A9E', '#A693C2', '#E6C6D4'], // lavender field
];

const fromStops = ([top, middle, bottom]: readonly [string, string, string]): Sky => ({
  image: `${GLOW}, ${SCRIM_CSS}, linear-gradient(160deg, ${top} 0%, ${middle} 55%, ${bottom} 100%)`,
  tint: middle,
});

/** FNV-1a: stable across devices and runs, unlike `Math.random`. */
function hash(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function skyFor(seed: string): Sky {
  return fromStops(SKY_STOPS[hash(seed) % SKY_STOPS.length] ?? SKY_STOPS[0]!);
}

/** All skies, for previews and tests. */
export const ALL_SKIES: readonly Sky[] = SKY_STOPS.map(fromStops);
