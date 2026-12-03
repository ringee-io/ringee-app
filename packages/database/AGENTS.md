# packages/database — persistence rules

Prisma schema, generated client, and one repository per aggregate. This is the
only package that may import `@prisma/client` (ESLint `ARCH-002`); everything
else imports models, enums and `Prisma` types from `@ringee/database`.

## Repositories

- One repository per aggregate, exported from `repositories/index.ts`.
- Repositories do persistence, not business decisions. Validation, pricing,
  eligibility and authorization belong in `@ringee/services`.
- Every workspace-scoped query filters with `buildOwnershipFilter(ctx)`. A
  bare `findUnique({ where: { id } })` on a tenant-owned row must be followed by
  an ownership check in the caller — prefer a scoped finder instead.
- Multi-step writes that must not half-apply use `prisma.$transaction`. The
  credit ledger methods (`consumeOnce`, `grantOnce`, `topupOnce`) are the
  reference shape: unique idempotency key + balance change in one transaction.
  Only a `P2002` on that key's own columns (`idempotencyKey` for the debit and
  grant ledgers, `stripeCheckoutSessionId` / `stripePaymentIntentId` for a
  top-up) is caught and reported as "already applied". Every other unique
  violation — including another `P2002` in the same transaction, such as two
  requests racing to create the workspace's `Credit` row — is rethrown, so a
  real write is never silently dropped.
- Concurrent counters use atomic `{ increment }`, never read-modify-write.
- A compare-and-set written as `updateMany({ where: <the expected state> })`
  reads its `count` as "still matched". Always give it something to write
  (`updatedAt: new Date()` when nothing else): with empty or all-`undefined`
  `data`, Prisma sends no UPDATE and answers `count: 0` for a row that does
  match (`ContactRepository.updateIfPhoneUnchanged`).
- Unannotated Prisma `DateTime` columns store UTC using the PostgreSQL
  `timestamp without time zone` type. In raw SQL, normalize bound JavaScript dates with
  `::timestamptz AT TIME ZONE 'UTC'` before comparing them to those columns;
  implicit conversion depends on the PostgreSQL session time zone and can
  miss overlapping meetings.
- Queue claims use `SELECT FOR UPDATE SKIP LOCKED` (`lockNextLead`). A claim
  that admits only some workspaces filters inside the query
  (`workspaceAdmissionWhere` / `workspaceAdmissionSql`), so an excluded
  workspace never takes a slot.
- Raw SQL scoped to a workspace uses `workspaceOwnershipSql(ctx, alias)`, never
  `"organizationId" = ${ctx.organizationId}` alone: a personal context has no
  organization, and its rows match on owner **and** `organizationId IS NULL`.
- A uniqueness that must hold per workspace on a nullable `organizationId`
  needs its personal partial index too: PostgreSQL treats NULLs as distinct
  (`AiVoiceAgentAutomation_personal_capability_contextKey_key`).

## Schema

- IDs are UUIDs. Tenant-owned models carry `userId` **and** nullable
  `organizationId`; personal rows have `organizationId: null`.
- Writes that must produce exactly one row per workspace take the workspace row
  lock: `lockWorkspace(tx, ctx)` in `calendar.repository.ts`. It is shared by the
  global-calendar creation, the availability replace, the protected booking, the
  calendar-account connect, calendar updates and Google snapshots, so those
  cannot interleave. Do not hand-roll a second `SELECT … FOR UPDATE` on
  `User`/`Organization`.
- Soft deletes use `deletedAt` (contacts, tags, caller IDs, call sessions).
  Respect it in queries.
- Partial unique indexes (`WHERE …`) cannot be written in `schema.prisma`, so
  they exist only in migration SQL — `DNCEntry` (org / personal phone) and
  `Company.normalizedName` (one active name per workspace). Code that relies on
  one (`ON CONFLICT … WHERE`, a P2002 check) needs its migration written in the
  same change, and a database built with `prisma db push` lacks them until that
  SQL is applied by hand: `upsertActiveByName` failed with 42P10 for a month
  because its migration folder was left empty.
- Enums are public contracts — the frontend, MCP tools, the SDK and Custom
  Integration payloads all read them. Adding a value is safe; renaming or
  removing one breaks consumers.
- After editing `schema.prisma`, run `pnpm prisma:generate`.

## Migrations — check the current state before assuming

Three directories exist: `prisma/migrations/`, `prisma/migrations-pending/` and
`prisma/pending-migrations/`. `prisma/migrations/` is **git-ignored**, so the
migrations actually tracked in this repository live in the two "pending" folders.
There is also no working `pnpm prisma:migrate` script.

Do not invent a migration workflow from this layout, and do not "tidy" the
folders as a side effect of another task. Ask which folder a new migration
belongs in. See `docs/engineering/ARCHITECTURE_DEBT.md` (`DEBT-002`).
