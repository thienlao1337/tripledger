import { type CurrencyCode, minorUnitExponent } from './currencies';

const formatters = new Map<string, Intl.NumberFormat>();

function formatterFor(currency: CurrencyCode, locale: string | undefined): Intl.NumberFormat {
  const key = `${locale ?? ''}|${currency}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    const digits = minorUnitExponent(currency);
    formatter = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
    formatters.set(key, formatter);
  }
  return formatter;
}

/**
 * Display formatting ("€12.50", "¥1,300"). Converting minor → major via division is
 * safe here: display-only, exponent ≤ 3 and amounts < 2^53.
 */
export function formatMoney(amountMinor: number, currency: CurrencyCode, locale?: string): string {
  return formatterFor(currency, locale).format(amountMinor / 10 ** minorUnitExponent(currency));
}
