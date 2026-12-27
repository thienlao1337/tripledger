import { and, eq, max } from 'drizzle-orm';
import { z } from 'zod';

import type { RemoteRate } from '@/core/sync/contracts';

import type { ServerDatabase } from './database';
import { rates } from './schema';

/** Free, no key, updated daily, covers UAH and KWD (the ECB feed does not). */
const RATES_URL = 'https://open.er-api.com/v6/latest/EUR';
const MAX_AGE_MS = 6 * 60 * 60 * 1000;
/** After a failure, serve what we have for a while instead of asking on every request. */
const RETRY_AFTER_MS = 5 * 60 * 1000;

const ProviderSchema = z.object({
  result: z.literal('success'),
  base_code: z.literal('EUR'),
  rates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()),
});

export type RatesServiceDeps = {
  readonly db: ServerDatabase;
  readonly now: () => number;
  readonly fetch: typeof fetch;
};

/** Reference rates as "EUR per 1 unit", cached in the database and refreshed on demand. */
export class RatesService {
  private refreshing: Promise<void> | null = null;
  private retryAt = 0;

  constructor(private readonly deps: RatesServiceDeps) {}

  async list(): Promise<RemoteRate[]> {
    const { db, now } = this.deps;
    const [newest] = await db.select({ at: max(rates.fetchedAt) }).from(rates);
    if (now() - (newest?.at ?? 0) > MAX_AGE_MS && now() >= this.retryAt) {
      this.refreshing ??= this.refresh().finally(() => (this.refreshing = null));
      await this.refreshing;
    }
    return db
      .select({ baseCurrency: rates.baseCurrency, quoteCurrency: rates.quoteCurrency, rate: rates.rate })
      .from(rates)
      .orderBy(rates.quoteCurrency);
  }

  /** Never throws: old rates are better than none, and clients ship with bundled ones. */
  private async refresh(): Promise<void> {
    const { db, now } = this.deps;
    try {
      const response = await this.deps.fetch(RATES_URL, { signal: AbortSignal.timeout(8_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = ProviderSchema.parse(await response.json());
      const fetchedAt = now();
      const rows = Object.entries(body.rates)
        .filter(([currency]) => currency !== 'EUR')
        .map(([quoteCurrency, perEuro]) => ({
          baseCurrency: 'EUR',
          quoteCurrency,
          rate: toDecimal(1 / perEuro),
          fetchedAt,
        }));
      await db.transaction(async (tx) => {
        await tx.delete(rates).where(and(eq(rates.baseCurrency, 'EUR')));
        await tx.insert(rates).values(rows);
      });
    } catch (error) {
      this.retryAt = now() + RETRY_AFTER_MS;
      console.warn('exchange rates not refreshed:', error instanceof Error ? error.message : error);
    }
  }
}

/** Six significant digits, never in exponent notation: the protocol's decimal strings are plain digits. */
export function toDecimal(value: number): string {
  const digits = Math.max(0, 5 - Math.floor(Math.log10(value)));
  return value.toFixed(Math.min(digits, 20));
}
