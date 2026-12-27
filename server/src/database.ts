import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { Client, Pool } from 'pg';
import { z } from 'zod';

import * as schema from './schema';

/** Which trip changed, and who changed it (the author does not need to be told). */
export const TripChangeSchema = z.object({ tripId: z.string(), deviceId: z.string() });
export type TripChange = z.output<typeof TripChangeSchema>;

/** What the server needs from a driver: satisfied by node-postgres and, in tests, by PGlite. */
export type ServerDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;

export const CHANGES_CHANNEL = 'trip_changed';

export type DatabaseHandle = {
  readonly db: ServerDatabase;
  /**
   * Reports every committed change, whichever server instance made it (LISTEN/NOTIFY).
   * Resolves once listening.
   */
  listen(onChange: (change: TripChange) => void): Promise<void>;
  close(): Promise<void>;
};

const RECONNECT_MS = 1_000;

export async function openDatabase(url: string, migrationsFolder: string): Promise<DatabaseHandle> {
  const pool = new Pool({ connectionString: url, max: 10 });
  // An idle connection dropped by the database must not take the process down with it.
  pool.on('error', (error) => console.error('postgres pool:', error.message));
  const db = drizzle({ client: pool, schema });
  await migrate(db, { migrationsFolder });

  let listener: Client | null = null;
  let closed = false;

  /** One LISTEN connection; replaced whenever it breaks. */
  const connectListener = async (onChange: (change: TripChange) => void): Promise<void> => {
    const client = new Client({ connectionString: url });
    listener = client;
    const reconnect = () => {
      if (closed || listener !== client) return;
      listener = null;
      setTimeout(() => {
        if (!closed) connectListener(onChange).catch((error) => console.error('postgres listener:', error));
      }, RECONNECT_MS);
    };
    client.on('error', reconnect);
    client.on('end', reconnect);
    client.on('notification', (message) => {
      const change = parseTripChange(message.payload);
      if (change) onChange(change);
    });
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANGES_CHANNEL}`);
    } catch (error) {
      reconnect();
      throw error;
    }
  };

  return {
    db,
    listen: connectListener,
    close: async () => {
      closed = true;
      await listener?.end();
      await pool.end();
    },
  };
}

export function parseTripChange(payload: string | undefined): TripChange | null {
  try {
    const parsed = TripChangeSchema.safeParse(JSON.parse(payload ?? ''));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
