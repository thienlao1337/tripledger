import { useLocalSearchParams } from 'expo-router';

import { ExpenseFormScreen } from '@/features/expenses/ui/expense-form-screen';

export { RouteError as ErrorBoundary } from '@/shared/ui';

export default function NewExpenseRoute() {
  const { tripId } = useLocalSearchParams<{ tripId: string }>();
  return <ExpenseFormScreen tripId={tripId} />;
}
