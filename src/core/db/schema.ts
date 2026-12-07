/**
 * TripLedger local database schema (SQLite via Drizzle ORM).
 *
 * Conventions
 * - Primary keys are client-generated UUIDv4 strings (expo-crypto), so rows can be
 *   created offline and still be globally unique when they reach the server.
 * - Money is stored as INTEGER minor units (cents, kopiyky...). Never floats.
 * - FX rates are stored as decimal TEXT ("38.4521") and parsed into exact
 *   integer arithmetic by the domain layer; the converted base amount is frozen
 *   on the row at write time so balances never drift when rates change.
 * - Timestamps are INTEGER epoch milliseconds. Calendar dates are TEXT 'YYYY-MM-DD'
 *   (an expense happens on a day, not at a UTC instant).
 * - Synced aggregates carry LWW metadata (see `syncColumns`). Deletes are
 *   soft (tombstones via `deleted_at`) so they can be replicated.
 * - No column has a runtime default that depends on a native module: IDs and clocks
 *   are injected by the repository layer, which keeps this file importable from Node tests.
 *
 * After changing this file run `npm run db:generate` to produce a new versioned migration.
 */
import { relations, sql } from 'drizzle-orm';
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import {
  EXCHANGE_RATE_ORIGINS,
  EXPENSE_CATEGORIES,
  EXPENSE_KINDS,
  FX_RATE_SOURCES,
  PARTICIPANT_KINDS,
  ROW_SYNC_STATES,
  SPLIT_MODES,
  SYNC_ENTITY_TYPES,
  SYNC_OPERATIONS,
  SYNC_QUEUE_STATUSES,
} from './enums';

// ---------------------------------------------------------------------------
// Shared column groups
// ---------------------------------------------------------------------------

/**
 * Metadata required on every synced aggregate root.
 *
 * LWW ordering key = (updated_at, origin_device_id). The device id breaks ties
 * deterministically so every replica converges on the same winner.
 *
 * Returned from a function so each table receives fresh column builders.
 */
const syncColumns = () => ({
  createdAt: integer('created_at').notNull(),
  /** Client clock (ms) of the last local mutation. The LWW timestamp. */
  updatedAt: integer('updated_at').notNull(),
  /** Tombstone. Sticky: once set it is never cleared (delete wins). */
  deletedAt: integer('deleted_at'),
  /** Device that produced the current version. LWW tie-breaker. */
  originDeviceId: text('origin_device_id').notNull(),
  syncState: text('sync_state', { enum: ROW_SYNC_STATES }).notNull().default('PENDING'),
  /** Server time of the last acknowledged version; NULL = never reached the server. */
  serverUpdatedAt: integer('server_updated_at'),
});

/** ISO-4217 style: exactly three upper-case ASCII letters. */
const currencyCheck = (column: AnySQLiteColumn) => sql`length(${column}) = 3 AND ${column} GLOB '[A-Z][A-Z][A-Z]'`;

/**
 * Drizzle's `text({ enum })` is a compile-time constraint only; mirror it in SQL so
 * the storage layer rejects values the type system would. Values are compile-time
 * constants from `enums.ts`, so inlining them as literals is safe.
 */
const enumCheck = (name: string, column: AnySQLiteColumn, values: readonly string[]) =>
  check(name, sql`${column} IN (${sql.raw(values.map((v) => `'${v}'`).join(', '))})`);

/** CHECK constraints shared by every table that spreads `syncColumns()`. */
const syncChecks = (
  table: string,
  t: { syncState: AnySQLiteColumn; createdAt: AnySQLiteColumn; updatedAt: AnySQLiteColumn },
) => [
  enumCheck(`${table}_sync_state_chk`, t.syncState, ROW_SYNC_STATES),
  check(`${table}_clock_chk`, sql`${t.updatedAt} >= ${t.createdAt}`),
];

// ---------------------------------------------------------------------------
// trips
// ---------------------------------------------------------------------------

export const trips = sqliteTable(
  'trips',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    baseCurrency: text('base_currency').notNull(),
    ...syncColumns(),
  },
  (t) => [
    index('trips_active_updated_idx').on(t.deletedAt, t.updatedAt),
    check('trips_name_len_chk', sql`length(trim(${t.name})) BETWEEN 1 AND 80`),
    check('trips_base_currency_chk', currencyCheck(t.baseCurrency)),
    ...syncChecks('trips', t),
  ],
);

// ---------------------------------------------------------------------------
// participants
// ---------------------------------------------------------------------------

export const participants = sqliteTable(
  'participants',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    displayName: text('display_name').notNull(),
    kind: text('kind', { enum: PARTICIPANT_KINDS }).notNull(),
    /** Remote user reference for INVITED participants who joined via deep link. */
    remoteUserRef: text('remote_user_ref'),
    ...syncColumns(),
  },
  (t) => [
    index('participants_trip_idx').on(t.tripId),
    // Case-insensitive name lookup (deep-link joins reuse an existing participant).
    // Deliberately NOT unique: two offline devices may both add "Bob"; a unique index
    // would make the second one impossible to replicate. Uniqueness is an app-level rule.
    index('participants_trip_name_idx').on(t.tripId, sql`lower(${t.displayName})`),
    check('participants_name_len_chk', sql`length(trim(${t.displayName})) BETWEEN 1 AND 40`),
    enumCheck('participants_kind_chk', t.kind, PARTICIPANT_KINDS),
    ...syncChecks('participants', t),
  ],
);

