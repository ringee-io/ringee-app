# AGENTS.md

Operating rules for AI agents and contributors working on Ringee.
Deep system knowledge lives in `docs/engineering/` — read it when a task touches
that domain, not before.

## Product nature

Ringee is a **production communications platform**: real phone calls, real money,
real tenant data. A change is only correct if it preserves reliability, workspace
isolation, billing correctness, backwards compatibility with existing consumers,
and the ability to swap providers.

Providers are infrastructure, not the domain. **Telnyx is a provider, not the
Ringee domain.** Same for Stripe, Clerk, Deepgram, Apollo/Prospeo, OpenAI.

## Before changing code

1. Read the existing implementation of the thing you are about to change.
2. **Search before creating.** Before adding a service, repository, hook, util,
   component, DTO, type, guard or API client, search for the existing owner of
   that responsibility. See `docs/engineering/CANONICAL_IMPLEMENTATIONS.md`.
3. Identify the current owner of the responsibility and extend it instead of
   adding a second one.
4. Check the callers and consumers of anything you change (`grep` the symbol).
5. Understand the whole flow the change sits in — a dial, a webhook, a debit.
6. Make the smallest coherent change. Do not refactor unrelated code.

## Architecture

Request flow: **frontend → `/api` controller → `@ringee/services` → `@ringee/database`**.
`@ringee/platform` supplies cross-cutting concerns and every external-provider
adapter, injected through NestJS DI.

- Do not skip a layer. Controllers stay thin: authenticate, build the ownership
  context, delegate, shape the response.
- Business logic belongs in `@ringee/services`, never in a controller, a React
  component, or a Prisma repository.
- Database access goes through repositories in `@ringee/database`.
- Do not build a parallel architecture next to an existing one.
- Provider SDKs are imported only inside their `@ringee/platform` adapter.
  ESLint enforces this (`ARCH-001`..`ARCH-004` in `eslint.config.mjs`).

Directory-level rules exist where a domain needs them — read the nearest one:
`apps/backend`, `apps/frontend`, `apps/orchestrator`, `apps/attio`,
`apps/hubspot`, `packages/services`, `packages/platform`, `packages/database`,
`packages/dialer-core`, `packages/dialer-sdk`, `packages/agent`.

## Business rules

Rules found in the code are **system constraints**, catalogued with stable IDs in
`docs/engineering/BUSINESS_RULES.md`. They are not obstacles to route around.

- Never remove, weaken or bypass a rule to make an implementation easier.
- If a feature genuinely requires changing one, say so explicitly, name the rule
  ID, and change the rule deliberately — including its documentation.
- A rule marked `Needs confirmation` is unverified: do not treat it as binding,
  and do not silently make it binding either.

## Workspace isolation

Every workspace-scoped read and write goes through the ownership context:
`createOwnershipContext(user)` → `buildOwnershipFilter(ctx)` (`@ringee/platform`).

- An organization scope filters by `organizationId`; a personal scope filters by
  `userId` **and** `organizationId: null`. Never mix them — a hand-written
  `row.userId === ctx.userId` without `organizationId === null` is that mix.
- Never look a resource up by its id alone and act on it. Load it, then verify it
  belongs to the caller's workspace.
