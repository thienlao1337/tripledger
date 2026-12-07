import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import fs from 'node:fs';
import path from 'node:path';

import bundledMigrations from './migrations/migrations';
import { expenseSplits, expenses, participants, syncQueue, trips } from './schema';
import { createTestDatabase, MIGRATIONS_FOLDER, type TestDatabase } from './testing/create-test-database';
import { expenseFixture, outboxFixture, participantFixture, splitFixture, tripFixture } from './testing/fixtures';

/** Drizzle wraps driver errors; the SQLite message lives on `cause`. */
function sqliteMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error: unknown) {
    const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
    return cause instanceof Error ? cause.message : String(cause);
  }
  throw new Error('Expected the statement to violate a constraint, but it succeeded');
}

let t: TestDatabase;

beforeEach(() => {
  t = createTestDatabase();
});
afterEach(() => t.close());

/** Trip + Alice + Bob, the minimum graph most tests need. */
function seedTripWithTwoPeople() {
  t.db.insert(trips).values(tripFixture()).run();
  t.db
    .insert(participants)
    .values([participantFixture(), participantFixture({ id: 'p-bob', displayName: 'Bob', kind: 'LOCAL' })])
    .run();
}

describe('migrations', () => {
  it('create every table on a fresh database', () => {
    const tables = t.sqlite
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '__drizzle%' ORDER BY name",
      )
      .all()
      .map((row) => (row as { name: string }).name);

    expect(tables).toEqual([
      'app_meta',
      'exchange_rates',
      'expense_splits',
      'expenses',
      'participants',
      'sync_queue',
      'trips',
    ]);
  });

  it('are idempotent: re-running records nothing new', () => {
    const count = () => (t.sqlite.prepare('SELECT count(*) AS n FROM __drizzle_migrations').get() as { n: number }).n;
    const before = count();
    migrate(t.driver, { migrationsFolder: MIGRATIONS_FOLDER });
    expect(count()).toBe(before);
  });

  it('bundle shipped to devices (migrations.js) matches the SQL files on disk', () => {
    const journal = bundledMigrations.journal.entries;
    expect(journal.length).toBeGreaterThan(0);

    for (const entry of journal) {
      const key = `m${String(entry.idx).padStart(4, '0')}` as keyof typeof bundledMigrations.migrations;
      const onDisk = fs.readFileSync(path.join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), 'utf8');
      expect(bundledMigrations.migrations[key]).toBe(onDisk);
    }
  });
});

describe('referential integrity', () => {
  it('rejects an expense for a trip that does not exist (foreign keys are ON)', () => {
    expect(sqliteMessage(() => t.db.insert(expenses).values(expenseFixture()).run())).toMatch(
      /FOREIGN KEY constraint failed/,
    );
  });

  it('cascades split deletion with their expense', () => {
    seedTripWithTwoPeople();
    t.db.insert(expenses).values(expenseFixture()).run();
    t.db.insert(expenseSplits).values(splitFixture()).run();

    t.db.delete(expenses).where(eq(expenses.id, 'exp-1')).run();

    expect(t.db.select().from(expenseSplits).all()).toHaveLength(0);
  });

  it('refuses to hard-delete a participant that still owes on a split', () => {
    seedTripWithTwoPeople();
    t.db.insert(expenses).values(expenseFixture()).run();
    t.db
      .insert(expenseSplits)
      .values(splitFixture({ participantId: 'p-bob' }))
      .run();

    expect(sqliteMessage(() => t.db.delete(participants).where(eq(participants.id, 'p-bob')).run())).toMatch(
      /FOREIGN KEY constraint failed/,
    );
  });

  it('allows one split per participant per expense', () => {
    seedTripWithTwoPeople();
    t.db.insert(expenses).values(expenseFixture()).run();
    t.db.insert(expenseSplits).values(splitFixture()).run();

    expect(
      sqliteMessage(() =>
        t.db
          .insert(expenseSplits)
          .values(splitFixture({ id: 'split-2' }))
          .run(),
      ),
    ).toMatch(/UNIQUE constraint failed/);
  });
});

describe('CHECK constraints', () => {
  beforeEach(seedTripWithTwoPeople);

  it.each([
    ['non-positive amount', { amountMinor: 0 }, 'expenses_amount_pos_chk'],
    ['lower-case currency', { currency: 'eur' }, 'expenses_currency_chk'],
    ['identity rate that is not 1', { fxRate: '1.1' }, 'expenses_identity_rate_chk'],
    ['zero FX rate', { fxRate: '0', fxRateSource: 'MANUAL' as const }, 'expenses_fx_rate_pos_chk'],
    ['malformed date', { occurredOn: '01/05/2026' }, 'expenses_occurred_on_chk'],
    ['blank description', { description: '   ' }, 'expenses_description_len_chk'],
    ['updated before created', { updatedAt: 1 }, 'expenses_clock_chk'],
  ])('rejects an expense with %s', (_label, overrides, constraint) => {
    expect(sqliteMessage(() => t.db.insert(expenses).values(expenseFixture(overrides)).run())).toContain(constraint);
  });

  it('enforces enums at the storage layer, not only in TypeScript', () => {
    const insertRaw = () =>
      t.sqlite
        .prepare(
          `INSERT INTO expenses (id, trip_id, payer_id, description, category, amount_minor, currency,
             fx_rate, fx_rate_source, base_amount_minor, split_mode, occurred_on,
             created_at, updated_at, origin_device_id)
           VALUES ('x', 'trip-1', 'p-alice', 'Taxi', 'TELEPORTATION', 100, 'EUR',
             '1', 'IDENTITY', 100, 'EQUAL', '2026-05-01', 1, 1, 'd')`,
        )
        .run();
    expect(sqliteMessage(insertRaw)).toContain('expenses_category_chk');
  });

  it('rejects a split with a negative share', () => {
    t.db.insert(expenses).values(expenseFixture()).run();
    expect(
      sqliteMessage(() =>
        t.db
          .insert(expenseSplits)
          .values(splitFixture({ owedMinor: -1 }))
          .run(),
      ),
    ).toContain('expense_splits_owed_nonneg_chk');
  });
});

