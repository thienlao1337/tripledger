# TripLedger sync server

The other half of the outbox: it receives every change, decides conflicts, and hands each phone what it
is missing. Node 22, [Hono](https://hono.dev), PostgreSQL, Drizzle ORM. It can also serve the web app, so one
container is a complete installation.

```bash
docker compose up --build        # from the repository root: http://localhost:8787
```

For development, with a PostgreSQL of your own:

```bash
DATABASE_URL=postgres://localhost/tripledger npm run server:dev
EXPO_PUBLIC_API_URL=http://localhost:8787 npx expo start --web
```

## API

Requests carry `Authorization: Bearer <deviceId>.<secret>`. Bodies are JSON; the shapes are the Zod schemas
in [`src/core/sync/wire.ts`](../src/core/sync/wire.ts), used by both sides. Errors are
`{ "error": { "code", "message" } }`.

| Request                      | What it does                                                                                                      |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `POST /v1/devices`           | Registers a device with a secret it made up; repeatable. Returns the server's identity                            |
| `POST /v1/mutations`         | One outbox entry. Verdict: `APPLIED`, `DUPLICATE`, `STALE` (with the winning version) or `REJECTED` with a reason |
| `POST /v1/changes`           | Everything that changed since a cursor in the trips this device belongs to                                        |
| `GET /v1/entities/:type/:id` | The current version of one entity                                                                                 |
| `POST /v1/trips/:id/join`    | Joins a trip by the id from an invite link                                                                        |
| `GET /v1/rates`              | Reference exchange rates, refreshed every 6 hours                                                                 |
| `GET /v1/live`               | WebSocket: first frame `{ "token" }`, then `{ "type": "changed" }` whenever another device changed a shared trip  |
| `GET /healthz`               | 200 while the database answers                                                                                    |

## How it stays correct

- **Exactly once.** The outbox entry's id is the idempotency key. It is checked under the trip's lock, so a
  retry that overtakes its own first attempt waits for that attempt's verdict.
- **No skipped changes.** Each trip has its own feed. Its row is locked while a change gets its number, so
  numbers become visible in order; a reader's cursor can never move past a change that commits later.
- **Joining needs no special case.** The cursor maps each trip to a position. A trip joined today is not in it
  yet and is delivered from the start.
- **Same rules as the client.** Last-write-wins, clock-skew clamping and parent checks are imported from
  `src/core/sync`, and one contract test runs against this server and the app's simulator.
- **Several instances** can share a database: `LISTEN/NOTIFY` tells every instance about every change. Rate
  limits are counted per instance.

## Access

There are no accounts. A device registers with a random secret, of which the server keeps a SHA-256 hash. A trip
id is a random UUID that no endpoint ever lists: whoever has the invite link may join, and only members can read
or write the trip. Registration is limited per address, everything else per device.

## Configuration

| Variable         | Default             |                                                                                    |
| ---------------- | ------------------- | ---------------------------------------------------------------------------------- |
| `DATABASE_URL`   | required            | `postgres://…`; migrations run at startup                                          |
| `PORT`           | `8787`              |                                                                                    |
| `WEB_DIR`        | `dist`              | Exported web app (`npm run export:web`); without it the server is API only         |
| `MIGRATIONS_DIR` | `server/migrations` |                                                                                    |
| `TRUST_PROXY`    | `0`                 | `1` behind a reverse proxy, so limits see the client's address (`X-Forwarded-For`) |

Browsers only allow SQLite's shared memory on `localhost` or HTTPS, so the web app needs a TLS proxy in front
of the server on any other address. The API itself does not care.

Exchange rates come from [ExchangeRate-API](https://www.exchangerate-api.com).

## Tests

```bash
npm run server:test                                                            # in-process PostgreSQL (PGlite)
TEST_DATABASE_URL=postgres://postgres:postgres@localhost/postgres npm run server:test   # a real one, with real concurrency
```
