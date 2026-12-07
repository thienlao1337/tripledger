import { ALL_SKIES, SCRIM, SKY_STOPS, skyFor } from './sky';

const channel = (c: number) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: readonly number[]) =>
  0.2126 * channel(r ?? 0) + 0.7152 * channel(g ?? 0) + 0.0722 * channel(b ?? 0);
const rgb = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const mix = (a: readonly number[], b: readonly number[], t: number) => a.map((x, i) => x * (1 - t) + (b[i] ?? 0) * t);

/** The base wash at a height (0 = top, 1 = bottom), as the CSS gradient draws it (stops at 0, 55 %, 100 %). */
function washAt([top, middle, bottom]: readonly [string, string, string], t: number) {
  return t <= 0.55 ? mix(rgb(top), rgb(middle), t / 0.55) : mix(rgb(middle), rgb(bottom), (t - 0.55) / 0.45);
}

describe('trip skies', () => {
  it('are stable per trip: the same id always gets the same sky', () => {
    expect(skyFor('trip-1')).toEqual(skyFor('trip-1'));
    const used = new Set(Array.from({ length: 60 }, (_, i) => skyFor(`trip-${i}`).tint));
    expect(used.size).toBe(ALL_SKIES.length); // every sky is reachable
  });

  it('keep white text readable (WCAG AA 4.5:1) everywhere text can sit', () => {
    for (const stops of SKY_STOPS) {
      for (let t = 0.3; t <= 1; t += 0.05) {
        const background = mix(washAt(stops, t), SCRIM.rgb, SCRIM.top + (SCRIM.bottom - SCRIM.top) * t);
        const contrast = 1.05 / (luminance(background) + 0.05);
        expect([stops.join(' '), t.toFixed(2), contrast >= 4.5]).toEqual([stops.join(' '), t.toFixed(2), true]);
      }
    }
  });
});
