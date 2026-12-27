# TripLedger: Architecture

> Offline-first group expense tracker for trips. Every write lands in SQLite first, the UI
> updates from the database with zero network latency, and a persistent outbox replicates
> changes whenever connectivity allows.

**Status:** Phases 1–5 done: architecture, schema and migrations; money and settlement domain; repositories,
outbox, sync worker, simulated server and live hooks; screens, Sync Inspector, deep links, haptics and polish; the sync server.
Known gaps are listed in §14.

---

## 1. Goals and non-goals

| Goals                                                          | Non-goals (for now)                                                        |
| -------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 100 % functional with no network: create, edit, delete, settle | Accounts with e-mail and password (devices are anonymous, §8)              |
| Optimistic UI driven by the local DB, not by request/response  | Field-level / CRDT merging (aggregate-level LWW is enough here)            |
| Reliable, ordered, idempotent replication with backoff         | Shipping to web (it runs there for development and demos only, see §11)    |
| Exact money maths: integer minor units, deterministic rounding | Background sync while the app is killed (BackgroundTask is a later add-on) |
| Every layer testable in Node without a device                  |                                                                            |

---

## 2. Layered architecture

```mermaid
flowchart TB
    subgraph Presentation["Presentation (React)"]
        Routes["src/app/*<br/>Expo Router routes (thin)"]
        FeatureUI["features/*/ui<br/>screen bodies & components"]
        SharedUI["shared/ui, shared/theme<br/>design system"]
    end

    subgraph Application["Application (hooks + client state)"]
        Hooks["features/*/hooks<br/>useDbQuery + commands"]
        Stores["Zustand stores<br/>sync status · demo settings · UI"]
    end

    subgraph Domain["Domain (pure TypeScript)"]
        DomainCode["features/*/domain<br/>split calculators · FX · Zod schemas"]
        Simplify["settlements/simplifyDebts.ts<br/>min cash flow"]
    end

    subgraph Data["Data & infrastructure"]
        Repos["features/*/data<br/>repositories"]
        Sync["core/sync<br/>outbox · worker · LWW merge · RemoteApi"]
        DB["core/db<br/>Drizzle schema · migrations · client"]
        Platform["core/platform<br/>ids · clock · network · haptics"]
    end

    SQLite[("expo-sqlite<br/>tripledger.db")]
    Remote[["RemoteApi<br/>SimulatedRemoteApi | HttpRemoteApi"]]

    Routes --> FeatureUI --> SharedUI
    FeatureUI --> Hooks
    Hooks --> Stores
    Hooks --> Repos
    Hooks --> DomainCode
    Repos --> DomainCode
    Repos --> DB
    Repos --> Sync
    Sync --> DB
    Sync --> Remote
    Repos --> Platform
    Sync --> Platform
    DB --> SQLite
```

### Dependency rules (enforced by ESLint, see `eslint.config.js`)

1. **Presentation never touches persistence.** `src/app/**`, `src/shared/ui/**` and
   `src/features/*/ui/**` may not import `expo-sqlite`, `drizzle-orm`, `@/core/db/{client,schema,migrations}`
   or any `features/*/data/*`. They talk to feature **hooks** only.
2. **Domain is pure.** `features/*/domain/**`, `settlements/simplifyDebts.ts` and `shared/lib/**` may not import
   React, React Native, Expo modules, Drizzle or `@/core/*`. Pure input → output, trivially unit-tested.
3. **Repositories are the only writers.** Every mutation goes through a repository method that
   wraps the entity write _and_ the outbox enqueue in one SQLite transaction.
4. **SQLite is the single source of truth for domain data.** Zustand holds _only_ ephemeral,
   non-domain state (connectivity, sync progress, demo knobs, open sheets). Never cache rows in Zustand.

---

## 3. Folder structure

```
tripledger/
├── ARCHITECTURE.md              ← you are here
├── CLAUDE.md / AGENTS.md        ← contributor & agent rules
├── drizzle.config.ts            ← drizzle-kit: dialect sqlite, driver expo
├── babel.config.js              ← inline-import for .sql migrations
├── metro.config.js              ← .sql as source, .wasm as asset, COOP/COEP headers for web
├── jest.config.js               ← projects: core (Node, *.test.ts) and ui (jest-expo/ios, *.test.tsx)
├── jest/                        ← sql-aware babel transformer, UI test setup (router/safe-area mocks)
├── server/                      ← the sync server: src/, migrations/, test/, Dockerfile (see server/README.md)
└── src/
    ├── app/                     ← Expo Router routes ONLY (thin: read params, compose feature UI)
    │   ├── _layout.tsx          ← providers, database gate, Stack + modal/sheet presentation
    │   ├── index.tsx            ← trip list
    │   ├── join.tsx             ← tripledger://join deep link
    │   ├── sync-inspector.tsx   ← form sheet
    │   └── trips/               ← new · [tripId]/index · [tripId]/expenses/{new,[expenseId]} · [tripId]/settle
    ├── bootstrap/               ← composition root: createAppServices, AppServicesProvider
    │   └── testing/             ← createTestServices (real graph on in-memory SQLite), renderWithServices
    ├── core/
    │   ├── db/
    │   │   ├── enums.ts         ← closed value sets shared by SQL CHECKs, Zod and UI
    │   │   ├── schema.ts        ← Drizzle tables, indexes, constraints, relations
    │   │   ├── types.ts         ← AppDatabase: driver-agnostic sync DB contract
    │   │   ├── client.ts        ← expo-sqlite connection (WAL, FKs, change listener)
    │   │   ├── database-gate.tsx← runs migrations before first render
    │   │   ├── migrations/      ← generated, versioned, committed
    │   │   └── testing/         ← better-sqlite3 test DB + fixtures (Node only)
    │   ├── sync/                ← outbox, worker, LWW, server rules, RemoteApi: HTTP client and simulator
    │   └── platform/            ← (Phase 3) id generator, monotonic clock, NetInfo, haptics adapters
    ├── features/
    │   ├── trips/               ← trips + participants   {domain,data,hooks,ui}
    │   ├── expenses/            ← expenses + splits + FX {domain,data,hooks,ui}
    │   ├── settlements/         ← balances, simplifyDebts.ts, settle-up {domain,hooks,ui}
    │   ├── invites/             ← deep-link parsing & join flow {domain,data,hooks,ui}
    │   └── sync-inspector/      ← demo-mode drawer {hooks,ui}
    ├── shared/
    │   ├── theme/               ← design tokens, light/dark palettes, per-trip skies, useTheme
    │   ├── ui/                  ← generic components (buttons, fields, skeletons, FormScreen, RouteError…)
    │   └── lib/                 ← pure helpers (money formatting, dates)
    └── types/                   ← ambient declarations (*.sql)
```

