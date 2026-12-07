import type { CachedRate } from './fx-rates';
import { type ExpenseContext, prepareExpense } from './prepare-expense';

const NOW = 1_765_000_000_000;

const context = (overrides: Partial<ExpenseContext> = {}): ExpenseContext => ({
  expenseId: 'exp-1',
  tripBaseCurrency: 'EUR',
  participantIds: new Set(['alice', 'bob', 'carol']),
  cachedRates: [{ baseCurrency: 'EUR', quoteCurrency: 'USD', rate: '0.92', fetchedAt: NOW } satisfies CachedRate],
  now: NOW,
  ...overrides,
});

const dinner = {
  description: '  Dinner at Time Out Market ',
  category: 'FOOD',
  amountMinor: 1000,
  currency: 'EUR',
  payerId: 'alice',
  occurredOn: '2026-05-01',
  split: { mode: 'EQUAL', participantIds: ['alice', 'bob', 'carol'] },
};

describe('prepareExpense', () => {
  it('produces a complete aggregate for a same-currency equal split', () => {
    const result = prepareExpense(dinner, context());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const expense = result.value;

    expect(expense).toMatchObject({
      kind: 'EXPENSE',
      description: 'Dinner at Time Out Market',
      fxRate: '1',
      fxRateSource: 'IDENTITY',
      baseAmountMinor: 1000,
      splitMode: 'EQUAL',
      notes: null,
    });
    expect(expense.splits.reduce((s, x) => s + x.owedMinor, 0)).toBe(1000);
    expect(expense.splits.every((s) => s.owedMinor === s.owedBaseMinor)).toBe(true);
  });

  it('converts a foreign-currency expense and keeps both split columns exact', () => {
    const result = prepareExpense({ ...dinner, currency: 'USD', amountMinor: 1000 }, context());
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    const expense = result.value;

    expect(expense).toMatchObject({ currency: 'USD', fxRate: '0.92', fxRateSource: 'CACHED', baseAmountMinor: 920 });
    expect(expense.splits.reduce((s, x) => s + x.owedMinor, 0)).toBe(1000);
    expect(expense.splits.reduce((s, x) => s + x.owedBaseMinor, 0)).toBe(920);
  });

  it('uses a manual rate when the cache has nothing (offline)', () => {
    const result = prepareExpense({ ...dinner, currency: 'GBP', manualFxRate: '1.17' }, context());
    expect(result).toMatchObject({
      ok: true,
      value: { fxRate: '1.17', fxRateSource: 'MANUAL', baseAmountMinor: 1170 },
    });
  });

  it('asks for a manual rate when none can be resolved', () => {
    expect(prepareExpense({ ...dinner, currency: 'GBP' }, context())).toEqual({
      ok: false,
      error: { code: 'RATE_UNAVAILABLE', from: 'GBP', to: 'EUR' },
    });
  });

  it('refuses an amount that converts to zero in the base currency', () => {
    const result = prepareExpense({ ...dinner, currency: 'UAH', amountMinor: 1, manualFxRate: '0.0219' }, context());
    expect(result).toEqual({ ok: false, error: { code: 'BASE_AMOUNT_TOO_SMALL', baseCurrency: 'EUR' } });
  });

  it('returns field-level validation issues', () => {
    const result = prepareExpense(
      { ...dinner, description: '   ', amountMinor: -5, occurredOn: '2026-02-30', currency: 'XYZ' },
      context(),
    );
    expect(result.ok).toBe(false);
    if (result.ok || result.error.code !== 'VALIDATION') throw new Error('expected VALIDATION');
    expect(result.error.issues.map((i) => i.path).sort()).toEqual([
      'amountMinor',
      'currency',
      'description',
      'occurredOn',
    ]);
  });

  it('rejects payers or split members who are not active trip participants', () => {
    expect(prepareExpense({ ...dinner, payerId: 'mallory' }, context())).toEqual({
      ok: false,
      error: { code: 'UNKNOWN_PARTICIPANT', participantId: 'mallory' },
    });
    expect(
      prepareExpense({ ...dinner, split: { mode: 'EQUAL', participantIds: ['alice', 'dave'] } }, context()),
    ).toEqual({ ok: false, error: { code: 'UNKNOWN_PARTICIPANT', participantId: 'dave' } });
  });

  it('surfaces split errors unchanged', () => {
    const result = prepareExpense(
      {
        ...dinner,
        split: {
          mode: 'PERCENTAGE',
          shares: [
            { participantId: 'alice', basisPoints: 5000 },
            { participantId: 'bob', basisPoints: 4000 },
          ],
        },
      },
      context(),
    );
    expect(result).toMatchObject({ ok: false, error: { code: 'PERCENTAGE_SUM_MISMATCH', remainingBasisPoints: 1000 } });
  });

  describe('editing (frozen rate)', () => {
    const usdLunch = { ...dinner, amountMinor: 2000, currency: 'USD' };
    const frozenRate = { currency: 'USD', rate: '0.85', source: 'CACHED' } as const;

    it('keeps the stored rate when the currency is unchanged, whatever the cache says now', () => {
      const result = prepareExpense({ ...usdLunch, description: 'Lunch (typo fixed)' }, context({ frozenRate }));
      expect(result.ok && result.value).toMatchObject({
        fxRate: '0.85',
        fxRateSource: 'CACHED',
        baseAmountMinor: 1700,
      });
    });

    it('re-resolves when the currency changes or a manual rate is entered', () => {
      const switched = prepareExpense({ ...usdLunch, currency: 'EUR' }, context({ frozenRate }));
      expect(switched.ok && switched.value).toMatchObject({ fxRateSource: 'IDENTITY', baseAmountMinor: 2000 });
      const manual = prepareExpense({ ...usdLunch, manualFxRate: '0.9' }, context({ frozenRate }));
      expect(manual.ok && manual.value).toMatchObject({ fxRate: '0.9', fxRateSource: 'MANUAL', baseAmountMinor: 1800 });
    });
  });

  describe('settlements', () => {
    const repayment = {
      ...dinner,
      kind: 'SETTLEMENT',
      description: 'Bob pays Alice back',
      category: 'OTHER',
      payerId: 'bob',
      split: { mode: 'EXACT', shares: [{ participantId: 'alice', amountMinor: 1000 }] },
    };

    it('accepts a payment from one person to exactly one other', () => {
      expect(prepareExpense(repayment, context())).toMatchObject({ ok: true, value: { kind: 'SETTLEMENT' } });
    });

    it('rejects a settlement to oneself or to several people', () => {
      expect(
        prepareExpense(
          { ...repayment, split: { mode: 'EXACT', shares: [{ participantId: 'bob', amountMinor: 1000 }] } },
          context(),
        ),
      ).toEqual({ ok: false, error: { code: 'INVALID_SETTLEMENT' } });
      expect(
        prepareExpense({ ...repayment, split: { mode: 'EQUAL', participantIds: ['alice', 'carol'] } }, context()),
      ).toEqual({ ok: false, error: { code: 'INVALID_SETTLEMENT' } });
    });
  });
});