- A child id (a call's recording, a contact's note, a campaign's list) is looked
  up together with its authorized parent's id, and every id a write links
  (`connect`, a foreign key, `tagIds`) is authorized like the resource itself —
  including ids an AI tool received from the model.
- Inside an organization a member reaches only their own calls, transcripts,
  recordings, dialer sessions and pending actions (`resolveMemberFilter`), on
  every surface: REST, MCP, Attio, SSE.
- Never trust a `userId`, `organizationId`, `memberId` or resource id sent by the
  client as an authorization claim. Derive identity from the auth layer.
- Frontend role checks (`useOrgRole`, `RoleGuard`) are UX only. The server-side
  guard is the boundary.

## External providers

- Keep provider types, enums and states behind the adapter. Where a normalization
  layer already exists, it is canonical — use it instead of re-reading raw
  provider payloads.
- Where provider types have already leaked into the domain (call webhooks), do
  not widen the leak. See `docs/engineering/ARCHITECTURE_DEBT.md`.
- Provider credentials come from `@ringee/configuration`, never from a literal.

## Critical operations

Calls, credits, campaigns, webhooks and outbox deliveries are all retried.
Retries must never produce a duplicate call, charge, balance mutation, or event.

- Every credit mutation goes through `CreditService`. Money in:
  `creditTopupOnce` (Stripe) or `grantCreditsOnce` (non-purchase grants). Money
  out: `consumeCredits`, whose idempotency ref is **required**. The ledger row
  and the balance move in one transaction.
- Webhook handlers must be safe to replay; guard on a stored marker (a ledger
  key, a settled `totalCost`, a status transition) before causing a side effect.
- One call at a time per user in the personal workspace is enforced by
  `ConcurrentCallGuardService` (organizations are not limited). Any new dial
  surface must go through it.
- Database migrations are manual operations outside GitHub Actions. Never run
  migrations from workflows, their scripts or application startup. Keep migration
  tasks and migration-history checks out of deployment workflows. SQL suites
  that apply migrations to disposable databases run locally, outside Actions.

## Security

Never: commit or log secrets, credentials, tokens or raw recordings; trust
frontend authorization; skip a validation to unblock yourself; accept a webhook
without verifying its signature; or widen `@Public()` beyond what a route needs.

Every `@Public()` route must carry its own proof of authorization — a verified
provider signature, a hashed magic-link token, an SDK session, or an API key.

Before writing code that takes an id from a request or a model, links records,
calls a URL a customer chose, renders user text into HTML or CSS, moves money, or
issues a token, read the **Secure coding standards** in
`docs/engineering/SECURITY.md`. They come from a 125-finding review
(2026-10-30). The ones broken most often besides the rules above: never pass a
request body as Prisma `data`, never return `include: { user: true }`, and make
every check-then-write (attempt counters, caps, single-use tokens) atomic.

## Backwards compatibility

Shared contracts have consumers inside this repo. Before changing one, check all
of them: the web app, the Chrome extension (`apps/browser-extension`), the Dialer
SDK (`packages/dialer-sdk`, published), the CLI (`apps/agent-cli`), the Attio app
(`apps/attio`), the ChatGPT app, the MCP tool surface (`packages/agent`,
`apps/backend/src/mcp`), the public `/api/v1` REST routes and outbound Custom
Integration webhooks (`packages/platform/src/custom-integrations/event-spec.ts`),
which the n8n community node (`ringee-io/n8n-nodes-ringee`, a separate
repository) consumes.

Prisma enums, REST response shapes, MCP tool schemas, SDK exports and webhook
event payloads are all public contracts. Additive changes are safe; renames and
removals are not.

Consumer contract suites run in `pnpm test` and fail on a breaking change: the
public API (`apps/backend/test/contracts/public-api.contract.json`, from the
published n8n node and its templates), the MCP tools as clients receive them
(`mcp-tools.baseline.json`), every call the published CLI 0.3.0 makes, and the
webhook envelope and signature. Never edit a fixture to make a breaking change
pass. An additive MCP change is recorded with
`UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts`; see
`docs/developer-platform/PROGRESS.md` (Gates).

## Programmable operations

Declare each operation exposed on the Public API, CLI or MCP once in
`packages/agent/src/operations`. Record its contracts, policy and availability
on all three interfaces, including reasons for exclusions and decisions for
deferrals. Keep business rules and authority in the owning service. Adapters
authenticate, build the execution context, map wire names and shape responses.

Regenerate the contracts and references with `pnpm contracts:sync` and
`pnpm docs:generate`. Run `pnpm parity:check` to compare the catalog with the
registered adapters and check that exclusions have reasons. Follow
[`docs/developer-platform/COMPATIBILITY.md`](docs/developer-platform/COMPATIBILITY.md)
for changes to published contracts.

## Definition of Done

Run what your change actually touches (see `docs/engineering/ARCHITECTURE.md` for
the full command list):

```bash
node_modules/.bin/eslint <changed paths>   # or: pnpm lint (repo-wide)
pnpm lint:fix                              # eslint --fix
pnpm format:check                          # prettier, incl. Markdown/JSON/YAML
pnpm format                                # prettier --write
pnpm --filter <workspace> run test         # services, database, platform, dialer-core, dialer-sdk, agent, browser-extension, backend, orchestrator
pnpm --filter <workspace> run typecheck    # services, database, dialer-*, agent, agent-cli, browser-extension, chatgpt-app
pnpm build:backend | build:frontend | build:database | build:orchestrator
pnpm prisma:generate                       # after any schema.prisma change
```

In `services` and `database`, `test` runs ts-node transpile-only and reports no
type errors — `typecheck` is what type-checks their source and specs.

CI (`.github/workflows/ci.yml`) runs the same steps, and **`pnpm lint` and
`pnpm format:check` both fail the build**. The **architecture-boundary gate on
`ARCH-001`..`ARCH-004`** is the one that matters most — those are at zero and
must stay there. Never invent a command — read `package.json`.

**Errors vs. warnings.** The repo is at zero ESLint errors, so a new error is
yours and blocks the merge. Warnings do not: they are a real backlog (unused
bindings, `react-hooks/exhaustive-deps`, a handful of conditional hook calls in
`app.main.sidebar.tsx` and `app-sidebar.tsx`). Add none, and do not mass-fix
unrelated ones in a feature change.

Rules that are off or set to `warn` are documented with their reason in the
"Signal over volume" block of `eslint.config.mjs`. That block exists so every
remaining `error` is worth stopping a merge for — reach for it before you reach
for an inline `eslint-disable`, and do not weaken an architecture boundary with
either.

## Keeping these rules current

When you discover a recurring architectural mistake or an undocumented invariant
while implementing a task, update the right `AGENTS.md` or the matching document
under `docs/engineering/`. Only capture **durable** knowledge — a one-off bug is
a commit message, not a rule.
