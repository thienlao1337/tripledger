import {
  decimalToString,
  divideDecimals,
  divRoundHalfUp,
  isPositiveDecimal,
  normalizeDecimalString,
  parseDecimal,
} from './decimal';

describe('parseDecimal', () => {
  it.each([
    ['1', 1n, 0],
    ['0.92', 92n, 2],
    ['38.4521', 384521n, 4],
    [' 007.50 ', 750n, 2],
  ])('parses %p', (input, coefficient, scale) => {
    expect(parseDecimal(input)).toEqual({ coefficient, scale });
  });

  it.each(['', '.', '1.', '.5', '-1', '1e3', '1,5', 'abc', '1.1234567890123'])('rejects %p', (input) => {
    expect(parseDecimal(input)).toBeNull();
  });

  it('only accepts strictly positive rates as positive', () => {
    expect(isPositiveDecimal('0.0001')).toBe(true);
    expect(isPositiveDecimal('0.000')).toBe(false);
    expect(isPositiveDecimal('x')).toBe(false);
  });
});

describe('decimalToString / normalizeDecimalString', () => {
  it.each([
    ['1.50', '1.5'],
    ['2.000', '2'],
    ['007.25', '7.25'],
    ['0.0610', '0.061'],
    ['0', '0'],
  ])('%p → %p', (input, expected) => {
    expect(normalizeDecimalString(input)).toBe(expected);
  });

  it('pads small coefficients with leading zeros', () => {
    expect(decimalToString({ coefficient: 5n, scale: 4 })).toBe('0.0005');
  });
});

describe('divRoundHalfUp', () => {
  it.each([
    [5n, 2n, 3n],
    [4n, 2n, 2n],
    [7n, 3n, 2n],
    [-5n, 2n, -3n],
    [1n, 3n, 0n],
  ])('%p / %p = %p (half away from zero)', (n, d, expected) => {
    expect(divRoundHalfUp(n, d)).toBe(expected);
  });

  it('rejects non-positive denominators', () => {
    expect(() => divRoundHalfUp(1n, 0n)).toThrow(RangeError);
  });
});

describe('divideDecimals', () => {
  it('derives an inverse rate at fixed precision', () => {
    const one = { coefficient: 1n, scale: 0 };
    expect(decimalToString(divideDecimals(one, { coefficient: 3n, scale: 0 }))).toBe('0.3333333333');
    expect(decimalToString(divideDecimals(one, { coefficient: 92n, scale: 2 }))).toBe('1.0869565217');
  });
});
