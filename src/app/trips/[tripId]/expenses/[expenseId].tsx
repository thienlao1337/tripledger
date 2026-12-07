import { useLocalSearchParams } from 'expo-router';

import { ExpenseFormScreen } from '@/features/expenses/ui/expense-form-screen';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function EditExpenseRoute() {
  const { tripId, expenseId } = useLocalSearchParams<{ tripId: string; expenseId: string }>();
  // Keyed by id: opening another expense starts from a fresh draft.
  return <ExpenseFormScreen key={expenseId} tripId={tripId} expenseId={expenseId} />;
}
