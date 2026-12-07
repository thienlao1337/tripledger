/**
 * Exchange rates shipped inside the app so multi-currency expenses work on the very
 * first launch with no network. `rate` = EUR per 1 unit of the quote currency.
 * Deliberately dated: the UI flags them as stale until the first online refresh.
 */
export const BUNDLED_RATES_FETCHED_AT = Date.UTC(2026, 10, 30);

export const BUNDLED_RATES: readonly { quoteCurrency: string; rate: string }[] = [
  { quoteCurrency: 'USD', rate: '0.9200' },
  { quoteCurrency: 'GBP', rate: '1.1700' },
  { quoteCurrency: 'UAH', rate: '0.02190' },
  { quoteCurrency: 'PLN', rate: '0.2320' },
  { quoteCurrency: 'CZK', rate: '0.03980' },
  { quoteCurrency: 'CHF', rate: '1.0600' },
  { quoteCurrency: 'HUF', rate: '0.002530' },
  { quoteCurrency: 'SEK', rate: '0.08700' },
  { quoteCurrency: 'NOK', rate: '0.08450' },
  { quoteCurrency: 'DKK', rate: '0.13400' },
  { quoteCurrency: 'TRY', rate: '0.02700' },
  { quoteCurrency: 'CAD', rate: '0.6550' },
  { quoteCurrency: 'AUD', rate: '0.6000' },
  { quoteCurrency: 'THB', rate: '0.02680' },
  { quoteCurrency: 'JPY', rate: '0.006100' },
  { quoteCurrency: 'KRW', rate: '0.000665' },
  { quoteCurrency: 'KWD', rate: '2.9800' },
];
