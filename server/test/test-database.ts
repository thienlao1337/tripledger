import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { Client } from 'pg';

import { CHANGES_CHANNEL, type DatabaseHandle, openDatabase, parseTripChange, type TripChange } from '../src/database';
import * as schema from '../src/schema';

const MIGRATIONS = join(__dirname, '../migrations');

/** Set to a superuser connection to run the server tests on a real PostgreSQL. */
export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

jest.setTimeout(30_000); // starting PGlite takes seconds on a busy machine

let shared: Promise<DatabaseHandle> | null = null;
let onChange: (change: TripChange) => void = () => undefined;

afterAll(async () => {
  await (await shared)?.close();
  shared = null;
});

/** An empty, migrated database. One per test file, wiped on every call (creating one takes a second). */
export async function createServerDatabase(): Promise<DatabaseHandle> {
  shared ??= (TEST_DATABASE_URL ? onPostgres(TEST_DATABASE_URL) : onPGlite()).then(async (handle) => {
    await handle.listen((change) => onChange(change));
    return handle;
  });
  const { db } = await shared;
  await wipe(db);
  return {
    db,
    listen: async (listener) => void (onChange = listener),
    close: async () => void (onChange = () => undefined),
  };
}

/** Also what "the server's database was replaced" looks like to a client. */
export async function wipe(db: DatabaseHandle['db']): Promise<void> {
  await db.execute(sql`TRUNCATE devices, trip_feeds, memberships, entities, processed_mutations, rates, server_info`);
}

async function onPGlite(): Promise<DatabaseHandle> {
  const client = new PGlite();
  const db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return {
    db,
    listen: async (listener) => {
      await client.listen(CHANGES_CHANNEL, (payload) => {
        const change = parseTripChange(payload);
        if (change) listener(change);
      });
    },
    close: () => client.close(),
  };
}

async function onPostgres(adminUrl: string): Promise<DatabaseHandle> {
  const name = `tripledger_test_${randomUUID().replaceAll('-', '')}`;
  await runAsAdmin(adminUrl, `CREATE DATABASE ${name}`);
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  const handle = await openDatabase(url.toString(), MIGRATIONS);
  return {
    ...handle,
    close: async () => {
      await handle.close();
      await runAsAdmin(adminUrl, `DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}

async function runAsAdmin(url: string, statement: string): Promise<void> {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}