describe('participants: names', () => {
  beforeEach(() => {
    t.db.insert(trips).values(tripFixture()).run();
    t.db.insert(participants).values(participantFixture()).run();
  });

  it('tolerates duplicate names so concurrent offline creations can always replicate', () => {
    t.db
      .insert(participants)
      .values(participantFixture({ id: 'p-2', displayName: 'ALICE' }))
      .run();
    expect(t.db.select().from(participants).all()).toHaveLength(2);
  });

  it('serves case-insensitive name lookups from an index', () => {
    const plan = t.sqlite
      .prepare(`EXPLAIN QUERY PLAN SELECT id FROM participants WHERE trip_id = ? AND lower(display_name) = lower(?)`)
      .all('trip-1', 'alice')
      .map((row) => (row as { detail: string }).detail)
      .join('\n');
    expect(plan).toContain('participants_trip_name_idx');
  });
});

describe('sync_queue (outbox)', () => {
  it('applies defaults and round-trips the JSON payload', () => {
    const payload = { id: 'trip-1', name: 'Lisbon 2026', nested: { amounts: [1, 2, 3] } };
    t.db.insert(syncQueue).values(outboxFixture({ payload })).run();

    const [row] = t.db.select().from(syncQueue).all();
    expect(row).toMatchObject({ status: 'PENDING', retryCount: 0, nextAttemptAt: 0, lastError: null, payload });
  });

  it('rejects a payload that is not valid JSON', () => {
    const insertRaw = () =>
      t.sqlite
        .prepare(
          `INSERT INTO sync_queue (id, seq, entity_type, entity_id, operation, payload, client_timestamp, created_at)
           VALUES ('op-x', 1, 'TRIP', 'trip-1', 'CREATE', '{not json', 1, 1)`,
        )
        .run();
    expect(sqliteMessage(insertRaw)).toContain('sync_queue_payload_json_chk');
  });

  it('keeps `seq` unique so flush order is total', () => {
    t.db.insert(syncQueue).values(outboxFixture()).run();
    expect(
      sqliteMessage(() =>
        t.db
          .insert(syncQueue)
          .values(outboxFixture({ id: 'op-2' }))
          .run(),
      ),
    ).toMatch(/UNIQUE constraint failed: sync_queue\.seq/);
  });

  it('serves the worker\'s "next ready entry" query from an index', () => {
    const plan = t.sqlite
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM sync_queue
         WHERE status = 'PENDING' AND next_attempt_at <= ? ORDER BY seq LIMIT 1`,
      )
      .all(Date.now())
      .map((row) => (row as { detail: string }).detail)
      .join('\n');

    expect(plan).toMatch(/USING INDEX sync_queue_(ready_idx|seq_uq)/);
    expect(plan).not.toMatch(/SCAN sync_queue\b(?! USING)/);
  });
});

describe('row sync metadata', () => {
  it('marks new rows PENDING until the sync engine acknowledges them', () => {
    t.db.insert(trips).values(tripFixture()).run();
    const row = t.db.select({ syncState: trips.syncState, serverUpdatedAt: trips.serverUpdatedAt }).from(trips).get();
    expect(row).toEqual({ syncState: 'PENDING', serverUpdatedAt: null });
  });

  it('supports the balance query shape used by settlements (sum of owed_base_minor per participant)', () => {
    seedTripWithTwoPeople();
    t.db
      .insert(expenses)
      .values(expenseFixture({ amountMinor: 1001, baseAmountMinor: 1001 }))
      .run();
    t.db
      .insert(expenseSplits)
      .values([
        splitFixture({ owedMinor: 501, owedBaseMinor: 501 }),
        splitFixture({ id: 'split-2', participantId: 'p-bob', owedMinor: 500, owedBaseMinor: 500 }),
      ])
      .run();

    const owed = t.db
      .select({ participantId: expenseSplits.participantId, total: sql<number>`sum(${expenseSplits.owedBaseMinor})` })
      .from(expenseSplits)
      .innerJoin(expenses, eq(expenses.id, expenseSplits.expenseId))
      .where(sql`${expenses.deletedAt} IS NULL`)
      .groupBy(expenseSplits.participantId)
      .orderBy(expenseSplits.participantId)
      .all();

    expect(owed).toEqual([
      { participantId: 'p-alice', total: 501 },
      { participantId: 'p-bob', total: 500 },
    ]);
  });
});
