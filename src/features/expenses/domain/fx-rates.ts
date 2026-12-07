import type { FxRateSource } from '@/core/db/enums';
import {
  type CurrencyCode,
  decimalToString,
  divideDecimals,
  normalizeDecimalString,
  ONE,
  parseDecimal,
} from '@/shared/lib/money';
import { err, ok, type Result } from '@/shared/lib/result';

/** One row of the local cache: `rate` = units of `baseCurrency` per 1 `quoteCurrency`. */
export type CachedRate = {
  readonly baseCurrency: string;
  readonly quoteCurrency: string;
  readonly rate: string;
  readonly fetchedAt: number;
};

export type ResolvedRate = {
  /** Units of the trip base currency per 1 unit of the expense currency, canonical decimal string. */
  readonly rate: string;
  readonly source: FxRateSource;
  /** Age reference of the cached data used (oldest component for derived rates). */
  readonly fetchedAt: number | null;
  readonly isStale: boolean;
  /** How the rate was obtained, for the UI ("via EUR"). */
  readonly path: 'IDENTITY' | 'MANUAL' | 'DIRECT' | 'INVERSE' | { readonly via: string };
};

export type RateError =
  | { readonly code: 'RATE_UNAVAILABLE'; readonly from: CurrencyCode; readonly to: CurrencyCode }
  | { readonly code: 'INVALID_MANUAL_RATE'; readonly input: string };

export const DEFAULT_RATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type ResolveRateParams = {
  /** Expense currency. */
  readonly from: CurrencyCode;
  /** Trip base currency. */
  readonly to: CurrencyCode;
  readonly cachedRates: readonly CachedRate[];
  /** User-entered override (e.g. offline with an empty cache). Wins over the cache. */
  readonly manualRate?: string | undefined;
  readonly now: number;
  readonly maxAgeMs?: number;
};

/**
 * Picks the rate to freeze on an expense, in priority order:
 *   identity → manual override → direct → inverse → cross rate via a pivot currency.
 * Pure and deterministic: candidates are ordered, never "first one the DB returned".
 */
export function resolveRate({
  from,
  to,
  cachedRates,
  manualRate,
  now,
  maxAgeMs = DEFAULT_RATE_MAX_AGE_MS,
}: ResolveRateParams): Result<ResolvedRate, RateError> {
  if (from === to) {
    return ok({ rate: '1', source: 'IDENTITY', fetchedAt: null, isStale: false, path: 'IDENTITY' });
  }

  if (manualRate !== undefined && manualRate.trim() !== '') {
    const normalized = normalizeDecimalString(manualRate);
    if (normalized === null || parseDecimal(normalized)?.coefficient === 0n) {
      return err({ code: 'INVALID_MANUAL_RATE', input: manualRate });
    }
    return ok({ rate: normalized, source: 'MANUAL', fetchedAt: null, isStale: false, path: 'MANUAL' });
  }

  const cached = (fetchedAt: number, rate: string, path: ResolvedRate['path']): ResolvedRate => ({
    rate,
    source: 'CACHED',
    fetchedAt,
    isStale: now - fetchedAt > maxAgeMs,
    path,
  });

  const lookup = new Map<string, CachedRate>();
  for (const row of cachedRates) {
    if (parseDecimal(row.rate)?.coefficient) lookup.set(`${row.baseCurrency}/${row.quoteCurrency}`, row);
  }

  // Direct: a row quoting `from` in units of `to`.
  const direct = lookup.get(`${to}/${from}`);
  if (direct) return ok(cached(direct.fetchedAt, normalizeDecimalString(direct.rate) ?? direct.rate, 'DIRECT'));

  // Inverse: a row quoting `to` in units of `from`.
  const inverse = lookup.get(`${from}/${to}`);
  if (inverse) {
    const rate = divideDecimals(ONE, parseDecimal(inverse.rate) ?? ONE);
    return ok(cached(inverse.fetchedAt, decimalToString(rate), 'INVERSE'));
  }

  // Cross: P per `from` ÷ P per `to`, choosing the freshest pivot (ties: alphabetical).
  const candidates: { pivot: string; fromRow: CachedRate; toRow: CachedRate }[] = [];
  for (const row of cachedRates) {
    if (row.quoteCurrency !== from) continue;
    const toRow = lookup.get(`${row.baseCurrency}/${to}`);
    const fromRow = lookup.get(`${row.baseCurrency}/${from}`);
    if (toRow && fromRow) candidates.push({ pivot: row.baseCurrency, fromRow, toRow });
  }
  candidates.sort((a, b) => {
    const age = Math.min(b.fromRow.fetchedAt, b.toRow.fetchedAt) - Math.min(a.fromRow.fetchedAt, a.toRow.fetchedAt);
    return age !== 0 ? age : a.pivot < b.pivot ? -1 : 1;
  });
  const best = candidates[0];
  if (best) {
    const fromPerPivot = parseDecimal(best.fromRow.rate) ?? ONE;
    const toPerPivot = parseDecimal(best.toRow.rate) ?? ONE;
    const rate = divideDecimals(fromPerPivot, toPerPivot);
    return ok(
      cached(Math.min(best.fromRow.fetchedAt, best.toRow.fetchedAt), decimalToString(rate), { via: best.pivot }),
    );
  }

  return err({ code: 'RATE_UNAVAILABLE', from, to });
}
