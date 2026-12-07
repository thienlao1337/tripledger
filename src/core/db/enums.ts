/**
 * Closed sets of values shared by the SQLite schema (Drizzle `text({ enum })`),
 * Zod runtime validators and UI pickers. Declared once as readonly tuples so the
 * database, the validators and the UI cannot disagree on what a value may be.
 *
 * This file must stay free of runtime dependencies: it is imported by the schema,
 * by pure domain code and by Node-based tests.
 */

export const PARTICIPANT_KINDS = ['SELF', 'LOCAL', 'INVITED'] as const;
export type ParticipantKind = (typeof PARTICIPANT_KINDS)[number];

export const EXPENSE_CATEGORIES = [
  'FOOD',
  'GROCERIES',
  'TRANSPORT',
  'LODGING',
  'ACTIVITIES',
  'SHOPPING',
  'OTHER',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

/**
 * A SETTLEMENT is a recorded repayment ("Alice paid Bob €10"): payer = debtor and a
 * single split owed by the creditor. It flows through exactly the same balance maths
 * as a normal expense, but is excluded from spending stats and rendered differently.
 */
export const EXPENSE_KINDS = ['EXPENSE', 'SETTLEMENT'] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

/**
 * - EQUAL:      total divided evenly; remainder cents distributed deterministically.
 * - EXACT:      `input_value` holds each participant's share in minor units.
 * - PERCENTAGE: `input_value` holds basis points (10 000 = 100 %).
 */
export const SPLIT_MODES = ['EQUAL', 'EXACT', 'PERCENTAGE'] as const;
export type SplitMode = (typeof SPLIT_MODES)[number];

/** Where the FX rate frozen on an expense came from. */
export const FX_RATE_SOURCES = ['IDENTITY', 'CACHED', 'MANUAL'] as const;
export type FxRateSource = (typeof FX_RATE_SOURCES)[number];

/** Provenance of a row in the local exchange-rate cache. */
export const EXCHANGE_RATE_ORIGINS = ['BUNDLED', 'REMOTE'] as const;
export type ExchangeRateOrigin = (typeof EXCHANGE_RATE_ORIGINS)[number];

/**
 * Denormalised per-row sync marker used for cheap UI badges.
 * Invariant (maintained by the repository layer, same transaction):
 *   row.sync_state = 'PENDING'  <=>  a sync_queue entry exists for row.id
 */
export const ROW_SYNC_STATES = ['PENDING', 'SYNCED'] as const;
export type RowSyncState = (typeof ROW_SYNC_STATES)[number];

/**
 * Sync aggregates. Expense splits are NOT a separate entity type: an expense and
 * its splits form a single aggregate that is synced and conflict-resolved as one unit.
 */
export const SYNC_ENTITY_TYPES = ['TRIP', 'PARTICIPANT', 'EXPENSE'] as const;
export type SyncEntityType = (typeof SYNC_ENTITY_TYPES)[number];

export const SYNC_OPERATIONS = ['CREATE', 'UPDATE', 'DELETE'] as const;
export type SyncOperation = (typeof SYNC_OPERATIONS)[number];

/**
 * Outbox entry lifecycle. Acknowledged entries are deleted, so there is no DONE state.
 *   PENDING -> IN_FLIGHT -> (deleted)            on ack
 *   IN_FLIGHT -> PENDING (retry_count++)         on retryable failure
 *   IN_FLIGHT -> FAILED                          on permanent failure / retries exhausted
 *   FAILED -> PENDING                            on manual retry from the Sync Inspector
 */
export const SYNC_QUEUE_STATUSES = ['PENDING', 'IN_FLIGHT', 'FAILED'] as const;
export type SyncQueueStatus = (typeof SYNC_QUEUE_STATUSES)[number];
