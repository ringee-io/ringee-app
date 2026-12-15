# Testing plan

How each phase of the [implementation plan](IMPLEMENTATION-PLAN.md) is verified
and which checks become merge gates. It follows the repository's own rules: no
real calls, messages or charges; provider adapters stubbed; Postgres suites
opt-in and local; no migrations in GitHub Actions; never boot the backend
`AppModule` in tests (its bootstrap starts the dialer loop).

## 1. Layers

| Layer                 | What it proves                                                              | Tooling already in the repo                                                                |
| --------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Service unit          | Rules, authority, member scoping, idempotency inside the owning service     | `node:test` + ts-node in `@ringee/services` (transpile-only; `typecheck` checks types)     |
| Service with Postgres | Ownership filters, races, unique keys, row locks                            | Opt-in `*.postgres.spec.ts` with a throwaway local database                                |
| Adapter               | Controller handlers and MCP tools delegate correctly and shape responses    | Backend specs calling handlers with stub services (`public-*.controller.spec.ts`)          |
| HTTP contract         | Routes, validation, status codes, headers, guard chain                      | `public-api.http.spec.ts` harness (real HTTP, stub services, production prefix and pipe)   |
| MCP protocol          | Tool registration, input validation, `isError`, text and structured content | MCP SDK client over an in-memory transport against `McpSettings.build` with stub `McpFunc` |
| CLI                   | Commands, flags, exit codes, `--json`, confirmation guards                  | New tests in `apps/agent-cli` with a fake `RingeeClient` (the package has no tests today)  |
| Parity                | Catalog completeness and adapter presence                                   | New `parity:check` script and catalog tests in `packages/agent`                            |
| Consumer contracts    | Published clients keep working                                              | Fixtures from the n8n 0.1.2 package, its templates and the CLI 0.3.0 bundle                |
| DI wiring             | Modules still resolve                                                       | `app.module.spec.ts`, `orchestrator.module.spec.ts` in Nest preview mode                   |

## 2. Consumer contract tests

### 2.1 Public API (n8n and other integrations)

- **Fixture:** `public-api.contract.json`, written from
  [COMPATIBILITY.md](COMPATIBILITY.md) §3. Per route: method, path, auth headers
  accepted (`X-Ringee-Api-Key` and Bearer, and the refusal when both are sent),
  status codes per scenario, response headers (`Idempotent-Replayed`,
  `Retry-After`, `Content-Type: audio/mpeg`, `Cache-Control: private, no-store`),
  required response fields with types, error `code` values, pagination maxima.
- **Suite:** runs every fixture scenario against the HTTP harness. A response may
  gain fields; it may not lose one, change a type, change a status or rename a
  code.
- **Capabilities:** asserts `apiVersion === 1` and the exact current values of
  every key. A change to a value fails until the fixture is updated in a reviewed
  PR that cites decision D-07 or a new capability.
- **Route-order checks:** fixed paths are never swallowed by parameter routes
  (`phone-numbers`, `qualification/*`, `calls/:id/cancel` before `:agentId`), as
  the harness already tests for some.
- **Outside `/v1`:** `POST /api/integrations/custom/click-to-call` is in the
  fixture (header `X-Ringee-Api-Key`, response fields of COMPATIBILITY §3.3).
- **SDK isolation:** a request to `/api/v1/sdk/*` is not affected by any public
  API guard, pipe or interceptor introduced by the plan.

### 2.2 Webhooks

- Event names: `event-spec.ts` outbound events equal the
  `CustomIntegrationEventType` values (in their dotted form) and include the nine
  the node offers.
- Envelope: builders produce `event, eventId, occurredAt, workspaceId,
integrationId, data`; AI-call events carry `agent`, `externalId`, `user`, `call`
  when produced by an agent call.
- Signature vector: a fixed secret, timestamp and body produce a known
  `Ringee-Signature`; the node's verification algorithm (HMAC over
  `"<t>.<raw body>"`, ±300 s) accepts it.
- `emits` coverage (Phase 2 onward): every write path of an operation produces
  the events its catalog entry lists (single and bulk DNC adds included).

### 2.3 Template replay

For each of the twelve commercial templates, replay currently checks operation
names against the route fixture, emitted event names and literal `!==` capability
guards (including the known D-07 exceptions). Other guards, including `=== true`
refusals, are not checked. This needs no n8n instance. It does not
validate template parameter values or resolve expressions against response
fields: for example, the appointment template's `call_id` expression is not
covered. Parameter and referenced-field replay remain follow-up work; the HTTP
contract tests separately verify their representative requests and responses.

### 2.4 Published CLI

- **Fixture:** the tool calls the `ringee@0.3.0` bundle can send (37 tools),
  with argument objects built the way its commands build them.
