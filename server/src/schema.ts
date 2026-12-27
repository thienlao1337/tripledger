import { bigint, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex } from 'drizzle-orm/pg-core';

import { SYNC_ENTITY_TYPES } from '@/core/db/enums';

/** Milliseconds since the epoch, like every timestamp in the protocol. */
const millis = (name: string) => bigint(name, { mode: 'number' });

/** One row: the identity clients compare to notice that they talk to a different (or wiped) server. */
export const serverInfo = pgTable('server_info', {
  id: integer('id').primaryKey(),
  serverId: text('server_id').notNull(),
});

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  /** SHA-256 of a 244-bit random secret: nothing to brute-force, so no slow hash is needed. */
  secretHash: text('secret_hash').notNull(),
  createdAt: millis('created_at').notNull(),
});

/**
 * One change feed per trip. Its row is the lock that puts writers of a trip in line, so
 * `change_seq` values become visible strictly in order and a pull can never skip one.
 */
export const tripFeeds = pgTable('trip_feeds', {
  tripId: text('trip_id').primaryKey(),
  changeSeq: integer('change_seq').notNull().default(0),
  entityCount: integer('entity_count').notNull().default(0),
});

export const memberships = pgTable(
  'memberships',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    tripId: text('trip_id')
      .notNull()
      .references(() => tripFeeds.tripId, { onDelete: 'cascade' }),
    joinedAt: millis('joined_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.tripId] }), index('memberships_trip_idx').on(t.tripId)],
);

export const entities = pgTable(
  'entities',
  {
    entityType: text('entity_type', { enum: SYNC_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    tripId: text('trip_id')
      .notNull()
      .references(() => tripFeeds.tripId, { onDelete: 'cascade' }),
    data: jsonb('data').$type<unknown>().notNull(),
    /** Position in the trip's feed of the latest change to this entity. */
    changeSeq: integer('change_seq').notNull(),
    serverUpdatedAt: millis('server_updated_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.entityType, t.entityId] }),
    uniqueIndex('entities_feed_uq').on(t.tripId, t.changeSeq),
  ],
);

/** Idempotency log: which entity a processed outbox entry was about. */
export const processedMutations = pgTable(
  'processed_mutations',
  {
    deviceId: text('device_id')
      .notNull()
      .references(() => devices.id, { onDelete: 'cascade' }),
    idempotencyKey: text('idempotency_key').notNull(),
    processedAt: millis('processed_at').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.deviceId, t.idempotencyKey] }),
    index('processed_mutations_age_idx').on(t.processedAt),
  ],
);

/** Last known reference rates: served when the provider is down or the server just restarted. */
export const rates = pgTable(
  'rates',
  {
    baseCurrency: text('base_currency').notNull(),
    quoteCurrency: text('quote_currency').notNull(),
    rate: text('rate').notNull(),
    fetchedAt: millis('fetched_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.baseCurrency, t.quoteCurrency] })],
);
