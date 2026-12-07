import { isValidCalendarDate, toCalendarDate } from './dates';
import { fnv1a32 } from './hash';

describe('isValidCalendarDate', () => {
  it.each(['2026-05-01', '2024-02-29', '2026-12-31'])('accepts %p', (value) => {
    expect(isValidCalendarDate(value)).toBe(true);
  });
  it.each(['2026-02-30', '2025-02-29', '2026-13-01', '2026-5-1', '01/05/2026', ''])('rejects %p', (value) => {
    expect(isValidCalendarDate(value)).toBe(false);
  });
});

describe('toCalendarDate', () => {
  it('formats the local calendar day', () => {
    expect(toCalendarDate(new Date(2026, 0, 9, 23, 59))).toBe('2026-01-09');
  });
});

describe('fnv1a32', () => {
  it('matches the reference vectors and is stable', () => {
    expect(fnv1a32('')).toBe(0x811c9dc5);
    expect(fnv1a32('a')).toBe(0xe40c292c);
    expect(fnv1a32('foobar')).toBe(0xbf9cf968);
  });
});