- **Suite:** each call goes through a real MCP client to the server built by
  `McpSettings.build` with recording handlers, so the server's own input
  validation decides; the handler must also receive every argument the CLI sent
  (validation silently drops undeclared ones). Failing means an installed CLI
  would break. Implemented in `apps/backend/src/mcp/published-cli.contract.spec.ts`
  with the fixture `apps/backend/test/contracts/published-cli-0.3.0.calls.json`.

### 2.5 n8n repository (optional, no release)

The node repository already has a mock that encodes the contract
(`tests/helpers/mock-ringee.ts`) and an opt-in real-backend test. Two optional
improvements there, test-only: validate the mock's responses against Ringee's
published fixture, and run the real-backend test read-only against staging with a
test integration key. Neither needs a package release.

## 3. MCP schema baseline and the additive-only checker

Snapshot per tool, read from `tools/list` through a real MCP client: name,
description text, annotations, the input JSON Schema exactly as clients receive
it, and from Phase 2 the output JSON Schema; plus the server name, version and
instructions text. Texts are recorded in full rather than hashed, so a reviewer
sees what assistants will read. Implemented in
`apps/backend/src/mcp/mcp.contract.spec.ts`; the baseline is
`apps/backend/test/contracts/mcp-tools.baseline.json`.

CI compares the live input contract with the target branch's snapshot for
compatibility, and separately checks freshness against the PR's checked-in
snapshot. Local recording still uses the checked-in snapshot. A target branch
without this file bootstraps the gate; an invalid or unavailable target commit
fails instead of silently falling back.

The checker compares a candidate snapshot to the baseline and fails on:

- a removed tool or input parameter;
- a parameter that became required, or a new required parameter;
- a narrower type, enum, pattern, length or numeric bound;
- a changed annotation in the unsafe direction (`readOnlyHint` true → false,
  `destructiveHint` false → true without a matching catalog policy change).

It passes new tools, non-narrowing optional parameters and widened constraints,
but still fails until they are recorded
(`UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts`), so every
change shows up as a reviewed baseline diff. Recording refuses a breaking change
unless `ALLOW_BREAKING_CONTRACT_CHANGE=1`: an intentional break needs a baseline
update in its own reviewed PR and is forbidden for published tools without a new
tool name.

Since DP-204 the snapshot also records a tool's `outputSchema` when it declares
one, and the comparator checks outputs in the client's direction: a removed
schema, a removed or no longer guaranteed property and a wider type are
breaking; a new property (while extra ones are allowed) and a narrower type are
not. Negative checks cover each case. No tool declares an `outputSchema` yet
(PROGRESS.md, open after Phase 2), so today the gate checks inputs only.

A new optional parameter is additive only when it narrows nothing the old
schema accepted under its name: any typed parameter when the schema sets
`additionalProperties: false`. The published input schemas leave it unset, so
a typed parameter added to one of them is classified breaking. Phase 4 uses
dedicated tools for the expanded filters and keeps the published input schemas
stable.

## 4. Parity tests

- Every catalog entry declares all three interfaces (adapter, exclusion with a
  reason, or deferral with a decision ID).
- Every declared MCP tool is registered by an `@McpTool` derived from that entry,
  and every registered tool has an entry.
- Every declared public route exists in the Nest router (static extraction of
  controller decorators, as used for the audit inventory), and every Custom
  Integration route has an entry.
- Every declared CLI command exists in the commander program (introspection),
  and the catalog's CLI examples parse.
- The named service method exists on the exported service class.
- The coverage table regenerates and matches the committed
  [PARITY-MATRIX.md](PARITY-MATRIX.md) once it is generated (Phase 2).

## 5. Security and authorization tests

A table-driven matrix per operation, at the service layer (unit, plus Postgres
for anything that filters in SQL), and at the adapter layer for the context
factories:

| Dimension  | Values                                                                                   |
| ---------- | ---------------------------------------------------------------------------------------- |
| Principal  | personal workspace owner, organization admin, organization member, integration key       |
| Target     | own workspace, another workspace, the other workspace type of the same user (WRK-001)    |
| Ownership  | the member's own row, another member's row                                               |
| Linked ids | ids in the input that point to another workspace (WRK-002), including model-supplied ids |

Expected results are declared in the catalog `policy` (authority, member
scoping) and asserted: another workspace answers not-found; a member is narrowed
on member-scoped reads; admin operations refuse members **in the service**, even
when called without the adapter check; integration keys keep workspace-level
reads.

Also required:

- Destructive operations refuse without their confirmation (double for contact
  delete, flag for the others), with the same rule on every interface.
- Bearer-link operations (call sessions, dialer links) never return a raw token
  except at creation, and never in list or get responses.
- Credentials: a blocked user's personal key is refused (WRK-007); a disabled
  integration answers 401; the two key namespaces never cross.
- No adapter imports a provider SDK, `CreditService` or `ProviderDispatchService`
  directly (static check next to the ESLint architecture rules).

## 6. Telephony and billing integrity

All with stubbed provider adapters; no Telnyx traffic.

