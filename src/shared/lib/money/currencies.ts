/**
 * Supported currencies and their ISO-4217 minor-unit exponents.
 * The exponent is what makes "12.50" mean 1250 for EUR, 13 for JPY ("13") and 12500 for KWD ("12.500").
 */
type CurrencyInfo = { readonly exponent: 0 | 2 | 3; readonly name: string };

export const CURRENCIES = {
  EUR: { exponent: 2, name: 'Euro' },
  USD: { exponent: 2, name: 'US Dollar' },
  UAH: { exponent: 2, name: 'Ukrainian Hryvnia' },
  GBP: { exponent: 2, name: 'British Pound' },
  PLN: { exponent: 2, name: 'Polish Złoty' },
  CZK: { exponent: 2, name: 'Czech Koruna' },
  CHF: { exponent: 2, name: 'Swiss Franc' },
  HUF: { exponent: 2, name: 'Hungarian Forint' },
  SEK: { exponent: 2, name: 'Swedish Krona' },
  NOK: { exponent: 2, name: 'Norwegian Krone' },
  DKK: { exponent: 2, name: 'Danish Krone' },
  TRY: { exponent: 2, name: 'Turkish Lira' },
  CAD: { exponent: 2, name: 'Canadian Dollar' },
  AUD: { exponent: 2, name: 'Australian Dollar' },
  THB: { exponent: 2, name: 'Thai Baht' },
  JPY: { exponent: 0, name: 'Japanese Yen' },
  KRW: { exponent: 0, name: 'South Korean Won' },
  KWD: { exponent: 3, name: 'Kuwaiti Dinar' },
} as const satisfies Record<string, CurrencyInfo>;

export type CurrencyCode = keyof typeof CURRENCIES;

export const CURRENCY_CODES = Object.keys(CURRENCIES) as [CurrencyCode, ...CurrencyCode[]];

export function isCurrencyCode(value: string): value is CurrencyCode {
  return Object.prototype.hasOwnProperty.call(CURRENCIES, value);
}

export function minorUnitExponent(code: CurrencyCode): number {
  return CURRENCIES[code].exponent;
}