Each feature slice has the same internal layout: `domain/` (pure) → `data/` (repositories) →
`hooks/` (React bridge) → `ui/` (components). A feature's public surface is its hooks and UI.
Hooks re-export the domain types their callers need (`TripSummary`, `ExpenseListItem`, `OutboxEntry`…),
so UI files never import a `data/` module even for a type. Feature UIs do not import each other:
routes compose them (the trip dashboard renders the expense list, the balances panel and the people
panel with an `InviteButton` passed in through a render prop).

---

## 4. Data model

```mermaid
erDiagram
    trips ||--o{ participants : has
    trips ||--o{ expenses : has
    participants ||--o{ expenses : "pays (payer_id)"
    expenses ||--|{ expense_splits : "split into"
    participants ||--o{ expense_splits : owes

    trips {
        text id PK "UUIDv4 (client)"
        text name
        text base_currency "ISO-4217"
        int updated_at "LWW clock"
        int deleted_at "tombstone"
        text origin_device_id "LWW tie-break"
        text sync_state "PENDING | SYNCED"
    }
    participants {
        text id PK
        text trip_id FK
        text display_name "unique per trip: app-level (ADR-013)"
        text kind "SELF | LOCAL | INVITED"
        text remote_user_ref
    }
    expenses {
        text id PK
        text trip_id FK
        text payer_id FK
        text kind "EXPENSE | SETTLEMENT"
        int amount_minor "expense currency"
        text currency
        text fx_rate "decimal string"
        text fx_rate_source "IDENTITY | CACHED | MANUAL"
        int base_amount_minor "frozen conversion"
        text split_mode "EQUAL | EXACT | PERCENTAGE"
        text occurred_on "YYYY-MM-DD"
    }
    expense_splits {
        text id PK
        text expense_id FK "ON DELETE CASCADE"
        text participant_id FK
        int input_value "bps | minor | null"
        int owed_minor
        int owed_base_minor "source of truth for balances"
    }
    sync_queue {
        text id PK "idempotency key"
        int seq "flush order (unique)"
        text entity_type "TRIP | PARTICIPANT | EXPENSE"
        text entity_id
        text operation "CREATE | UPDATE | DELETE"
        text payload "JSON snapshot"
        int client_timestamp
        int retry_count
        text status "PENDING | IN_FLIGHT | FAILED"
        int next_attempt_at "backoff"
    }
    exchange_rates {
        text base_currency PK
        text quote_currency PK
        text rate
        int fetched_at
        text origin "BUNDLED | REMOTE"
    }
    app_meta {
        text key PK
        text value
    }
```

### Modelling decisions

- **Money = INTEGER minor units.** `€10.00` is `1000`. Floats never touch a balance.
  Currency exponents (JPY = 0, EUR = 2, …) live in the domain layer.
- **FX rate = decimal TEXT** (`"38.4521"`), parsed into exact integer arithmetic. The converted
  `base_amount_minor` is **frozen at write time**, so refreshing the rate cache never silently
  changes historical balances. `fx_rate_source` records whether the rate came from the cache
  or was typed in manually while offline.
- **Splits store both currencies.** `owed_minor` (expense currency, what the user typed) and
  `owed_base_minor` (trip currency, what balances use). The domain layer allocates both with the
  same deterministic largest-remainder method, so both columns sum _exactly_ to their totals.
- **Settlements are ledger entries** (`expenses.kind = 'SETTLEMENT'`): "Alice paid Bob €10" is
  payer = Alice, single split owed by Bob. Same balance maths, no special cases; excluded from spend stats.
- **Soft deletes** (`deleted_at`) on every synced aggregate root, so deletions replicate.
- **Calendar dates as `YYYY-MM-DD`**: an expense happens on a day in the traveller's local
  calendar, not at a UTC instant that might shift across a date line.

### Integrity in the storage layer

Constraints live in SQLite, not just in TypeScript:

| Kind                                                          | Examples                                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Foreign keys (`PRAGMA foreign_keys = ON` on every connection) | splits → expenses `CASCADE`; splits/expenses → participants `RESTRICT`                                                                           |
| Enum `CHECK … IN (…)`                                         | every `text({ enum })` column is mirrored in SQL                                                                                                 |
| Value `CHECK`s                                                | `amount_minor > 0`, currency `GLOB '[A-Z][A-Z][A-Z]'`, `IDENTITY ⇒ fx_rate = '1'`, date shape, `updated_at >= created_at`, `json_valid(payload)` |
| Lookup index                                                  | `(trip_id, lower(display_name))`; uniqueness is checked by repositories, not SQL (ADR-013)                                                       |
| Unique                                                        | one split per `(expense_id, participant_id)`; `sync_queue.seq`                                                                                   |

Cross-row invariants that SQLite cannot express (`SUM(splits) = amount`, percentages sum to
10 000 bps) are enforced by the domain calculators and re-asserted in repository tests.

### Migrations

`drizzle-kit generate` emits versioned SQL files plus `migrations.js`, which Babel inlines
into the bundle. On launch, `DatabaseGate` runs `useMigrations` while the native splash stays up.
Drizzle records applied versions in `__drizzle_migrations`, so this is a no-op after the first
launch following an update. A failed migration renders a fatal error screen instead of
letting screens run against an unknown schema.