// ---------------------------------------------------------------------------
// expenses (+ expense_splits): one sync aggregate
// ---------------------------------------------------------------------------

export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id')
      .notNull()
      .references(() => trips.id, { onDelete: 'cascade' }),
    payerId: text('payer_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: EXPENSE_KINDS }).notNull().default('EXPENSE'),
    description: text('description').notNull(),
    category: text('category', { enum: EXPENSE_CATEGORIES }).notNull(),
    /** Amount in the expense's own currency, minor units. */
    amountMinor: integer('amount_minor').notNull(),
    currency: text('currency').notNull(),
    /** Base-currency units per 1 unit of `currency`, decimal string. "1" when identical. */
    fxRate: text('fx_rate').notNull(),
    fxRateSource: text('fx_rate_source', { enum: FX_RATE_SOURCES }).notNull(),
    /** `amount_minor` converted to the trip base currency at write time (frozen). */
    baseAmountMinor: integer('base_amount_minor').notNull(),
    splitMode: text('split_mode', { enum: SPLIT_MODES }).notNull(),
    /** Local calendar date 'YYYY-MM-DD'. */
    occurredOn: text('occurred_on').notNull(),
    notes: text('notes'),
    ...syncColumns(),
  },
  (t) => [
    index('expenses_trip_feed_idx').on(t.tripId, t.deletedAt, t.occurredOn),
    index('expenses_payer_idx').on(t.payerId),
    check('expenses_amount_pos_chk', sql`${t.amountMinor} > 0`),
    check('expenses_base_amount_pos_chk', sql`${t.baseAmountMinor} > 0`),
    check('expenses_currency_chk', currencyCheck(t.currency)),
    check('expenses_fx_rate_pos_chk', sql`CAST(${t.fxRate} AS REAL) > 0`),
    check('expenses_identity_rate_chk', sql`${t.fxRateSource} <> 'IDENTITY' OR ${t.fxRate} = '1'`),
    check('expenses_description_len_chk', sql`length(trim(${t.description})) BETWEEN 1 AND 120`),
    check('expenses_occurred_on_chk', sql`${t.occurredOn} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'`),
    enumCheck('expenses_kind_chk', t.kind, EXPENSE_KINDS),
    enumCheck('expenses_category_chk', t.category, EXPENSE_CATEGORIES),
    enumCheck('expenses_fx_rate_source_chk', t.fxRateSource, FX_RATE_SOURCES),
    enumCheck('expenses_split_mode_chk', t.splitMode, SPLIT_MODES),
    ...syncChecks('expenses', t),
  ],
);

/**
 * Per-participant shares of an expense. Owned by the expense aggregate: written,
 * replaced and synced together with it, so it carries no sync metadata of its own.
 *
 * Cross-row invariants (enforced in the domain + repository layer, because SQLite
 * has no deferred CHECK constraints):
 *   SUM(owed_minor)      = expenses.amount_minor
 *   SUM(owed_base_minor) = expenses.base_amount_minor
 *   PERCENTAGE mode: SUM(input_value) = 10 000
 *   EXACT mode:      SUM(input_value) = expenses.amount_minor
 */
export const expenseSplits = sqliteTable(
  'expense_splits',
  {
    id: text('id').primaryKey(),
    expenseId: text('expense_id')
      .notNull()
      .references(() => expenses.id, { onDelete: 'cascade' }),
    participantId: text('participant_id')
      .notNull()
      .references(() => participants.id, { onDelete: 'restrict' }),
    /** Raw user input, kept for lossless editing: basis points (PERCENTAGE), minor units (EXACT), NULL (EQUAL). */
    inputValue: integer('input_value'),
    /** Share in the expense currency, minor units. */
    owedMinor: integer('owed_minor').notNull(),
    /** Share in the trip base currency, minor units. Source of truth for balances. */
    owedBaseMinor: integer('owed_base_minor').notNull(),
  },
  (t) => [
    uniqueIndex('expense_splits_expense_participant_uq').on(t.expenseId, t.participantId),
    index('expense_splits_participant_idx').on(t.participantId),
    check('expense_splits_owed_nonneg_chk', sql`${t.owedMinor} >= 0 AND ${t.owedBaseMinor} >= 0`),
    check('expense_splits_input_nonneg_chk', sql`${t.inputValue} IS NULL OR ${t.inputValue} >= 0`),
  ],
);

// ---------------------------------------------------------------------------
// exchange_rates: local cache (bundled seed + last fetched); never synced
// ---------------------------------------------------------------------------

