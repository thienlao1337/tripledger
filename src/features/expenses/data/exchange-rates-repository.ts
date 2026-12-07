import { asc } from 'drizzle-orm';

import { exchangeRates } from '@/core/db/schema';
import type { DbExecutor } from '@/core/db/types';

import type { CachedRate } from '../domain/fx-rates';
import { BUNDLED_RATES, BUNDLED_RATES_FETCHED_AT } from './bundled-rates';

/** Seeds the bundled rates on first launch; never overwrites fresher rows. Idempotent. */
export function seedBundledRates(db: DbExecutor): void {
  db.insert(exchangeRates)
    .values(
      BUNDLED_RATES.map((r) => ({
        baseCurrency: 'EUR',
        quoteCurrency: r.quoteCurrency,
        rate: r.rate,
        fetchedAt: BUNDLED_RATES_FETCHED_AT,
        origin: 'BUNDLED' as const,
      })),
    )
    .onConflictDoNothing()
    .run();
}

export function listCachedRates(db: DbExecutor): CachedRate[] {
  return db
    .select({
      baseCurrency: exchangeRates.baseCurrency,
      quoteCurrency: exchangeRates.quoteCurrency,
      rate: exchangeRates.rate,
      fetchedAt: exchangeRates.fetchedAt,
    })
    .from(exchangeRates)
    .orderBy(asc(exchangeRates.baseCurrency), asc(exchangeRates.quoteCurrency))
    .all();
}
