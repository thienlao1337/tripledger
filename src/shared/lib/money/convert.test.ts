import { convertMinor } from './convert';

describe('convertMinor', () => {
  it('is the identity at rate 1', () => {
    expect(convertMinor(1234, 'EUR', 'EUR', '1')).toBe(1234);
  });

  it('converts USD → EUR', () => {
    expect(convertMinor(1000, 'USD', 'EUR', '0.92')).toBe(920);
  });

  it('converts EUR → UAH with a 4-decimal rate', () => {
    // €12.34 × 45.6789 = ₴563.677626 → 56368 kopiyky
    expect(convertMinor(1234, 'EUR', 'UAH', '45.6789')).toBe(56368);
  });

  it('accounts for currencies without minor units (JPY, exponent 0)', () => {
    // ¥1 000 × 0.0061 = €6.10
    expect(convertMinor(1000, 'JPY', 'EUR', '0.0061')).toBe(610);
    // €10.00 × 163.25 = ¥1 632.5 → ¥1 633 (half-up)
    expect(convertMinor(1000, 'EUR', 'JPY', '163.25')).toBe(1633);
  });

  it('accounts for three-decimal currencies (KWD, exponent 3)', () => {
    // €10.00 × 0.3312 = 3.312 KWD = 3312 fils
    expect(convertMinor(1000, 'EUR', 'KWD', '0.3312')).toBe(3312);
  });

  it('rounds half away from zero, exactly at the boundary', () => {
    expect(convertMinor(1, 'USD', 'EUR', '0.5')).toBe(1); // 0.5 → 1
    expect(convertMinor(1, 'USD', 'EUR', '0.4999999999')).toBe(0);
  });

  it('can round a tiny amount down to zero (callers must handle it)', () => {
    expect(convertMinor(1, 'UAH', 'EUR', '0.0219')).toBe(0);
  });

  it('rejects malformed or non-positive rates', () => {
    expect(() => convertMinor(100, 'USD', 'EUR', 'abc')).toThrow(RangeError);
    expect(() => convertMinor(100, 'USD', 'EUR', '0')).toThrow(RangeError);
    expect(() => convertMinor(1.5, 'USD', 'EUR', '1')).toThrow(RangeError);
  });
});
