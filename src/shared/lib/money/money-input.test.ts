import { formatMoney } from './format';
import { formatMinorForInput, MAX_AMOUNT_MINOR, parseMoneyInput } from './money-input';

describe('parseMoneyInput', () => {
  it.each([
    ['12', 'EUR', 1200],
    ['12.5', 'EUR', 1250],
    ['12,50', 'EUR', 1250],
    ['0.01', 'USD', 1],
    ['1 234,56', 'UAH', 123456],
    ['1.234,56', 'EUR', 123456],
    ['1,234.56', 'USD', 123456],
    ["1'234.50", 'CHF', 123450],
    ['.5', 'EUR', 50],
    ['1300', 'JPY', 1300],
    ['12.345', 'KWD', 12345],
  ] as const)('%p %s → %p', (input, currency, expected) => {
    expect(parseMoneyInput(input, currency)).toEqual({ ok: true, value: expected });
  });

  it.each([
    ['', 'EUR', { code: 'EMPTY' }],
    ['   ', 'EUR', { code: 'EMPTY' }],
    ['12a', 'EUR', { code: 'INVALID_FORMAT' }],
    ['-5', 'EUR', { code: 'INVALID_FORMAT' }],
    ['.', 'EUR', { code: 'INVALID_FORMAT' }],
    ['1.234', 'EUR', { code: 'TOO_MANY_DECIMALS', maxDecimals: 2 }],
    ['12.5', 'JPY', { code: 'TOO_MANY_DECIMALS', maxDecimals: 0 }],
    ['0,00', 'EUR', { code: 'NOT_POSITIVE' }],
    ['100000000.01', 'EUR', { code: 'TOO_LARGE', maxMinor: MAX_AMOUNT_MINOR }],
  ] as const)('%p %s → error %o', (input, currency, error) => {
    expect(parseMoneyInput(input, currency)).toEqual({ ok: false, error });
  });

  it('round-trips with formatMinorForInput', () => {
    for (const [amount, currency] of [
      [1, 'EUR'],
      [1250, 'EUR'],
      [1300, 'JPY'],
      [12345, 'KWD'],
    ] as const) {
      expect(parseMoneyInput(formatMinorForInput(amount, currency), currency)).toEqual({ ok: true, value: amount });
    }
  });
});

describe('formatMinorForInput', () => {
  it('pads and places the decimal point by currency exponent', () => {
    expect(formatMinorForInput(5, 'EUR')).toBe('0.05');
    expect(formatMinorForInput(1300, 'JPY')).toBe('1300');
    expect(formatMinorForInput(5, 'KWD')).toBe('0.005');
    expect(formatMinorForInput(-250, 'USD')).toBe('-2.50');
  });
});

describe('formatMoney', () => {
  it('uses the currency exponent for fraction digits', () => {
    expect(formatMoney(123456, 'USD', 'en-US')).toBe('$1,234.56');
    expect(formatMoney(1300, 'JPY', 'en-US')).toBe('¥1,300');
    expect(formatMoney(-50, 'EUR', 'en-US')).toBe('-€0.50');
  });
});
