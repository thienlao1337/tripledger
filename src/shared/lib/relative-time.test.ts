import { formatCountdown, formatRelativeTime } from './relative-time';

const NOW = Date.UTC(2026, 11, 7, 12);

describe('formatRelativeTime', () => {
  it.each([
    [NOW + 5_000, 'just now'],
    [NOW - 30_000, 'just now'],
    [NOW - 5 * 60_000, '5 min ago'],
    [NOW - 3 * 3_600_000, '3 h ago'],
    [NOW - 26 * 3_600_000, 'yesterday'],
    [NOW - 7 * 86_400_000, '7 days ago'],
  ])('%p → %p', (at, text) => {
    expect(formatRelativeTime(at, NOW)).toBe(text);
  });
});

describe('formatCountdown', () => {
  it.each([
    [NOW - 1, 'in 0 s'],
    [NOW + 1_500, 'in 2 s'],
    [NOW + 90_000, 'in 2 min'],
  ])('%p → %p', (at, text) => {
    expect(formatCountdown(at, NOW)).toBe(text);
  });
});
