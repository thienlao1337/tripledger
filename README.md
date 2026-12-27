# TripLedger

[![CI](https://github.com/thienlao1337/tripledger/actions/workflows/ci.yml/badge.svg)](https://github.com/thienlao1337/tripledger/actions/workflows/ci.yml)
[![Web demo](https://github.com/thienlao1337/tripledger/actions/workflows/pages.yml/badge.svg)](https://github.com/thienlao1337/tripledger/actions/workflows/pages.yml)

Offline-first group expense tracker for trips: a React Native (Expo) app and its sync server
(Node, PostgreSQL), showing local-first persistence, a persistent outbox with idempotent replication,
Last-Write-Wins conflict resolution, exact multi-currency money maths and debt simplification.

- **Live demo in the browser:** https://thienlao1337.github.io/tripledger/ (press "Try an example trip",
  then open the sync badge to go offline, inject server errors and watch the outbox)
- **Two phones, one trip:** `docker compose up --build`, then see [below](#run-it-with-the-real-server)
- **Architecture & design decisions:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Contributor rules:** [CLAUDE.md](./CLAUDE.md)

| Light                                       | Dark                                      |
| ------------------------------------------- | ----------------------------------------- |
| ![Light mode](./docs/screenshots/light.jpg) | ![Dark mode](./docs/screenshots/dark.jpg) |

![The same trip on Alice's and Bob's phone: Bob owes what Alice is owed](./docs/screenshots/two-phones.jpg)

Alice's and Bob's phone, synced through the server: each one shows its owner's balance. Screenshots are from the web build.

> **How this was built:** developed with Claude Code as a coding agent; the architecture, the review of every change and the tests are my responsibility.

## What it does

- Trips with companions, expenses in any currency, equal / exact / percentage / share splits.
- Everyone's balance in the trip currency, and the fewest payments that settle the trip.
- Works fully offline: every change lands in SQLite and an outbox, and syncs when the network returns.
- Share a trip with an invite link. While both phones are online, a change on one shows up on the other
  within a second.
- The **Sync Inspector** shows the queue, retries, backoff and conflicts. A change the server keeps
  rejecting can be **discarded**: the app restores the server's copy, or removes something that never
  reached it.
- The same person added twice (say, by two phones offline) can be **merged**; every balance is kept.

## Stack

Expo SDK 58 · Expo Router · TypeScript (strict) · expo-sqlite + Drizzle ORM (versioned migrations) ·
Zustand · Zod · NetInfo · expo-haptics · expo-linking · expo-crypto · expo-symbols · expo-font (Mulish) ·
Jest · React Native Testing Library

**Server:** Node 22 · Hono · PostgreSQL + Drizzle ORM · WebSocket · Docker

## Getting started

```bash
npm install
npm run verify      # typecheck + lint + tests
npx expo run:ios    # or run:android: a development build (expo-sqlite and NetInfo are native modules)
npx expo start --web   # quickest way to look around: the same app in a browser, on wa-sqlite
npm run export:pages   # the static build that the Web demo workflow publishes to GitHub Pages
```

On the dashboard, the badge in the header opens the **Sync Inspector**. Switch to offline, add a few
expenses, watch them queue, then go online and sync. You can also add latency, inject failures, and
edit a row "elsewhere" on the simulated server to watch Last-Write-Wins resolve it.

Try an invite link (from the dashboard's "Invite" button, or by hand):

```bash
npx uri-scheme open "tripledger://join?tripId=<trip uuid>&name=Dana" --ios
```

## Run it with the real server

```bash
docker compose up --build    # PostgreSQL, the sync server and the web app on http://localhost:8787
```

Open http://localhost:8787, create a trip, add a companion and copy their invite link from the
**People** tab. Open it in a second browser (or a private window: it is a separate device with its own
database) and add an expense there: it appears in the first one by itself.

Without a server address the app runs in demo mode against a server simulated on the device. To point a
development build at a server, set the address at build time:

```bash
EXPO_PUBLIC_API_URL=https://trips.example.com npx expo run:ios
```

Whatever was created in demo mode is uploaded on the first connection. The server is described in
[server/README.md](./server/README.md).

## Tests

```bash
npm test            # core (Node: domain, SQLite, sync), ui (jest-expo + Testing Library) and server projects
npx jest --selectProjects ui   # UI flows only
npm run server:test            # server only; TEST_DATABASE_URL=postgres://… runs it on a real PostgreSQL
```

## Roadmap

- [x] **Phase 1:** architecture, schema, constraints, migrations, schema integration tests
- [x] **Phase 2:** split calculators, FX conversion, `simplifyDebts` + unit tests
- [x] **Phase 3:** repositories, outbox, sync worker, simulated remote, live hooks
- [x] **Phase 4:** screens, Sync Inspector, deep links, haptics & polish
- [x] **Phase 5:** sync server on PostgreSQL, invites with access control, live updates

Known gaps are listed in [ARCHITECTURE.md §14](./ARCHITECTURE.md#14-known-gaps).