export const exchangeRates = sqliteTable(
  'exchange_rates',
  {
    baseCurrency: text('base_currency').notNull(),
    quoteCurrency: text('quote_currency').notNull(),
    /** `base_currency` units per 1 `quote_currency`, decimal string. */
    rate: text('rate').notNull(),
    fetchedAt: integer('fetched_at').notNull(),
    origin: text('origin', { enum: EXCHANGE_RATE_ORIGINS }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.baseCurrency, t.quoteCurrency] }),
    check('exchange_rates_base_chk', currencyCheck(t.baseCurrency)),
    check('exchange_rates_quote_chk', currencyCheck(t.quoteCurrency)),
    check('exchange_rates_rate_pos_chk', sql`CAST(${t.rate} AS REAL) > 0`),
    enumCheck('exchange_rates_origin_chk', t.origin, EXCHANGE_RATE_ORIGINS),
  ],
);

// ---------------------------------------------------------------------------
// sync_queue: the persistent outbox
// ---------------------------------------------------------------------------

export const syncQueue = sqliteTable(
  'sync_queue',
  {
    /** Idempotency key. Sent to the server; replays of the same id are no-ops there. */
    id: text('id').primaryKey(),
    /** Strictly increasing local sequence; the worker flushes in `seq` order. */
    seq: integer('seq').notNull(),
    entityType: text('entity_type', { enum: SYNC_ENTITY_TYPES }).notNull(),
    entityId: text('entity_id').notNull(),
    operation: text('operation', { enum: SYNC_OPERATIONS }).notNull(),
    /** Full aggregate snapshot (JSON). Validated with Zod when dequeued. */
    payload: text('payload', { mode: 'json' }).$type<unknown>().notNull(),
    /** LWW timestamp of the mutation (equals the entity's `updated_at`). */
    clientTimestamp: integer('client_timestamp').notNull(),
    retryCount: integer('retry_count').notNull().default(0),
    status: text('status', { enum: SYNC_QUEUE_STATUSES }).notNull().default('PENDING'),
    /** Earliest time (ms) the worker may attempt this entry: exponential backoff. */
    nextAttemptAt: integer('next_attempt_at').notNull().default(0),
    lastError: text('last_error'),
    createdAt: integer('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('sync_queue_seq_uq').on(t.seq),
    index('sync_queue_ready_idx').on(t.status, t.nextAttemptAt, t.seq),
    index('sync_queue_entity_idx').on(t.entityType, t.entityId),
    check('sync_queue_retry_nonneg_chk', sql`${t.retryCount} >= 0`),
    check('sync_queue_payload_json_chk', sql`json_valid(${t.payload})`),
    enumCheck('sync_queue_entity_type_chk', t.entityType, SYNC_ENTITY_TYPES),
    enumCheck('sync_queue_operation_chk', t.operation, SYNC_OPERATIONS),
    enumCheck('sync_queue_status_chk', t.status, SYNC_QUEUE_STATUSES),
  ],
);

// ---------------------------------------------------------------------------
// app_meta: small key/value store (device id, pull cursor, demo-mode settings)
// ---------------------------------------------------------------------------

export const appMeta = sqliteTable('app_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});

// ---------------------------------------------------------------------------
// Relations (for Drizzle's relational query API)
// ---------------------------------------------------------------------------

export const tripsRelations = relations(trips, ({ many }) => ({
  participants: many(participants),
  expenses: many(expenses),
}));

export const participantsRelations = relations(participants, ({ one, many }) => ({
  trip: one(trips, { fields: [participants.tripId], references: [trips.id] }),
  paidExpenses: many(expenses),
  splits: many(expenseSplits),
}));

export const expensesRelations = relations(expenses, ({ one, many }) => ({
  trip: one(trips, { fields: [expenses.tripId], references: [trips.id] }),
  payer: one(participants, { fields: [expenses.payerId], references: [participants.id] }),
  splits: many(expenseSplits),
}));

export const expenseSplitsRelations = relations(expenseSplits, ({ one }) => ({
  expense: one(expenses, { fields: [expenseSplits.expenseId], references: [expenses.id] }),
  participant: one(participants, {
    fields: [expenseSplits.participantId],
    references: [participants.id],
  }),
}));

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export type TripRow = typeof trips.$inferSelect;
export type NewTripRow = typeof trips.$inferInsert;
export type ParticipantRow = typeof participants.$inferSelect;
export type NewParticipantRow = typeof participants.$inferInsert;
export type ExpenseRow = typeof expenses.$inferSelect;
export type NewExpenseRow = typeof expenses.$inferInsert;
export type ExpenseSplitRow = typeof expenseSplits.$inferSelect;
export type NewExpenseSplitRow = typeof expenseSplits.$inferInsert;
export type ExchangeRateRow = typeof exchangeRates.$inferSelect;
export type SyncQueueRow = typeof syncQueue.$inferSelect;
export type NewSyncQueueRow = typeof syncQueue.$inferInsert;
export type AppMetaRow = typeof appMeta.$inferSelect;
