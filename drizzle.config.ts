import { defineConfig } from 'drizzle-kit';

/**
 * Drizzle Kit generates versioned SQL migrations plus a `migrations.js` bundle
 * (driver: 'expo') that the app imports and applies on startup via `useMigrations`.
 *
 *   npm run db:generate -- --name <change_name>
 */
export default defineConfig({
  dialect: 'sqlite',
  driver: 'expo',
  schema: './src/core/db/schema.ts',
  out: './src/core/db/migrations',
  strict: true,
  verbose: true,
});
