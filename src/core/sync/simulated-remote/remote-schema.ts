import { sql } from 'drizzle-orm';
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

import type { SyncEntityType } from '@/core/db/enums';
import type { DbExecutor } from '@/core/db/types';

/**
 * Storage of the in-app simulated server. Lives in its own SQLite database file
 * (never the client's), so client and "server" can disagree exactly like real replicas.
 */
export const remoteEntities = sqliteTable(
  'remote_entities',
  {
    entityType: text('entity_type').$type<SyncEntityType>().notNull(),
    entityId: text('entity_id').notNull(),
    data: text('data', { mode: 'json' }).$type<unknown>().notNull(),
    updatedAt: integer('updated_at').notNull(),
    originDeviceId: text('origin_device_id').notNull(),
    deletedAt: integer('deleted_at'),
    /** Monotonic change counter: the pull cursor. */
    serverSeq: integer('server_seq').notNull(),
    serverUpdatedAt: integer('server_updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.entityType, t.entityId] })],
);

/** Idempotency log: every processed outbox key and the verdict given for it. */
export const remoteMutations = sqliteTable('remote_mutations', {
  idempotencyKey: text('idempotency_key').primaryKey(),
  entityType: text('entity_type').$type<SyncEntityType>().notNull(),
  entityId: text('entity_id').notNull(),
  processedAt: integer('processed_at').notNull(),
});

/** The server owns its schema; plain idempotent DDL is enough for a simulator. */
export function ensureRemoteSchema(db: DbExecutor): void {
  db.run(sql`CREATE TABLE IF NOT EXISTS remote_entities (
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    data TEXT NOT NULL CHECK (json_valid(data)),
    updated_at INTEGER NOT NULL,
    origin_device_id TEXT NOT NULL,
    deleted_at INTEGER,
    server_seq INTEGER NOT NULL UNIQUE,
    server_updated_at INTEGER NOT NULL,
    PRIMARY KEY (entity_type, entity_id)
  )`);
  db.run(sql`CREATE TABLE IF NOT EXISTS remote_mutations (
    idempotency_key TEXT PRIMARY KEY NOT NULL,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    processed_at INTEGER NOT NULL
  )`);
}
