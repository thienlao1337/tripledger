import { err, ok, type Result } from '../result';
import { type CurrencyCode, minorUnitExponent } from './currencies';

/** 100 000 000 major units: far beyond any trip, far below 2^53. */
export const MAX_AMOUNT_MINOR = 10_000_000_000;

export type MoneyInputError =
  | { code: 'EMPTY' }
  | { code: 'INVALID_FORMAT' }
  | { code: 'TOO_MANY_DECIMALS'; maxDecimals: number }
  | { code: 'NOT_POSITIVE' }
  | { code: 'TOO_LARGE'; maxMinor: number };

/**
 * Parses what a user typed into an amount field into minor units, without floats.
 *
 * Separators: spaces / NBSP / apostrophes are grouping. If both "," and "." appear,
 * the last one is the decimal separator ("1.234,56" and "1,234.56" both work). If only
 * one kind appears it is the decimal separator ("12,50" → 12.50), matching how phone
 * keypads in most locales emit a single decimal key.
 */
export function parseMoneyInput(input: string, currency: CurrencyCode): Result<number, MoneyInputError> {
  const compact = input.replace(/[\s  ']/g, '');
  if (compact === '') return err({ code: 'EMPTY' });

  const lastComma = compact.lastIndexOf(',');
  const lastDot = compact.lastIndexOf('.');
  const decimalIndex = Math.max(lastComma, lastDot);
  const decimalChar = decimalIndex >= 0 ? compact[decimalIndex] : undefined;
  const groupChar = decimalChar === ',' ? '.' : ',';

  const wholeRaw = decimalIndex >= 0 ? compact.slice(0, decimalIndex) : compact;
  const fraction = decimalIndex >= 0 ? compact.slice(decimalIndex + 1) : '';
  const whole = wholeRaw.split(groupChar).join('');

  if (!/^\d*$/.test(whole) || !/^\d*$/.test(fraction) || (whole === '' && fraction === '')) {
    return err({ code: 'INVALID_FORMAT' });
  }

  const exponent = minorUnitExponent(currency);
  if (fraction.length > exponent) return err({ code: 'TOO_MANY_DECIMALS', maxDecimals: exponent });

  const minor = BigInt((whole || '0') + fraction.padEnd(exponent, '0'));
  if (minor === 0n) return err({ code: 'NOT_POSITIVE' });
  if (minor > BigInt(MAX_AMOUNT_MINOR)) return err({ code: 'TOO_LARGE', maxMinor: MAX_AMOUNT_MINOR });
  return ok(Number(minor));
}

/** Minor units → plain editable string ("12.50", "1300", "12.500"). Inverse of `parseMoneyInput`. */
export function formatMinorForInput(amountMinor: number, currency: CurrencyCode): string {
  const exponent = minorUnitExponent(currency);
  const negative = amountMinor < 0;
  const digits = Math.abs(amountMinor)
    .toString()
    .padStart(exponent + 1, '0');
  const whole = digits.slice(0, digits.length - exponent);
  const fraction = digits.slice(digits.length - exponent);
  return `${negative ? '-' : ''}${whole}${exponent > 0 ? `.${fraction}` : ''}`;
}
