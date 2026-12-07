import { useAppServices } from '@/bootstrap/services-context';
import { useDbQuery } from '@/core/db/use-db-query';

import { listCachedRates } from '../data/exchange-rates-repository';

export type { ExpenseListItem } from '../data/expenses-repository';

/** The trip's expense feed (newest first), including per-row sync state for badges. */
export function useExpenses(tripId: string) {
  const { changes, expenses } = useAppServices();
  return useDbQuery(changes, () => expenses.listExpenses(tripId), ['expenses', 'participants'], tripId);
}

/** One expense aggregate (with splits), e.g. to pre-fill the edit form. */
export function useExpense(expenseId: string) {
  const { changes, expenses } = useAppServices();
  return useDbQuery(changes, () => expenses.getExpense(expenseId), ['expenses', 'expense_splits'], expenseId);
}

export function useCachedRates() {
  const { changes, db } = useAppServices();
  return useDbQuery(changes, () => listCachedRates(db), ['exchange_rates'], 'all');
}