The **same migration files** are applied to an in-memory better-sqlite3 database in Jest
(`createTestDatabase()`), and a test asserts the shipped `migrations.js` bundle matches the
SQL files on disk.

---

## 5. Domain: money, splits, FX and settlements

All of this is pure TypeScript (`shared/lib/money`, `features/expenses/domain`,
`features/settlements`), with no React, I/O or floats in any balance path.

### Money primitives (`shared/lib/money`)

| Module           | Responsibility                                                                  |
| ---------------- | ------------------------------------------------------------------------------- |
| `currencies.ts`  | Supported ISO-4217 codes + minor-unit exponents (EUR 2, JPY 0, KWD 3)           |
| `decimal.ts`     | Exact BigInt decimals for FX rates; `divRoundHalfUp` (half away from zero)      |
| `allocate.ts`    | Largest-remainder allocation: integer parts that sum _exactly_ to the total     |
| `convert.ts`     | `amount · rate · 10^(exp_to − exp_from)`, rounded once, half-up                 |
| `money-input.ts` | Parses what users type (`"12,50"`, `"1.234,56"`, `"1'234.50"`) into minor units |
| `format.ts`      | Display via cached `Intl.NumberFormat`                                          |

### Splits: deterministic and exact

```
€10.00 split 3 ways   →  allocate(1000, [1,1,1], priority)  →  334 / 333 / 333
```

- Participants are processed in **sorted-id order**; who gets a leftover cent is decided by a
  rotation of that order seeded by `fnv1a32(expenseId)`. The same expense always yields the
  same split on every device, but across a trip the extra cents spread fairly instead of
  always landing on the same person (tested over 300 expenses).
- **EXACT** shares must sum to the amount; **PERCENTAGE** shares are integer basis points that must
  sum to 10 000. Mismatches return typed errors with the remaining amount, so the form can say
  "€5.00 left to assign" or "0.01 % missing".
- **Base currency:** the expense amount is converted _once_; the converted total is then allocated
  using the original shares as weights. Converting each share separately could drift by a cent
  per person; this way both `owed_minor` and `owed_base_minor` columns sum exactly.

### FX rate resolution

`resolveRate` picks, in order: **identity** (same currency) → **manual override** (typed by the
user, e.g. offline with an empty cache) → **direct** cached quote → **inverse** quote →
**cross rate** through a pivot currency (freshest pivot wins, ties alphabetical). Derived rates
are computed at 10 decimal places and flagged `isStale` when older than 24 h, so the UI can warn.
No rate available returns `RATE_UNAVAILABLE`, and the form then asks for a manual rate.

`prepareExpense(raw, context)` is the single path from user input to a storable aggregate:
Zod shape validation → participant membership → FX → conversion → splits → base splits →
settlement shape rules. Zod owns _shape_; the calculators own _money rules_.

**Editing keeps the frozen rate.** When an existing expense is saved again in the same currency and
without a manual rate, `prepareExpense` reuses the rate stored on the expense (`frozenRate` in the
context) instead of resolving a fresh one. Otherwise, fixing a typo in a description a week later
would silently re-price the expense and move every balance. Changing the currency or typing a manual
rate resolves a new rate as usual.

The form itself is modelled in `expenses/domain/expense-draft.ts`: a draft of raw text fields,
`evaluateDraft` (draft → `ExpenseInput` → `prepareExpense`), and a mapping from every validation
issue to the field that caused it, with messages such as "€5.00 left to assign" or "0.5% over 100%".
The hook only holds the draft in state, so all of this is tested in Node.

### Merging duplicate people

Two offline phones can both add "Dana" (ADR 013). The people panel finds names that differ only
in case and spacing (`trips/domain/duplicates.ts`) and offers **Merge**. `mergeParticipants`
rewrites every active entry that mentions the duplicate (`expenses/domain/merge-participant.ts`):
the payer moves over, two shares of one entry are added up (an equal split that now has a
double share becomes exact amounts, same cents), and a repayment between the two is dropped,
since it moved money inside one person. The kept person's balance is exactly the sum of both,
everyone else's is unchanged (property-tested), and every touched expense plus the removed
participant are queued in the same transaction, so the merge replicates like any edit. The kept
one is this device's own participant if it is involved, otherwise the first added.

### Balances and debt simplification

`computeBalances` sums `paid − owed` per participant in base minor units and **throws** on a
corrupt entry (splits ≠ amount) rather than silently computing wrong balances. Σ net = 0 always.

`simplifyDebts` (`features/settlements/simplifyDebts.ts`):

1. **Exact zero-sum partition** (k ≤ 16 non-zero balances): the minimum number of transfers is
   k − m, where m is the maximum number of disjoint zero-sum groups. A subset DP finds m in
   O(2^k · k), instant at trip scale.
2. **Greedy minimum cash flow** inside each group: largest debtor pays largest creditor
   (heaps, ties by id), at most s − 1 transfers per group of size s.

Plain greedy alone is _not_ optimal: `[+7, +10, −6, −4, −7]` takes 4 greedy transfers versus 3
optimal (`{+7, −7}`, `{+10, −6, −4}`). Above 16 people it falls back to pure greedy (still ≤ k − 1).
Property tests check optimality against an independent brute-force solver for up to 8 people.

---

## 6. Offline-first write path

Every mutation follows the same path. There is no network call on the write path.

