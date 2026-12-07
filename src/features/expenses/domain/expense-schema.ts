import { z } from 'zod';

import { EXPENSE_CATEGORIES, EXPENSE_KINDS } from '@/core/db/enums';
import { isValidCalendarDate } from '@/shared/lib/dates';
import { CURRENCY_CODES, isPositiveDecimal, MAX_AMOUNT_MINOR } from '@/shared/lib/money';

import { FULL_PERCENTAGE_BPS, type SplitInput } from './split-calculator';

/**
 * Runtime validation of the expense form / command payload.
 * Zod owns *shape* (types, ranges, formats); the calculators own *money rules*
 * (sums, allocations) and return typed errors the UI can render precisely.
 */

const IdSchema = z.string().trim().min(1).max(64);

export const CurrencyCodeSchema = z.enum(CURRENCY_CODES);

export const AmountMinorSchema = z.number().int().positive().max(MAX_AMOUNT_MINOR);

export const CalendarDateSchema = z.string().refine(isValidCalendarDate, { message: 'Invalid date' });

export const SplitInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('EQUAL'), participantIds: z.array(IdSchema).min(1) }),
  z.object({
    mode: z.literal('EXACT'),
    shares: z
      .array(z.object({ participantId: IdSchema, amountMinor: z.number().int().min(0).max(MAX_AMOUNT_MINOR) }))
      .min(1),
  }),
  z.object({
    mode: z.literal('PERCENTAGE'),
    shares: z
      .array(z.object({ participantId: IdSchema, basisPoints: z.number().int().min(0).max(FULL_PERCENTAGE_BPS) }))
      .min(1),
  }),
]) satisfies z.ZodType<SplitInput>;

export const ExpenseInputSchema = z.object({
  kind: z.enum(EXPENSE_KINDS).default('EXPENSE'),
  description: z.string().trim().min(1, 'Description is required').max(120),
  category: z.enum(EXPENSE_CATEGORIES),
  amountMinor: AmountMinorSchema,
  currency: CurrencyCodeSchema,
  payerId: IdSchema,
  occurredOn: CalendarDateSchema,
  notes: z
    .string()
    .trim()
    .max(500)
    .optional()
    .transform((value) => (value ? value : null)),
  /** Base-currency units per 1 expense-currency unit, typed by the user. */
  manualFxRate: z
    .string()
    .trim()
    .refine((value) => value === '' || isPositiveDecimal(value), { message: 'Enter a positive rate like 0.92' })
    .optional(),
  split: SplitInputSchema,
});

/** What a form or command may submit. */
export type ExpenseInput = z.input<typeof ExpenseInputSchema>;
/** After defaults and transforms. */
export type ParsedExpenseInput = z.output<typeof ExpenseInputSchema>;
