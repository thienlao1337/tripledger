import { type CurrencyCode, minorUnitExponent } from './currencies';
import { type Decimal, divRoundHalfUp, parseDecimal, pow10 } from './decimal';

/**
 * Converts minor units of `from` into minor units of `to`.
 *
 *   rate = units of `to` per 1 unit of `from` (e.g. EUR per USD = "0.92")
 *   result = amount · rate · 10^(exp_to − exp_from), rounded half-up
 *
 * Handles exponent differences exactly: 1 000 JPY → EUR at 0.0061 = 610 cents.
 */
export function convertMinor(
  amountMinor: number,
  from: CurrencyCode,
  to: CurrencyCode,
  rate: Decimal | string,
): number {
  if (!Number.isSafeInteger(amountMinor)) {
    throw new RangeError(`convertMinor: amount must be a safe integer, got ${amountMinor}`);
  }
  const parsed = typeof rate === 'string' ? parseDecimal(rate) : rate;
  if (!parsed || parsed.coefficient <= 0n) {
    throw new RangeError(`convertMinor: invalid rate ${String(rate)}`);
  }
  const numerator = BigInt(amountMinor) * parsed.coefficient * pow10(minorUnitExponent(to));
  const denominator = pow10(parsed.scale) * pow10(minorUnitExponent(from));
  const converted = divRoundHalfUp(numerator, denominator);
  if (converted > BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('convertMinor: overflow');
  return Number(converted);
}