```mermaid
sequenceDiagram
    autonumber
    actor U as User
    participant UI as Screen
    participant H as Feature hook
    participant D as Domain
    participant R as Repository
    participant DB as SQLite
    participant LQ as useDbQuery
    participant W as Sync worker

    U->>UI: Save expense
    UI->>H: addExpense(form)
    H->>D: validate (Zod) + compute splits (exact, deterministic)
    D-->>H: ExpenseAggregate
    H->>R: create(aggregate)
    rect rgb(235, 245, 255)
        note over R,DB: ONE transaction: all or nothing
        R->>DB: INSERT expenses (+ expense_splits), sync_state = PENDING
        R->>DB: compact or INSERT sync_queue (payload = full snapshot)
    end
    DB-->>LQ: change event → ChangeSource (batched per tick)
    LQ-->>UI: re-render: new row + "pending" badge (≈ 1 frame)
    H-->>U: haptic success
    R-)W: notify (debounced)
    note over W: flushes later, only if online
```

Because the UI re-renders from the **database**, not from the hook's return value, an "optimistic
update" can never disagree with what is stored. There is nothing to roll back on the client.
The local write _is_ the commit. The server can still overrule it later via LWW (§8).

### Clock

The repository stamps `updated_at` with a **monotonic** local clock:
`next = max(Date.now(), lastIssued + 1)`, persisted in `app_meta`. This guarantees each edit on
a device strictly supersedes the previous one even if the wall clock steps backwards, which is
also what the `updated_at >= created_at` CHECK assumes.

---

## 7. The persistent outbox (`sync_queue`)

The outbox is **state-based**: each entry carries a full snapshot of the aggregate (an expense
_with_ its splits), not a diff. Snapshots are idempotent and order-insensitive under LWW, which
makes retries, duplicates and compaction safe.

### Entry lifecycle

```mermaid
stateDiagram-v2
    [*] --> PENDING: repository enqueues<br/>(same tx as entity write)
    PENDING --> IN_FLIGHT: worker picks next ready entry<br/>(status=PENDING, next_attempt_at ≤ now, lowest seq)
    IN_FLIGHT --> [*]: ack APPLIED / DUPLICATE / STALE<br/>(delete entry; row → SYNCED)
    IN_FLIGHT --> PENDING: retryable error<br/>retry_count++, next_attempt_at = now + backoff
    IN_FLIGHT --> FAILED: permanent error (4xx)<br/>or retry_count ≥ MAX_RETRIES
    FAILED --> PENDING: "Retry" in Sync Inspector
    FAILED --> [*]: "Discard" in Sync Inspector<br/>(server copy restored, or deleted if never received)
    IN_FLIGHT --> PENDING: app killed mid-flight<br/>(reset on startup; idempotency key makes resend safe)
```

### Discard

A `FAILED` entry will never be accepted as it is (a permanent rejection, or a server that
kept failing). "Retry" sends it again; **"Discard"** (`SyncEngine.discardFailed`,
`core/sync/discard.ts`) throws away this device's unsynced changes to that entity and falls
back to the server's truth, which it fetches with `RemoteApi.fetchEntity`:

| Server has the entity | Result                                                                                                                                                                                                                                  |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| yes                   | **RESTORED:** every queued version is dropped and the server's copy is written over the row (no LWW: discarding means the local version loses).                                                                                         |
| no                    | **REMOVED:** the row is deleted locally. A trip takes its participants and expenses along (the server rejects children of a trip it does not know, so none can be on it). A participant still used by an expense is refused (`IN_USE`). |

Both happen in one transaction, so the `PENDING` ⇔ outbox invariant holds. Discard needs the
server (`OFFLINE` otherwise) and runs **exclusively with sync**: it waits for a run in progress,
and a sync requested meanwhile starts after it. Without that, a pull could adopt a newer version
from another device between the fetch and the write, and the discard would overwrite it with
the stale copy, behind the pull cursor, where it would never be corrected. A test reproduces
exactly this interleaving and fails if the gate is removed.

### Compaction on enqueue

Done in the same transaction as the entity write, and only against an existing **PENDING**
entry for the same entity. `IN_FLIGHT`/`FAILED` entries are never mutated; a new entry is appended instead.

| Existing PENDING | New op | Result                                                                  |
| ---------------- | ------ | ----------------------------------------------------------------------- |
| CREATE           | UPDATE | one CREATE with the new snapshot                                        |
| CREATE           | DELETE | both dropped (the server never saw it); row stays tombstoned & `SYNCED` |
| UPDATE           | UPDATE | one UPDATE with the new snapshot                                        |
| UPDATE           | DELETE | one DELETE                                                              |

Editing an expense ten times offline therefore costs one request, not ten.

### Ordering and idempotency

- Entries flush strictly in `seq` order, so a trip's CREATE always precedes its participants', which
  precedes their expenses'.
- On a **retryable** error the flush stops (preserving causal order) and resumes after backoff.
- `sync_queue.id` is the **idempotency key**. The server records processed keys; a replay (e.g.
  the ack was lost when the app was killed) returns `DUPLICATE` with the canonical state.

---

## 8. Sync worker and conflict resolution

### Triggers

```
NetInfo: offline → online ─┐
AppState: background → active ─┤
Local write (debounced 300 ms) ─┼──► requestSync() ──► single-flight ──► runOnce()
"Sync now" (Inspector) ─┤        (a request during a run sets `rerun`)
Backoff timer (earliest next_attempt_at) ─┘
```

Effective connectivity = `NetInfo.isConnected && isInternetReachable !== false && !simulateOffline`.

**Single-flight.** `requestSync()` returns the in-progress run's promise and sets a `rerun` flag;
the loop repeats once more when the flag is set. The loop is started in a microtask
(`Promise.resolve().then(loop)`) and _then_ assigned to `running`: a `requestSync()` fired
synchronously from inside the first `await` (e.g. by a write the run itself triggered) would
otherwise see `running === null` and start a second, concurrent flush. That bug pushed a child
entity before its parent; a regression test reproduces it.

**Startup recovery.** `recover()` resets `IN_FLIGHT` entries to `PENDING` (the app died
mid-request). Resending is safe because the entry id is the idempotency key.

### Flush loop

