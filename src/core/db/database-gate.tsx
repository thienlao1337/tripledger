import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { type ReactNode, Suspense, use, useEffect } from 'react';

import { getDatabase } from './client';
import migrations from './migrations/migrations';
import { prepareDatabaseEngine } from './prepare-database-engine';

type DatabaseGateProps = {
  children: ReactNode;
  /** Rendered while migrations run. Defaults to nothing (the native splash stays up). */
  loading?: ReactNode;
  renderError: (error: Error) => ReactNode;
  /** Called once migrations either succeed or fail, e.g. to hide the splash screen. */
  onSettled?: () => void;
};

/**
 * Applies pending versioned migrations before any screen can touch the database.
 * Drizzle records applied migrations in `__drizzle_migrations`, so this is a no-op
 * on every launch after the first one following an app update.
 */
export function DatabaseGate(props: DatabaseGateProps) {
  const engine = prepareDatabaseEngine();
  if (!engine) return <Migrate {...props} />;
  return (
    <Suspense fallback={props.loading ?? null}>
      <AwaitEngine engine={engine} {...props} />
    </Suspense>
  );
}

function AwaitEngine({ engine, ...props }: DatabaseGateProps & { engine: Promise<Error | null> }) {
  const error = use(engine);
  if (error) return props.renderError(error);
  return <Migrate {...props} />;
}

function Migrate({ children, loading = null, renderError, onSettled }: DatabaseGateProps) {
  const { success, error } = useMigrations(getDatabase(), migrations);
  const settled = success || error !== undefined;

  useEffect(() => {
    if (settled) onSettled?.();
  }, [settled, onSettled]);

  if (error) return renderError(error);
  if (!success) return loading;
  return children;
}
