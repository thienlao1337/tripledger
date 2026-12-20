# TripLedger

[![CI](https://github.com/thienlao1337/tripledger/actions/workflows/ci.yml/badge.svg)](https://github.com/thienlao1337/tripledger/actions/workflows/ci.yml)
[![Web demo](https://github.com/thienlao1337/tripledger/actions/workflows/pages.yml/badge.svg)](https://github.com/thienlao1337/tripledger/actions/workflows/pages.yml)

Offline-first group expense tracker for trips: a React Native (Expo) portfolio project showing
local-first persistence, a persistent outbox with idempotent replication, Last-Write-Wins conflict
resolution, exact multi-currency money maths and debt simplification.

- **Live demo in the browser:** https://thienlao1337.github.io/tripledger/ (press "Try an example trip",
  then open the sync badge to go offline, inject server errors and watch the outbox)
- **Architecture & design decisions:** [ARCHITECTURE.md](./ARCHITECTURE.md)
- **Contributor rules:** [CLAUDE.md](./CLAUDE.md)

| Light                                       | Dark                                      |
| ------------------------------------------- | ----------------------------------------- |
| ![Light mode](./docs/screenshots/light.jpg) | ![Dark mode](./docs/screenshots/dark.jpg) |

Screenshots are from the web build (`expo start --web`). The look (Material 3 colours, Roboto, pill
buttons) is shared with my Android app [KeyVault 2FA](https://github.com/thienlao1337/keyvault-2fa).

> **How this was built:** developed with Claude Code as a coding agent; the architecture, the review of every change and the tests are my responsibility.

## What it does

- Trips with companions, expenses in any currency, equal / exact / percentage / share splits.
- Everyone's balance in the trip currency, and the fewest payments that settle the trip.
- Works fully offline: every change lands in SQLite and an outbox, and syncs when the network returns.
- The **Sync Inspector** shows the queue, retries, backoff and conflicts. A change the server keeps
  rejecting can be **discarded**: the app restores the server's copy, or removes something that never
  reached it.
- The same person added twice (say, by two phones offline) can be **merged**; every balance is kept.

## Stack

Expo SDK 58 · Expo Router · TypeScript (strict) · expo-sqlite + Drizzle ORM (versioned migrations) ·
Zustand · Zod · NetInfo · expo-haptics · expo-linking · expo-crypto · expo-symbols · expo-font (Roboto) ·
Jest · React Native Testing Library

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

## Tests

```bash
npm test            # core (Node: domain, SQLite, sync) and ui (jest-expo + Testing Library) projects
npx jest --selectProjects ui   # UI flows only
```

## Roadmap

- [x] **Phase 1:** architecture, schema, constraints, migrations, schema integration tests
- [x] **Phase 2:** split calculators, FX conversion, `simplifyDebts` + unit tests
- [x] **Phase 3:** repositories, outbox, sync worker, simulated remote, live hooks
- [x] **Phase 4:** screens, Sync Inspector, deep links, haptics & polish

The backend is simulated on purpose: the point is the client's sync engine. Known gaps are listed in [ARCHITECTURE.md §14](./ARCHITECTURE.md#14-known-gaps).