```mermaid
sequenceDiagram
    autonumber
    participant W as Worker
    participant DB as SQLite
    participant API as RemoteApi
    loop while a ready entry exists
        W->>DB: mark next PENDING entry IN_FLIGHT
        W->>API: push({ idempotencyKey, entity, op, snapshot, clientTimestamp, deviceId })
        alt APPLIED / DUPLICATE
            API-->>W: canonical snapshot + serverUpdatedAt
            W->>DB: tx: delete entry, row.sync_state = SYNCED, server_updated_at = …
        else STALE (server holds a newer version)
            API-->>W: winning snapshot
            W->>DB: tx: overwrite local row, drop entry, SYNCED
        else retryable (network, timeout, 5xx, 429)
            W->>DB: PENDING, retry_count++, next_attempt_at = now + backoff
            note over W: stop: preserve order
        else permanent (validation, 4xx)
            W->>DB: FAILED, last_error
        end
    end
    loop while hasMore
        W->>API: pull(app_meta.pull_cursor, pageSize = 200)
        API-->>W: changed snapshots + next cursor
        W->>DB: tx: LWW-merge each snapshot, store cursor
    end
    W->>API: fetchRates() if the cache is older than 6 h
    W-)W: haptic (if anything was pushed) + status "Synced"
```

**Backoff:** `delay = min(1 s · 2^retry_count, 60 s) · jitter(0.5–1.0)`. After `MAX_RETRIES = 8`
the entry is parked as `FAILED` and surfaced in the Sync Inspector. A failed pull also schedules
a retry. Permanent rejections are `INVALID_PAYLOAD` (also raised locally when a stored payload no
longer parses) and `MISSING_PARENT` (the parent's own push was rejected, so the child cascades).

**Acknowledging a push.** The server may return a canonical version that differs from what was
sent, e.g. a timestamp clamped for clock skew. If the local row is unchanged since the snapshot
was taken, the client adopts the canonical copy unconditionally (`acknowledgePush`). Running it
through LWW instead would let the skewed local timestamp beat the server's clamped one, and the
two replicas would never converge. If the row was edited in the meantime, normal LWW applies and
the newer edit is pushed next.

### Last-Write-Wins

Resolution is per **aggregate** (an expense and its splits win or lose together, so a split
set can never be half-merged into something that no longer sums to the total).

```
key(v)        = (v.updated_at, v.origin_device_id)          // lexicographic
merge(a, b)   =
  if a.deleted_at or b.deleted_at → the tombstoned version   // delete wins: tombstones are sticky
  else                            → max(a, b) by key          // device id breaks exact ties
```

The **same pure `merge`** runs on the server when a push arrives and on the client when a pull
arrives, so all replicas converge regardless of arrival order. Properties covered by unit tests
(`lww.test.ts`, seeded property tests): commutative, associative, idempotent.

Merging a pulled snapshot into a row that has a pending local edit:

```mermaid
flowchart LR
    A[Remote snapshot arrives] --> B{local row exists?}
    B -- no --> C[insert, SYNCED]
    B -- yes --> D{"merge(local, remote) == remote?"}
    D -- yes --> E["overwrite local, drop PENDING outbox entries<br/>for this entity with key ≤ remote, SYNCED"]
    D -- no --> F["keep local; its PENDING entry will push<br/>and the server will accept it"]
```

**Clock skew.** LWW on client timestamps trusts device clocks. Mitigations: the monotonic local
clock (§6); the server clamps timestamps more than 5 min in the future to its own time and
returns the canonical version. Upgrade path: a Hybrid Logical Clock, which fits the
existing `(updated_at, origin_device_id)` key unchanged.

### `RemoteApi`: one contract, two servers

```ts
interface RemoteApi {
  connect(): Promise<string>; // introduces the device, returns the server's identity
  joinTrip(tripId: string): Promise<boolean>; // access to a trip from an invite link
  push(mutation: OutboundMutation): Promise<PushResult>; // APPLIED | DUPLICATE | STALE | REJECTED
  pull(cursor: string | null, limit: number): Promise<PullResult>; // { changes, cursor, hasMore }
  fetchEntity(type: SyncEntityType, id: string): Promise<RemoteChange | null>; // for "Discard"
  fetchRates(): Promise<readonly RemoteRate[]>;
}
// Transient failures throw RemoteUnavailableError(OFFLINE | TIMEOUT | SERVER_ERROR | RATE_LIMITED).
```

`SimulatedRemoteApi` makes the app fully standalone. It is a real server implementation
running in-process against a **separate SQLite file** (`tripledger-remote-sim.db`): its own
entity store, processed-idempotency-key table and change cursor, using the same `merge`. Demo knobs:

| Knob                       | Effect                                                                    |
| -------------------------- | ------------------------------------------------------------------------- |
| Simulate offline           | every call throws a network error, independent of NetInfo                 |
| Latency                    | artificial delay per call (0–3 s)                                         |
| Failure rate               | % of calls failing with a retryable 503                                   |
| "Edit from another device" | writes a newer remote version of an entity, then pull shows LWW in action |

`HttpRemoteApi` speaks the same contract to the server in `server/`. `EXPO_PUBLIC_API_URL` picks one of
the two in the composition root; nothing else in the app knows which one it talks to. The rules both
servers apply (LWW, parents, clock skew, delivery order) live in `core/sync/server-rules.ts` and
`lww.ts`, and `server/test/contract.test.ts` runs one specification against both.

**A new server gets everything.** `sync_state = 'SYNCED'` and the pull cursor are promises about one
particular database. `connect()` returns that database's identity; when it differs from the remembered one
(demo mode was switched to a real server, or the server lost its data), `attachToServer` forgets the
cursor and rebuilds the outbox from the local rows, parents first.

**Pages can be applied on their own.** The feed is ordered by each entity's latest change, so a trip
renamed after its people were added comes after them, and the client's foreign keys would reject the
people. The simulator therefore adds parents a page is missing; the real server never cuts a trip in two.

**Live updates.** While online, `LiveConnection` holds a WebSocket on which the server says only
"something changed"; the client then runs a normal sync. Losing the socket costs freshness, never data.

---

## 9. Reactivity and client state

- **Domain data → `useDbQuery(changes, read, tables, queryKey)`.** The expo-sqlite change listener
  (`enableChangeListener: true`) feeds a `ChangeSource` that batches row events per tick and keeps a
  version counter per table. The hook reads that version through `useSyncExternalStore` and re-runs the
  synchronous read when the version or `queryKey` changes. Writes by the UI _and_ by the sync worker
  re-render subscribed screens automatically, and the first render already has data.
  Drizzle's `useLiveQuery` was not used: it only watches a query's main table, so joins and derived
  data (balances read `participants`, `expenses` and `expense_splits`) would go stale (ADR-014).
- **Derived data** (balances, simplified debts) is computed by pure domain functions over
  live-query results, memoised per render. No denormalised balance tables to keep consistent.
- **Zustand** stores only ephemeral state:
  `syncStatusStore` (connectivity, `isSyncing`, `lastReport`, `lastSyncedAt`, `lastError`),
  `demoSettingsStore` (simulator knobs, persisted to `app_meta`), and UI state.
  Pending count comes from a live `count(*)` over `sync_queue`, not from a counter that could drift.
- **Header badge** (`deriveSyncBadge`, pure): `Offline` if not connected, else `N Failed` (warning) if any
  entry is parked, else `Syncing…` during a run, else `N Pending` if the outbox is non-empty, else `Synced`.
- **The simulated server** lives in another database file, so it exposes its own
  `subscribe` / `getEntitiesSnapshot` pair for `useSyncExternalStore` (cached until it changes).

---

## 10. Deep linking

Scheme `tripledger://` (set in `app.json`). `tripledger://join?tripId=<uuid>&name=<display name>`
maps to the `src/app/join.tsx` route, which renders `features/invites/ui/join-screen.tsx`.
`InviteButton` on the trip dashboard builds the link with `Linking.createURL` and opens the share sheet.

1. **Parse at the boundary.** `parseJoinParams` validates with Zod: `tripId` is a UUID and `name`
   follows the participant-name rules (trimmed, 1–40 chars). Repeated query params take the first value.
   Anything else shows "Invite link not valid" and writes nothing.
2. **One write, then pure derivation.** The screen's effect runs exactly one command:
   - **trip is local:** `joinTrip` reuses the active participant with the same name (case-insensitive)
     or adds one with `kind = INVITED`, so opening the same link twice is a no-op;
   - **trip is not local:** `savePendingInvite` stores `{tripId, name, savedAt}` in `app_meta`
     (`invites.pending`, deduplicated by trip and normalised name) and calls `requestSync()`.

   After that, the screen never tracks progress in component state. `deriveJoinStatus` computes it
   from the database and the sync status: `JOINED` (member of a local trip; the route redirects to
   the trip), `WAITING_FOR_NETWORK`, `WAITING_FOR_SYNC`, or `NOT_FOUND` (a full sync finished after
   the invite was saved and the trip still is not here). The user can retry or cancel.

3. **Completion happens outside the screen.** `createAppServices` runs `resolvePendingInvites` on
   start and after every sync that pulled rows. It joins each invite whose trip has arrived and
   fires a success haptic. An invite that cannot ever succeed (for example, an invalid name) is
   dropped instead of being retried forever. The user can leave the join screen, go offline or
   restart the app: the invite still completes.

Before each pull the engine asks the server for access to the trips of pending invites (`joinTrip`).
A trip id is a random UUID that is never listed anywhere, so knowing it _is_ the permission. That keeps
the invite link creatable offline, before the server has even heard of the trip.

**Who is "me"?** `kind = 'SELF'` is replicated and marks the trip's creator on every phone. The person
holding _this_ phone is noted locally (`trips.own_participants` in `app_meta`) when they create or join the
trip, and exposed as `isSelf`.

A Node test drives two devices against one simulated server: device A creates a trip, device B
opens the link offline, comes back online, pulls, and both converge on the same participant list.

---

## 11. Resilience and UX contracts

- **Startup:** native splash, then `DatabaseGate` (migrations; a failed migration shows a fatal
  screen), then the router. On web the gate first awaits `openDatabaseAsync` under `Suspense`,
  because the synchronous expo-sqlite API only works after the web worker has loaded.
- **Error boundaries:** every route exports `{ RouteError as ErrorBoundary }`. It shows the
  error's message and a "Try again" button that calls Expo Router's `retry`. Hooks throw read errors
  instead of returning them, so a broken query lands in the boundary rather than an empty list.
- **Skeletons, not spinners:** reads are synchronous, so there is no loading state to show.
  `useDeferredReady()` (`useDeferredValue(true, false)`) renders a skeleton for the first paint
  of heavy lists and lets React fill in the real rows in a lower-priority render. Skeleton pulses
  stop when the OS asks for reduced motion.
- **Empty states with a primary action:** "No trips yet" offers "New trip"; "No expenses yet" sits
  above the "Add expense" button; balances explain that they appear after the first expense.
- **Haptics** (`HapticsPort`; tests record the calls): success on expense saved, edited or deleted,
  settlement recorded, a sync that pushed changes, and an invite resolved; warning when a form is
  submitted with errors or a write is refused; selection for lighter actions (trip edits, share, demo toggles).
- **Forms:** `FormScreen` wraps `KeyboardAvoidingView` (offset by the header height from
  `HeaderHeightContext`), a scrolling body with `keyboardShouldPersistTaps`, and a footer that
  sits above the home indicator via safe-area insets. Field errors appear after the first submit,
  except the live split and manual-rate guidance, which update as the user types.
- **Accessibility:** inputs are labelled (per-person shares are "Alice's share", not "Alice"),
  section titles are uppercased with `textTransform` so screen readers read words rather than
  letters, buttons and fields are 48 pt tall, and smaller chips and buttons extend their touch area with `hitSlop`.
- **Time in the UI** comes from the injected clock (`services.now`), so countdowns ("retry in 3 s")
  and default dates are the same clock the sync engine uses, and tests control both.
- **Confirmations** go through `confirmAction` (`shared/ui/confirm-action.ts`): `Alert` on native,
  `window.confirm` on web, where react-native-web's `Alert.alert` does nothing (deleting a trip
  silently did nothing there before).
