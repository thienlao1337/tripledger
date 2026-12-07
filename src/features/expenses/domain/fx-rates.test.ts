import { type CachedRate, DEFAULT_RATE_MAX_AGE_MS, resolveRate } from './fx-rates';

const NOW = 1_765_000_000_000;
const HOUR = 60 * 60 * 1000;

/** EUR-based cache, as bundled with the app: `rate` = EUR per 1 quote currency. */
const eurCache: CachedRate[] = [
  { baseCurrency: 'EUR', quoteCurrency: 'USD', rate: '0.92', fetchedAt: NOW - HOUR },
  { baseCurrency: 'EUR', quoteCurrency: 'UAH', rate: '0.0219', fetchedAt: NOW - 2 * HOUR },
  { baseCurrency: 'EUR', quoteCurrency: 'JPY', rate: '0.0061', fetchedAt: NOW - HOUR },
];

describe('resolveRate', () => {
  it('uses identity for same-currency expenses, ignoring any manual rate', () => {
    expect(resolveRate({ from: 'EUR', to: 'EUR', cachedRates: [], manualRate: '2', now: NOW })).toEqual({
      ok: true,
      value: { rate: '1', source: 'IDENTITY', fetchedAt: null, isStale: false, path: 'IDENTITY' },
    });
  });

  it('prefers a manual override (offline with no cache) and normalises it', () => {
    expect(
      resolveRate({ from: 'USD', to: 'EUR', cachedRates: eurCache, manualRate: ' 0.9100 ', now: NOW }),
    ).toMatchObject({
      ok: true,
      value: { rate: '0.91', source: 'MANUAL', path: 'MANUAL' },
    });
  });

  it('treats an empty manual field as "not provided"', () => {
    expect(resolveRate({ from: 'USD', to: 'EUR', cachedRates: eurCache, manualRate: '  ', now: NOW })).toMatchObject({
      ok: true,
      value: { source: 'CACHED' },
    });
  });

  it.each(['0', '-1', 'abc', '1,5'])('rejects manual rate %p', (manualRate) => {
    expect(resolveRate({ from: 'USD', to: 'EUR', cachedRates: [], manualRate, now: NOW })).toEqual({
      ok: false,
      error: { code: 'INVALID_MANUAL_RATE', input: manualRate },
    });
  });

  it('finds a direct rate', () => {
    expect(resolveRate({ from: 'USD', to: 'EUR', cachedRates: eurCache, now: NOW })).toEqual({
      ok: true,
      value: { rate: '0.92', source: 'CACHED', fetchedAt: NOW - HOUR, isStale: false, path: 'DIRECT' },
    });
  });

  it('derives an inverse rate when only the opposite quote is cached', () => {
    // Trip in USD, expense in EUR: USD per EUR = 1 / 0.92
    expect(resolveRate({ from: 'EUR', to: 'USD', cachedRates: eurCache, now: NOW })).toMatchObject({
      ok: true,
      value: { rate: '1.0869565217', path: 'INVERSE' },
    });
  });

  it('derives a cross rate through a pivot and reports the oldest component age', () => {
    // Trip in UAH, expense in USD: UAH per USD = (EUR per USD) / (EUR per UAH) = 0.92 / 0.0219
    expect(resolveRate({ from: 'USD', to: 'UAH', cachedRates: eurCache, now: NOW })).toEqual({
      ok: true,
      value: {
        rate: '42.0091324201',
        source: 'CACHED',
        fetchedAt: NOW - 2 * HOUR,
        isStale: false,
        path: { via: 'EUR' },
      },
    });
  });

  it('prefers the freshest pivot when several are available', () => {
    const cache: CachedRate[] = [
      { baseCurrency: 'EUR', quoteCurrency: 'JPY', rate: '0.0061', fetchedAt: NOW - 10 * HOUR },
      { baseCurrency: 'EUR', quoteCurrency: 'UAH', rate: '0.0219', fetchedAt: NOW - 10 * HOUR },
      { baseCurrency: 'USD', quoteCurrency: 'JPY', rate: '0.0066', fetchedAt: NOW - HOUR },
      { baseCurrency: 'USD', quoteCurrency: 'UAH', rate: '0.0238', fetchedAt: NOW - HOUR },
    ];
    expect(resolveRate({ from: 'JPY', to: 'UAH', cachedRates: cache, now: NOW })).toMatchObject({
      ok: true,
      value: { path: { via: 'USD' } },
    });
  });

  it('flags stale cached rates so the UI can warn', () => {
    const old = [{ ...eurCache[0]!, fetchedAt: NOW - DEFAULT_RATE_MAX_AGE_MS - 1 }];
    expect(resolveRate({ from: 'USD', to: 'EUR', cachedRates: old, now: NOW })).toMatchObject({
      ok: true,
      value: { isStale: true },
    });
  });

  it('reports a missing rate so the UI can ask for a manual one', () => {
    expect(resolveRate({ from: 'GBP', to: 'EUR', cachedRates: eurCache, now: NOW })).toEqual({
      ok: false,
      error: { code: 'RATE_UNAVAILABLE', from: 'GBP', to: 'EUR' },
    });
  });

  it('ignores corrupt cache rows instead of crashing', () => {
    const corrupt = [{ ...eurCache[0]!, rate: 'NaN' }];
    expect(resolveRate({ from: 'USD', to: 'EUR', cachedRates: corrupt, now: NOW })).toMatchObject({
      ok: false,
      error: { code: 'RATE_UNAVAILABLE' },
    });
  });
});
