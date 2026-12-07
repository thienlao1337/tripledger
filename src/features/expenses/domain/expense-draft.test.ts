import {
  draftFromExpense,
  evaluateDraft,
  type ExpenseDraft,
  formatBasisPoints,
  newExpenseDraft,
  parsePercentToBps,
  toExpenseInput,
} from './expense-draft';
import type { ExpenseContext } from './prepare-expense';

const PEOPLE = ['alice', 'bob', 'carol'];
const NOW = Date.UTC(2026, 11, 7);

const context = (overrides: Partial<ExpenseContext> = {}): ExpenseContext => ({
  expenseId: 'draft',
  tripBaseCurrency: 'EUR',
  participantIds: new Set(PEOPLE),
  cachedRates: [{ baseCurrency: 'EUR', quoteCurrency: 'USD', rate: '0.92', fetchedAt: NOW }],
  now: NOW,
  ...overrides,
});

const draft = (overrides: Partial<ExpenseDraft> = {}): ExpenseDraft => ({
  ...newExpenseDraft({ participantIds: PEOPLE, baseCurrency: 'EUR', payerId: 'alice', today: '2026-12-07' }),
  description: 'Dinner',
  amountText: '30',
  ...overrides,
});

describe('percent parsing', () => {
  it.each([
    ['', 0],
    ['25', 2500],
    ['33.33', 3333],
    ['33,3', 3330],
    ['0.05', 5],
    ['100', 10_000],
  ])('%p → %p bps', (text, bps) => {
    expect(parsePercentToBps(text)).toEqual({ ok: true, value: bps });
  });

  it.each(['100.01', '101', '1.234', '-5', 'abc', '.5'])('rejects %p', (text) => {
    expect(parsePercentToBps(text).ok).toBe(false);
  });

  it.each([3333, 3330, 3305, 2500, 5, 10_000])('round-trips %p bps through text', (bps) => {
    expect(parsePercentToBps(formatBasisPoints(bps))).toEqual({ ok: true, value: bps });
  });
});

describe('toExpenseInput', () => {
  it('builds an EQUAL split in trip participant order', () => {
    const result = toExpenseInput(draft({ includedIds: ['carol', 'alice'] }), PEOPLE);
    expect(result).toMatchObject({
      ok: true,
      value: { amountMinor: 3000, split: { mode: 'EQUAL', participantIds: ['alice', 'carol'] } },
    });
  });

  it('collects every unparseable field at once', () => {
    const result = toExpenseInput(
      draft({ description: ' ', amountText: '12.345', payerId: null, includedIds: [] }),
      PEOPLE,
    );
    expect(result).toEqual({
      ok: false,
      error: {
        description: 'Description is required',
        amount: 'At most 2 decimals',
        payer: 'Choose who paid',
        split: 'Choose at least one person',
      },
    });
  });

  it('treats empty and zero EXACT shares as "owes nothing"', () => {
    const result = toExpenseInput(
      draft({ splitMode: 'EXACT', exactTexts: { alice: '20', bob: '0', carol: ' 10,00 ' } }),
      PEOPLE,
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        split: {
          mode: 'EXACT',
          shares: [
            { participantId: 'alice', amountMinor: 2000 },
            { participantId: 'carol', amountMinor: 1000 },
          ],
        },
      },
    });
  });

  it('passes a manual rate through, accepting a comma decimal', () => {
    expect(toExpenseInput(draft({ currency: 'USD', manualRateText: '0,95' }), PEOPLE)).toMatchObject({
      ok: true,
      value: { manualFxRate: '0.95' },
    });
  });
});

describe('evaluateDraft', () => {
  it('previews exactly what will be stored, including base-currency shares', () => {
    const result = evaluateDraft(draft({ currency: 'USD', amountText: '10' }), PEOPLE, context());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.prepared.baseAmountMinor).toBe(920);
    expect(result.prepared.splits.map((s) => s.owedMinor).reduce((a, b) => a + b)).toBe(1000);
    expect(result.prepared.splits.map((s) => s.owedBaseMinor).reduce((a, b) => a + b)).toBe(920);
  });

  it('tells the user how much is left to assign', () => {
    const exact = evaluateDraft(
      draft({ splitMode: 'EXACT', exactTexts: { alice: '10', bob: '15' } }),
      PEOPLE,
      context(),
    );
    expect(exact).toMatchObject({ ok: false, errors: { split: '€5.00 left to assign' } });

    const over = evaluateDraft(
      draft({ splitMode: 'PERCENTAGE', percentTexts: { alice: '50', bob: '50', carol: '0.5' } }),
      PEOPLE,
      context(),
    );
    expect(over).toMatchObject({ ok: false, errors: { split: '0.5% over 100%' } });
  });

  it('asks for a manual rate when the cache cannot convert, and accepts one', () => {
    const missing = evaluateDraft(draft({ currency: 'JPY', amountText: '1500' }), PEOPLE, context());
    expect(missing).toMatchObject({
      ok: false,
      needsManualRate: true,
      errors: { manualRate: expect.stringContaining('JPY→EUR') },
    });

    const manual = evaluateDraft(
      draft({ currency: 'JPY', amountText: '1500', manualRateText: '0.0061' }),
      PEOPLE,
      context(),
    );
    expect(manual).toMatchObject({ ok: true, prepared: { baseAmountMinor: 915, fxRateSource: 'MANUAL' } });
  });

  it('maps schema issues to their fields', () => {
    const result = evaluateDraft(draft({ occurredOn: '2026-02-30', notes: 'x'.repeat(501) }), PEOPLE, context());
    expect(result).toMatchObject({
      ok: false,
      errors: { occurredOn: 'Use a real date like 2026-12-07', notes: expect.any(String) },
    });
  });
});

describe('draftFromExpense', () => {
  it('restores a percentage split losslessly and keeps a cached rate frozen', () => {
    const restored = draftFromExpense(
      {
        description: 'Boat',
        category: 'ACTIVITIES',
        amountMinor: 9000,
        currency: 'USD',
        payerId: 'bob',
        occurredOn: '2026-12-01',
        notes: null,
        fxRate: '0.85',
        fxRateSource: 'CACHED',
        splitMode: 'PERCENTAGE',
        splits: [
          { participantId: 'alice', inputValue: 3333, owedMinor: 3000 },
          { participantId: 'bob', inputValue: 6667, owedMinor: 6000 },
        ],
      },
      'EUR',
    );
    expect(restored).toMatchObject({
      amountText: '90.00',
      manualRateText: '',
      percentTexts: { alice: '33.33', bob: '66.67' },
      includedIds: ['alice', 'bob'],
    });
    const input = toExpenseInput(restored, PEOPLE);
    expect(input).toMatchObject({
      ok: true,
      value: {
        split: {
          mode: 'PERCENTAGE',
          shares: [
            { participantId: 'alice', basisPoints: 3333 },
            { participantId: 'bob', basisPoints: 6667 },
          ],
        },
      },
    });
  });

  it('shows a manual rate so it can be corrected', () => {
    const restored = draftFromExpense(
      {
        description: 'Taxi',
        category: 'TRANSPORT',
        amountMinor: 1500,
        currency: 'JPY',
        payerId: 'alice',
        occurredOn: '2026-12-01',
        notes: 'airport',
        fxRate: '0.0061',
        fxRateSource: 'MANUAL',
        splitMode: 'EQUAL',
        splits: [{ participantId: 'alice', inputValue: null, owedMinor: 1500 }],
      },
      'EUR',
    );
    expect(restored).toMatchObject({ amountText: '1500', manualRateText: '0.0061', notes: 'airport' });
  });
});