- **Web (development and demos):** Metro resolves `.wasm` and serves
  `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless`,
  which wa-sqlite's `SharedArrayBuffer` needs. A production web deploy would need the same headers
  from its host.

---

### Visual language

Graphite panels and compact graphite controls over soft dusk gradients (see `docs/screenshots`).
All values are tokens in `shared/theme/tokens.ts`; components never hard-code a colour.

- **Every trip has its own sky.** `skyFor(tripId)` picks one of six dusk gradients with a stable
  hash, so a trip looks the same in the list, on its dashboard and on every device. The sky
  stands in for a cover photo; avatars use the same gradients, seeded by participant id.
- **Text on a sky is white, and stays readable.** Each sky carries a violet scrim that darkens
  towards the bottom, where text sits. `sky.test.ts` computes WCAG contrast for every sky at
  every height text can occupy and fails below 4.5:1, so a palette tweak cannot quietly break it.
- **One bold element per screen:** the trip's balance in large tabular figures on its sky.
  Everything else is quiet: sentence-case section titles, no borders, rows as soft panels.
- **Controls** are graphite in both modes (`control`), with bold labels. The chosen chip or tab
  uses `selected`, which inverts in dark mode, because graphite on graphite was invisible.
- **The most common action is a composer bar** ("Add an expense…") at the bottom of the trip,
  like a comment field. A coral dot means "not synced yet" wherever it appears.
