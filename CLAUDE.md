# TripLedger: contributor guide

@AGENTS.md

Read `ARCHITECTURE.md` before changing anything in `src/core` or a feature's `data/` layer.

## Commands

```bash
npm run verify               # typecheck + lint + tests: must pass before any task is done
npm test                     # Jest (Node): domain + SQLite integration tests
npm run server:test          # sync server only (server/); TEST_DATABASE_URL=postgres://… for a real PostgreSQL
npm run format               # Prettier (single quotes, width 120)
npm run db:generate -- --name <change>   # new versioned migration after editing schema.ts
npx expo start --clear       # clear Metro cache if a migration .sql was edited in place
```

`npx expo install` resolves versions via api.expo.dev; in restricted networks use
`EXPO_OFFLINE=1 npx expo install <pkg>` (uses the SDK's bundled version map).

## Non-negotiable rules

1. **Layer boundaries** (ESLint-enforced): UI (`src/app`, `shared/ui`, `features/*/ui`) never imports
   `expo-sqlite`, `drizzle-orm`, `@/core/db/{client,schema,migrations}` or `features/*/data`.
   Domain code (`features/*/domain`, `settlements/simplifyDebts.ts`, `shared/lib`) is pure TS.
2. **Every mutation goes through a repository** and writes the entity + its `sync_queue` entry in
   **one transaction**, keeping `row.sync_state = 'PENDING'` ⇔ an outbox entry exists.
3. **Money is integer minor units.** No floats in balances. FX rates are decimal strings.
4. **SQLite is the source of truth.** Read domain data with `useDbQuery` (list every table the read touches); Zustand is for ephemeral UI/sync state only.
5. **Never edit a shipped migration.** Change `schema.ts`, then `npm run db:generate`. (`0000_init` is
   unreleased until the first store release and may still be regenerated.)
6. **No `any`.** `strict` + `noUncheckedIndexedAccess` are on; validate untrusted data (deep links,
   outbox payloads, remote responses) with Zod at the boundary.
7. IDs come from the injected id generator (`expo-crypto` UUIDv4), timestamps from the injected
   monotonic clock. Never call `Date.now()` / `randomUUID()` inside repositories or domain code.
8. Tests live next to the code (`foo.ts` + `foo.test.ts`). DB tests use `createTestDatabase()`,
   which applies the real migrations to in-memory SQLite. UI tests are `*.test.tsx` (the `ui` Jest
   project) and render with `renderWithServices(<Screen />, createTestServices())`: the real repositories
   and sync engine, not mocks. RNTL v14 `render`/`fireEvent`/`userEvent` are async: await them.
   Server tests start the real server (`startTestServer`) and use the real client against it.
9. UI imports types from hooks, never from `data/`: re-export the type from the hook. Feature UIs don't
   import each other; routes compose them. Read the time from `useAppServices().now`, not `Date.now()`.

10. Rules that decide what the server accepts belong in `src/core/sync/server-rules.ts` or `lww.ts`, never in
    `server/` alone: the simulator must behave the same. A new rule needs a case in `server/test/contract.test.ts`.
11. "Me" is `participant.isSelf` (device-local). `kind === 'SELF'` only says who created the trip.

## Design rules

- Colours, radii and type come from `@/shared/theme` (`useTheme()` tokens). Fixed colours are only
  for things drawn over a sky or a graphite control, which look the same in both modes: white text,
  the glass buttons, shadows and the sync badge's status dots.
- White text goes only on a sky: `sky.test.ts` checks every sky against WCAG AA; keep it green when
  adding a sky or changing the scrim.
- Confirm destructive actions with `confirmAction` / `notify` from `@/shared/ui`, never `Alert.alert`
  directly: it does nothing on web.
- Icons go through `<Icon name=…>` (SF Symbols on iOS, Material Symbols elsewhere); add a name to its map.

## Naming

Files are kebab-case (`database-gate.tsx`), except the explicitly specified
`src/features/settlements/simplifyDebts.ts`. Platform variants add a suffix: `confirm-action.web.ts`. One named export per component; `StyleSheet.create` at the bottom of the file.