| Scenario                                                                | Expected                                                                                         |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Same idempotency key, second request (REST and MCP)                     | Same call returned, no provider call, replay marker set                                          |
| Two concurrent requests, same key                                       | One provider call; the loser returns the winner's call                                           |
| Same key, different agent or number                                     | 422                                                                                              |
| First attempt failed before placement, retry with the key               | 409 `idempotency_key_failed`; no provider call                                                   |
| Integration key and personal key send the same client value             | Two different stored keys; no cross replay                                                       |
| Number on DNC, DNC lookup failing, zero balance, balance lookup failing | Refused before placement; lookup failures fail closed (503-equivalent)                           |
| Queue enabled                                                           | 202 `queued` over REST, `queued` over MCP; cancel works from both while queued; 409 once dialing |
| Dispatch source                                                         | REST starts carry `agent_api`, MCP and CLI starts `agent_mcp`                                    |
| Credits                                                                 | No interface path moves a balance; settlement specs keep using `ai-voice-agent-cost:<callId>`    |

The existing dispatch-queue Postgres suite and the voice-agent call specs are
reused and extended rather than duplicated.

## 7. CLI tests

- The registered Commander tree and catalog bindings match in both directions.
  The CLI reference documents flags and `--help` includes catalog summaries.
- Exit codes: 0 on success, 1 on any refusal or error (after D-04).
- `--json` output snapshots per command; additive changes only.
- The generic `ringee call` requires `--yes` for anything the catalog marks
  sensitive or destructive and, for unknown tools, anything without
  `readOnlyHint: true`.
- Configuration precedence, including the warning for the legacy
  `RINGEE_BACKEND_URL` + `RINGEE_USER_ID` path when a saved login exists.

## 8. Generated documentation tests

- Generators run in CI and the committed outputs must match (stale file fails).
- The OpenAPI document validates, and each contract-suite response validates
  against its schema in the document.
- Every event in the webhook reference exists in `event-spec.ts`.

## 9. CI gates

| Gate                               | Introduced | Blocking from                                                                         | Runs in                                                                                    |
| ---------------------------------- | ---------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Public API consumer contract suite | DP-001     | DP-001                                                                                | `pnpm test` (backend), with template replay                                                |
| Webhook contract suite             | DP-002     | DP-002                                                                                | `pnpm test` (services/platform)                                                            |
| MCP baseline additive-only check   | DP-003     | DP-003                                                                                | `pnpm test` (backend)                                                                      |
| Published CLI fixtures             | DP-004     | DP-004                                                                                | `pnpm test` (backend)                                                                      |
| Schema and catalog drift report    | DP-005     | Names, parameters, required parameters and hints from DP-005; every kind since DP-203 | `pnpm test` (agent)                                                                        |
| Parity report                      | DP-007     | DP-207                                                                                | "Parity report" step in `ci.yml` (`parity-report.mjs --strict`)                            |
| Generated documentation freshness  | DP-206     | DP-207                                                                                | `pnpm test` (agent, CLI) and "Generated contracts and documentation are fresh" in `ci.yml` |
| Backend copy of the tool contracts | DP-203     | DP-203                                                                                | `pnpm test` (agent) and the same `ci.yml` step                                             |
| Every MCP tool from the catalog    | DP-203     | DP-203                                                                                | `pnpm test` (backend, `mcp.catalog.spec.ts`)                                               |
| Authorization matrix per operation | DP-101+    | Per operation                                                                         | `pnpm test`; Postgres variants run locally                                                 |
| Catalog-required adapters (DP-502) | DP-502     | DP-502                                                                                | `pnpm parity:check` and `pnpm test` (backend, agent, CLI)                                  |

These run in the existing `verify` job (same placeholder environment, no
secrets, read-only token). Budget: a few minutes added to the current run.

## 10. Manual and staging verification

Only for phases that change runtime behavior, after the owner approves a
staging deploy through the existing flow:

- Read-only calls with a test Custom Integration key: capabilities, contacts
  list and get, calls list, agents list.
- MCP: `tools/list` and read tools with a test personal key; `structuredContent`
  present and text unchanged.
- CLI from source against staging: read commands and `--json`.
- No Start Call, no lead reveal, no messages: paid paths are verified only with
  stubbed providers.

## 11. Exit criteria per phase

| Phase | Exit criteria                                                                                                                            |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | Gates 1–4 green with proven negative checks; drift report and spike verdict recorded                                                     |
| 1     | Authorization matrix and integrity tests for every touched operation; contract suites unchanged                                          |
| 2     | Parity and documentation gates blocking; MCP protocol tests show identical text and valid structured content                             |
| 3     | Every contact operation covered by the matrix, contract, MCP and CLI tests; n8n contract suite unchanged                                 |
| 4     | Same as Phase 3 for each operation shipped                                                                                               |
| 5     | DP-502 rules active, with negative checks for an undeclared Nest route, MCP tool and Commander command and an exclusion without a reason |