- **Type:** Mulish (400/600/700/800) loaded under one family name; **icons:** `expo-symbols`
  (SF Symbols on iOS, Material Symbols on Android and web) behind one semantic `Icon` name.

---

## 12. Testing strategy

| Layer               | Tool                                                                 | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain              | Jest (Node)                                                          | **done:** allocation & rounding (€10.00 / 3, 1 ¢ / 3), FX direct/inverse/cross/stale, JPY/KWD exponents, input parsing, Zod validation, `simplifyDebts` (chains, cycles, stars, greedy counterexample, brute-force optimality), end-to-end multi-currency trip settling to zero, LWW `pickWinner` properties, merging a participant preserves every balance, duplicate detection, white text over every sky meets WCAG AA. Seeded property tests (replayable).                                                                                                                               |
| Schema              | Jest + better-sqlite3                                                | **done:** migrations apply/idempotent, bundle matches disk, every FK/CHECK/unique constraint, index usage for the worker query                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Repositories & sync | Jest + better-sqlite3 + `SimulatedRemoteApi` + manual clock & timers | **done:** tx atomicity and rollback, the `PENDING` ⇔ outbox invariant, compaction, offline queueing in FIFO order, rerun during a run, paged pull, rate refresh, backoff 1 s/2 s/4 s, `FAILED` after `MAX_RETRIES` and manual retry, exactly-once after a crash (DUPLICATE), corrupt payload, `MISSING_PARENT` cascade, STALE adoption, local wins, delete wins, clock-skew clamp, two-device convergence, change batching, discard (restore, cascade delete, `IN_USE`, offline, the sync interleaving), merging duplicates across two devices                                               |
| UI                  | jest-expo (iOS preset) + RNTL v14 + `createTestServices`             | **done:** add expense (equal split), field errors, live exact-split guidance, cached and manual FX rate, trip list skeleton/empty/live totals, create trip with companions, suggested transfers and recording one, inspector offline queue, raw payload and backoff, tampered and offline join links, discarding a failed change (offline refusal, then success), route error boundary. The real repositories and sync engine run on in-memory SQLite; only the router, safe area and linking are mocked. The offline join completing after a pull is a Node test of the invites repository. |
| Server              | Jest + PGlite, in CI also PostgreSQL 17                              | **done:** one contract for simulator and server; two app clients over real HTTP (invite, offline conflicts, leaving demo mode, wiped server, live nudges); access control, malformed input, rate limits, 60 concurrent writers with a reader that must not miss anything                                                                                                                                                                                                                                                                                                                     |
| Web smoke           | Playwright against `expo start --web` (manual, not in `verify`)      | full journey in light and dark mode with no console errors; deep link join, repeat and tampered link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

Repositories are written against `AppDatabase`, a `BaseSQLiteDatabase<'sync', …>` contract that
both `drizzle-orm/expo-sqlite` and `drizzle-orm/better-sqlite3` satisfy (checked at compile time
in `client.ts`), so the code under test is the code that ships.

---

## 13. Decision log (ADRs)

