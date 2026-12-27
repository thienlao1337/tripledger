import { z } from 'zod';

const ConfigSchema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// address'),
  PORT: z.coerce.number().int().min(0).max(65_535).default(8787),
  /** Exported web app to serve; the API works without it. */
  WEB_DIR: z.string().default('dist'),
  MIGRATIONS_DIR: z.string().default('server/migrations'),
  /** Set to 1 behind a reverse proxy, so rate limits see the client's address and not the proxy's. */
  TRUST_PROXY: z
    .enum(['0', '1'])
    .default('0')
    .transform((value) => value === '1'),
});

export type Config = z.output<typeof ConfigSchema>;

export function readConfig(env: Record<string, string | undefined>): Config {
  const parsed = ConfigSchema.safeParse(env);
  if (parsed.success) return parsed.data;
  const problems = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
  throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
}
