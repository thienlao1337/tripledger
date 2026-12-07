/**
 * Minimal exact decimal arithmetic on BigInt, enough for FX rates.
 * A Decimal is `coefficient / 10^scale`; "38.4521" is { coefficient: 384521n, scale: 4 }.
 * No floats anywhere: every rounding step is explicit and documented.
 */
export type Decimal = { readonly coefficient: bigint; readonly scale: number };

/** Upper bound on fractional digits accepted from users and caches. */
export const MAX_DECIMAL_SCALE = 12;
/** Precision used for derived (cross / inverse) rates. */
export const DERIVED_RATE_SCALE = 10;

const DECIMAL_PATTERN = /^(\d+)(?:\.(\d+))?$/;

export function pow10(exponent: number): bigint {
  if (!Number.isInteger(exponent) || exponent < 0) throw new RangeError(`Invalid exponent ${exponent}`);
  return 10n ** BigInt(exponent);
}

/** Parses an unsigned decimal string ("1", "0.92", "38.4521"). Returns null when malformed. */
export function parseDecimal(input: string): Decimal | null {
  const match = DECIMAL_PATTERN.exec(input.trim());
  if (!match) return null;
  const whole = match[1] ?? '';
  const fraction = match[2] ?? '';
  if (fraction.length > MAX_DECIMAL_SCALE) return null;
  return { coefficient: BigInt(whole + fraction), scale: fraction.length };
}

export function isPositiveDecimal(input: string): boolean {
  const parsed = parseDecimal(input);
  return parsed !== null && parsed.coefficient > 0n;
}

/** Canonical string: no trailing fractional zeros, no leading zeros ("1.50" → "1.5", "2.000" → "2"). */
export function decimalToString(value: Decimal): string {
  const digits = value.coefficient.toString().padStart(value.scale + 1, '0');
  const whole = digits.slice(0, digits.length - value.scale);
  const fraction = digits.slice(digits.length - value.scale).replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Normalises a decimal string to its canonical form, or null when malformed. */
export function normalizeDecimalString(input: string): string | null {
  const parsed = parseDecimal(input);
  return parsed ? decimalToString(parsed) : null;
}

/**
 * Integer division rounding half away from zero ("commercial" rounding, what receipts do).
 * `denominator` must be positive.
 */
export function divRoundHalfUp(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new RangeError('Denominator must be positive');
  const magnitude = numerator < 0n ? -numerator : numerator;
  const rounded = (2n * magnitude + denominator) / (2n * denominator);
  return numerator < 0n ? -rounded : rounded;
}

/** a / b at a fixed scale, rounded half-up. */
export function divideDecimals(a: Decimal, b: Decimal, scale: number = DERIVED_RATE_SCALE): Decimal {
  if (b.coefficient === 0n) throw new RangeError('Division by zero');
  const numerator = a.coefficient * pow10(b.scale) * pow10(scale);
  const denominator = b.coefficient * pow10(a.scale);
  return { coefficient: divRoundHalfUp(numerator, denominator), scale };
}

export const ONE: Decimal = { coefficient: 1n, scale: 0 };
