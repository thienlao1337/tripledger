/**
 * Native: SQLite is linked into the app, so the synchronous API is usable immediately.
 * (See `prepare-database-engine.web.ts` for the web variant.)
 */
export function prepareDatabaseEngine(): Promise<Error | null> | null {
  return null;
}
