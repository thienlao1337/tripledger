import { useAppServices } from '@/bootstrap/services-context';
import { useDbQuery } from '@/core/db/use-db-query';

import { summarizeSettlement } from '../domain/settlement-summary';

/**
 * Live balances + simplified debts. Derived on read from the ledger (no stored balance
 * table to keep consistent), and refreshed when any table it reads changes, including
 * changes merged in by the sync worker.
 */
export function useTripSettlement(tripId: string) {
  const { changes, trips, expenses } = useAppServices();
  return useDbQuery(
    changes,
    () => summarizeSettlement(trips.listParticipants(tripId), expenses.getLedger(tripId)),
    ['participants', 'expenses', 'expense_splits'],
    tripId,
  );
}