| #   | Decision                                                                            | Why                                                                                                          | Trade-off                                                                      |
| --- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| 001 | Client-generated UUIDv4 ids (`expo-crypto`)                                         | create offline with no id remapping                                                                          | 36-byte text keys                                                              |
| 002 | Integer minor units, FX as decimal text, frozen base amount                         | exact, reproducible balances                                                                                 | conversion logic in the domain layer                                           |
| 003 | State-based outbox (full snapshots)                                                 | idempotent, compactable, order-tolerant                                                                      | larger payloads than diffs                                                     |
| 004 | Aggregate-level LWW, sticky tombstones, device-id tie-break                         | simple, deterministic convergence                                                                            | concurrent edits to different fields of one expense: last one wins whole       |
| 005 | Synchronous expo-sqlite driver behind `AppDatabase`                                 | same repositories run in Node tests                                                                          | sync calls on the JS thread; fine for trip-scale data                          |
| 006 | Denormalised `sync_state` on rows                                                   | O(1) "pending" badge per row in live queries                                                                 | invariant maintained by repositories (same tx)                                 |
| 007 | StyleSheet design tokens over NativeWind                                            | zero build config, fully typed tokens, no runtime class parsing                                              | more verbose styles                                                            |
| 008 | SQLite as single source of truth; Zustand only for ephemeral state                  | no cache invalidation, worker writes show up for free                                                        | live queries must stay cheap (indexed)                                         |
| 009 | Settlements stored as `kind = 'SETTLEMENT'` ledger entries                          | one balance formula, settlements sync like anything else                                                     | feed/stats must filter by kind                                                 |
| 010 | Exact zero-sum partition (k ≤ 16) + greedy min-cash-flow                            | provably minimal transfers at trip scale, deterministic                                                      | O(2^k·k) step; pure greedy (≤ k − 1, not always minimal) beyond 16 people      |
| 011 | Leftover cents rotated by a hash of the expense id                                  | deterministic across devices _and_ fair across a trip                                                        | splits are not "first person pays the extra cent", which is simpler to explain |
| 012 | Half-up rounding, applied once per conversion                                       | matches receipts; one rounding step per expense                                                              | –                                                                              |
| 013 | Participant names unique per trip at app level, not via a unique index              | two offline devices adding "Alice" must both replicate; a SQL constraint would wedge the outbox              | duplicates are possible after a merge; the people panel offers to merge them   |
| 014 | Own `useDbQuery` + `ChangeSource` instead of Drizzle `useLiveQuery`                 | correct invalidation for joins and derived data; one batched re-read per tick                                | callers must list every table they read                                        |
| 015 | Adopt the server's canonical copy on ack when the row is unchanged                  | clamped timestamps must win, or replicas never converge                                                      | an extra row write per ack                                                     |
| 016 | Composition root in `src/bootstrap`, services through React context                 | one place wires platform, DB, sync and stores; tests build the same graph with fakes                         | context lookup per hook                                                        |
| 017 | Editing an expense keeps its frozen FX rate (same currency, no manual)              | balances must not move when someone fixes a description                                                      | to re-price, the user changes the currency or types a rate                     |
| 018 | Join status derived from data, with one effect write                                | survives navigation and restarts; no state machine in components                                             | the screen needs the sync status as well as the DB                             |
| 019 | Pending invites stored in `app_meta`, resolved after each pull                      | an offline join completes later without the screen open                                                      | a key-value JSON list instead of a table (fine at this size)                   |
| 020 | UI time from the injected clock (`services.now`)                                    | countdowns agree with the sync engine; deterministic tests                                                   | components cannot call `Date.now()` directly                                   |
| 021 | Deferred-render skeletons instead of loading flags                                  | reads are synchronous; the skeleton only covers the first heavy paint                                        | the skeleton shows for one frame, not while data loads                         |
| 022 | Routes compose feature UIs; features never import each other's UI                   | features stay independent; the dashboard is the only place they meet                                         | a few render props (`renderAction`) instead of direct imports                  |
| 023 | Trip companions created in the same transaction as the trip                         | no half-created trip; duplicate names are rejected before anything is written                                | a larger `CreateTripInput`                                                     |
| 024 | Web supported for development only, behind an async engine gate                     | fast visual checks in a browser; same code path as native after the gate                                     | needs COOP/COEP headers; not a shipping target                                 |
| 025 | Discard = server copy wins, or local-only rows are deleted; exclusive               | the only way out of a permanently rejected change without corrupting replicas                                | needs connectivity; a used participant must wait for its expenses              |
| 026 | Merging people rewrites history instead of aliasing ids                             | balances stay a plain sum over entries; every device converges through normal sync                           | an equal split with a double share becomes exact amounts                       |
| 027 | Per-trip deterministic sky gradient, contrast checked by a test                     | identity without photos; same look on every device; AA guaranteed for any sky                                | six skies, so trips can share one                                              |
| 028 | `confirmAction` with a `.web` variant instead of `Alert` directly                   | destructive actions worked on native only; one API for both                                                  | `window.confirm` is plain on web                                               |
| 029 | Sync server in the same repository, sharing the client's Zod schemas, LWW and rules | client and server cannot drift apart; one contract test for both                                             | the server is tied to TypeScript                                               |
| 030 | One change feed per trip; the pull cursor maps trip → position                      | joining a trip needs no special backfill; the row lock that numbers changes also makes them visible in order | the cursor grows with the number of trips                                      |
| 031 | Trip id as capability, anonymous devices with a self-made secret                    | no sign-up; invite links work offline                                                                        | whoever has the link can join; access cannot be revoked per person yet         |
| 032 | Server identity + full re-upload instead of trusting `SYNCED` forever               | demo data survives the move to a server; a lost database heals itself from the phones                        | a one-time burst of pushes                                                     |
| 033 | WebSocket carries "changed", never data                                             | one code path applies remote data; no ordering problems between socket and pull                              | one extra request per change                                                   |
| 034 | An unreachable server never parks an outbox entry as `FAILED`                       | a server that is down for an hour is not the user's problem to retry                                         | the head of the queue keeps retrying (every 30–60 s)                           |
| 035 | "Me" is a device-local fact, not a replicated one                                   | two people can share a trip and each see their own balance                                                   | trips from before this fall back to the creator                                |

---

## 14. Known gaps

- **No run on a physical device or simulator yet.** Native bundles export for iOS and Android and the
  UI is covered by RNTL tests and web checks, but gestures, keyboard behaviour, haptics and the
  native rendering of gradients, fonts and symbols still need checking on hardware.
- **The device secret is stored in the app's SQLite file.** On a phone that file is private to the app;
  `expo-secure-store` would add the keychain on top.
- **Access to a trip cannot be taken back:** removing someone from the people list does not remove their
  device from the trip.
- **An expense another device adds offline for the duplicate, after the merge,** arrives pointing
  at the removed participant. It still counts (balances keep removed people's history), but under
  the old name, and the merge banner no longer offers it, because it only looks at active people.
  Nothing fixes this automatically yet; re-applying merges to incoming pulls is the next step.
