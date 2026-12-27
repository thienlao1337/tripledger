import { defineConfig } from 'drizzle-kit';

/** `npm run server:db:generate -- --name <change>` */
export default defineConfig({
  dialect: 'postgresql',
  schema: './server/src/schema.ts',
  out: './server/migrations',
  strict: true,
  verbose: true,
});
