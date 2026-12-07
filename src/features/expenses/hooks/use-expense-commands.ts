import { useAppServices } from '@/bootstrap/services-context';
import { toCalendarDate } from '@/shared/lib/dates';
import type { Result } from '@/shared/lib/result';

import type { ExpenseWriteError, SettlementInput } from '../data/expenses-repository';
import type { ExpenseInput } from '../domain/expense-schema';

export function useExpenseCommands() {
  const { expenses, haptics, now } = useAppServices();
  const withFeedback = <T>(result: Result<T, ExpenseWriteError>): Result<T, ExpenseWriteError> => {
    if (result.ok) haptics.success();
    else haptics.warning();
    return result;
  };
  return {
    createExpense: (tripId: string, input: ExpenseInput) => withFeedback(expenses.createExpense(tripId, input)),
    updateExpense: (expenseId: string, input: ExpenseInput) => withFeedback(expenses.updateExpense(expenseId, input)),
    deleteExpense: (expenseId: string) => withFeedback(expenses.deleteExpense(expenseId)),
    /** `occurredOn` defaults to today on this device. */
    recordSettlement: (tripId: string, input: Omit<SettlementInput, 'occurredOn'> & { occurredOn?: string }) =>
      withFeedback(
        expenses.recordSettlement(tripId, {
          ...input,
          occurredOn: input.occurredOn ?? toCalendarDate(new Date(now())),
        }),
      ),
  };
}
