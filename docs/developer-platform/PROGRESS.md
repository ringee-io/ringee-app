# Progress

Tracker for the developer platform initiative. Update it in the same pull request
as the work it records.

## Status

| Phase                   | Status                                                           | Notes                                                                                        |
| ----------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Audit and plan          | Done 2026-12-10                                                  | This folder                                                                                  |
| 0 — Baselines and gates | Done 2026-12-10, on branch `feat/developer-platform-phase-0`     | In PR #198, not merged. Docker image part of DP-006 not verified (Docker daemon unavailable) |
| 1 — Integrity alignment | Implemented 2026-12-10, in PR #198                               | DP-101…DP-107; four recommendations prepared; rollout approval pending                       |
| 2 — Foundation          | Implemented 2026-12-10, branch `feat/developer-platform-phase-2` | DP-201…DP-207 in commit `32b69949`. Per-tool MCP output schemas and DP-208 remain open.      |
| 3 — Contacts pilot      | Implemented locally 2026-12-10                                   | [Phase 3 results](#phase-3-results). Staging verification awaits deployment approval.        |
| 4 — Expansion waves     | Waves A and B implemented locally 2026-12-11                     | [Phase 4 results](#phase-4-results). Wave C requires D-10 and D-11.                          |
| 5 — Enforcement and DX  | DP-501–DP-505 implemented locally                                | [Phase 5 results](#phase-5-results). Release needs D-12. DP-506 remains optional.            |

## Milestones

| Milestone               | Criteria (from the plan)                                                                                    | Status                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| M0 Gates live           | Five contract suites in CI, negative checks proven, drift report and spike verdict recorded                 | Met locally 2026-12-10; live in CI once the branch lands                 |
| M1 Integrity aligned    | No MCP/dashboard read deviations; replay-safe MCP start; MCP cancel; campaign writes authorized in services | Met locally 2026-12-10; staging verification pending deployment approval |
| M2 Foundation           | Catalog of 78 operations; one schema source; structured MCP results; OpenAPI; blocking gates                | Met locally 2026-12-10, except an `outputSchema` per tool (open)         |
| M3 Pilot                | Eligible pilot cells ✅ and n8n contracts compatible                                                        | Met locally 2026-12-10. Staging verification awaits deployment approval. |
| M4 Wave A               | MCP/CLI ≥ 90%, Public API ≥ 70% availability                                                                | Met locally 2026-12-11.                                                  |
| M5 Wave B + enforcement | Public ≥ 85%, MCP/CLI ≥ 95%, one implementation ≥ 90%, consistent on all three ≥ 60%                        | Numeric targets and enforcement met locally.                             |

## Metrics

Computed by `pnpm parity:report` from [parity-manifest.json](parity-manifest.json)
since 2026-12-10 (the first row was computed by hand from
[PARITY-MATRIX.md](PARITY-MATRIX.md); the script reproduces it exactly). Since
DP-206 the manifest is generated from the operation catalog.
Availability is over operations eligible now; "consistent on all three" is over
the operations eligible on every interface. The denominator is 41 through
Catalog v1 and 40 after the Contact record and activity view received distinct
catalog entries.

| Date       | Source               | Public API | CLI   | MCP    | Pairs available | Available on all three | Consistent on all three | One implementation |
| ---------- | -------------------- | ---------- | ----- | ------ | --------------- | ---------------------- | ----------------------- | ------------------ |
| 2026-12-10 | Audit (hand)         | 51.2%      | 73.3% | 76.7%  | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |
| 2026-12-10 | Manifest v0          | 51.2%      | 73.3% | 76.7%  | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |
| 2026-12-10 | Phase 1 source       | 51.2%      | 75.0% | 78.3%  | 69.9%           | 34.1%                  | 24.4%                   | 59.3%              |
| 2026-12-10 | Catalog v1           | 51.2%      | 75.0% | 78.3%  | 69.9%           | 34.1%                  | 24.4%                   | 64.8%              |
| 2026-12-10 | Phase 3 source       | 53.5%      | 78.3% | 81.7%  | 73.0%           | 37.5%                  | 30.0%                   | 73.2%              |
| 2026-12-11 | Wave A source        | 79.1%      | 91.7% | 93.3%  | 89.0%           | 75.0%                  | 72.5%                   | 86.4%              |
| 2026-12-11 | Waves A and B source | 100.0%     | 98.3% | 100.0% | 99.4%           | 97.5%                  | 95.0%                   | 90.5%              |

Wave A figures use the Phase 3 bindings for the rows planned for Wave B. The
last row is the strict parity report for this branch.

## Phase 0 results

### Gates

Every gate runs inside the existing CI steps (`pnpm test`, plus one report-only
step), with CI's placeholder environment, no `.env`, no network and no database.

| Gate                                 | Task   | Where                                                                                                                       | Tests | Blocking                                                                                    | Negative check proven                                                                                                                                    |
| ------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------- | ----- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public API consumer contract         | DP-001 | `apps/backend/src/api/routes/public-api.contract.spec.ts`, fixture `apps/backend/test/contracts/public-api.contract.json`   | 87    | Yes                                                                                         | Renaming `email` in the contact projection failed 5 tests; flipping `queuedCalls` to `false` failed the capabilities and template checks (both reverted) |
| Template replay (COMPATIBILITY §6.5) | DP-001 | Same suite: the twelve templates under `apps/frontend/public/integrations/n8n/workflows/commercial`                         | 4     | Yes                                                                                         | Same `queuedCalls` flip: the D-07 set no longer matched                                                                                                  |
| Webhook contract                     | DP-002 | `packages/platform/.../webhook-contract.test.ts`, `packages/services/.../custom-integration-webhook.contract.spec.ts`       | 13    | Yes                                                                                         | A changed body, another secret, a stale timestamp and a trailing newline are refused by the published node's own verification                            |
| MCP baseline, additive-only          | DP-003 | `apps/backend/src/mcp/mcp.contract.spec.ts`, baseline `apps/backend/test/contracts/mcp-tools.baseline.json`                 | 19    | Yes                                                                                         | 11 breaking mutations of the live contract are classified breaking; 6 additive or wording changes are not                                                |
| Published CLI 0.3.0                  | DP-004 | `apps/backend/src/mcp/published-cli.contract.spec.ts`, fixture `apps/backend/test/contracts/published-cli-0.3.0.calls.json` | 116   | Yes                                                                                         | An invalid id is refused; an argument the server does not declare is seen as dropped                                                                     |
| Schema and catalog drift             | DP-005 | `packages/agent/src/contracts/schema-drift.test.ts`, report [DRIFT-REPORT.md](DRIFT-REPORT.md)                              | 5     | Names, parameters, required parameters and hints: yes. Constraints and wording: report-only | A removed parameter and a flipped hint are detected                                                                                                      |
| Catalog CLI examples                 | DP-008 | Now part of `apps/agent-cli/src/catalog.test.ts` (DP-502)                                                                   | —     | Yes                                                                                         | A new Commander command without a catalog binding is rejected                                                                                            |
| Parity report                        | DP-007 | `scripts/developer-platform/parity-report.mjs` (`pnpm parity:report`), CI step "Parity report (report-only)"                | —     | No (exits 0); `--strict` exits 1                                                            | A manifest naming a missing tool, command and route exits 1 with `--strict`                                                                              |

How to record an intended change:

- MCP tools: `UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts`
  rewrites the baseline. It refuses a breaking change unless
  `ALLOW_BREAKING_CONTRACT_CHANGE=1`, which belongs in its own reviewed PR and is
  never acceptable for a published tool without a new tool name.
- Public API: edit `public-api.contract.json` in a reviewed PR that says why;
  only additions are acceptable (COMPATIBILITY §1).
- Drift report: `pnpm --filter @ringee-io/agent run contracts:drift`.

### Schema and catalog drift (DP-005)

The two hand-kept schema sets agree on every tool name, parameter, required
parameter and trust hint (41 tools). The remaining differences, all recorded in
[DRIFT-REPORT.md](DRIFT-REPORT.md): 144 wording differences and 8 constraint
differences (`confirm` is `true`-only on the agent side and a boolean on the
server for two tools; `outcomes` capped at 11 only on the server; `campaignId`
accepts any string on the server and UUID-or-`none` on the agent side for three
tools; `to` length limits only on the agent side). Rule for DP-203: the server's
definition wins; wording is decided per tool.

### Build spike verdict (DP-006)

Tried on 2026-12-10 by making `mcp.zod.ts` import one schema from
`@ringee-io/agent/schemas`, then reverted. **The backend cannot import the agent
package as it is:**

1. Tests: ts-node refuses it (`ERR_REQUIRE_ESM`), because
   `packages/agent/package.json` declares `"type": "module"`. The MCP contract
   spec and the DI preview spec (`app.module.spec.ts`) both failed to load.
2. Build: `nest build` compiles it (the agent sources land as CommonJS in
   `dist/packages/agent`), but leaves `require("@ringee-io/agent/schemas")`
   unrewritten: Nest skips aliases that `require.resolve` can find, and the
   package is linked under `node_modules/.pnpm/node_modules` with an `exports`
   map. The `@ringee/*` packages have neither, so they are rewritten.
3. Runtime: loading the compiled module from `dist` fails with
   `MODULE_NOT_FOUND` — the API would not boot.
4. Docker (not built: the daemon did not answer): `apps/backend/Dockerfile.compose`
   copies only the configuration, database, platform and services sources, so the
   image build would also fail until it copies the shared schema source.

Recommended fallback for DP-203: keep the agent package as the single source and
generate a CommonJS copy of the schemas the backend needs into `apps/backend/src`,
with a freshness check like the MCP baseline's. It changes no module format, no
Dockerfile and no consumer (the CLI bundles the agent package with tsup, ESM;
the ChatGPT app transpiles it with Next.js). The alternative is a separate
format-neutral package whose npm name differs from its `@ringee/*` path alias, so
Nest still rewrites it, plus a Dockerfile change; it is more moving parts. Either
fits the "about two extra days" the plan assumed for a failed spike; the choice
is part of D-01.

### Documentation corrections (DP-008)

Finding IDs are the audit's (AUDIT.md §3.4), not the decisions below.

| Finding | Fixed in                                                                                                                                                                             |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D-01    | `docs/engineering/WORKSPACES.md` (non-Clerk identities), `docs/engineering/INTEGRATIONS.md` (MCP section, also which schema set MCP clients receive)                                 |
| D-02    | `packages/agent/AGENTS.md`; also `packages/agent/README.md` and `apps/agent-cli/README.md`, which described the UUID URL as working. CLI help and `resolveConfig` are code: DP-504   |
| D-03    | Rule `MCP-004` in `docs/engineering/BUSINESS_RULES.md`. The server instructions and the `search_contacts` description still name `start_call`: text assistants read, left for DP-505 |
| D-04    | `docs/engineering/INTEGRATIONS.md`                                                                                                                                                   |
| D-05    | `packages/agent/src/tools/catalog.ts`, with examples checked against Commander in `apps/agent-cli/src/catalog.test.ts`                                                               |
| D-06    | `apps/backend/src/api/routes/mcp.controller.ts`: the dead branch went, `url` stays `null` (the configuration fixes `MCP_LEGACY_UUID_URLS` to `false`, so the response is unchanged)  |
| D-07    | Other repository (`n8n-nodes-ringee`); not touched                                                                                                                                   |

### Found during Phase 0

- **AUDIT D-08 (open, needs the owner).** The published `ringee-setup` skill
  (`packages/agent/skills/ringee-setup/SKILL.md`, also rendered on the website)
  tells users to paste the UUID connector URL, which answers 410, and names
  "Legacy connection URL" in the dashboard. It should point to the keyed
  connector URL (Integrations → Connectors → Create connection URL). Skill text
  is product content assistants follow, so it was not changed here; it fits
  DP-503 or a small separate change.
- Capacity refusals (`dispatch_queue_full`, `dispatch_deferred`) carry
  `retryAfterMs` in the body and no `Retry-After` header; only the
  per-integration pacing guard sends the header. Consistent with what the node
  does (it does not retry capacity refusals); recorded in COMPATIBILITY §3.5.
- In an organization workspace, the dialer link answers `422` when the request
  names no `agentEmail`; the node treats the field as optional. Existing
  behavior, now part of the contract fixture.

### Deviations from the plan

- DP-003 records full description and instruction texts instead of hashes, so a
  reviewer sees what assistants will read; any change must be recorded.
- DP-004 runs in the backend, against the live server validation through a real
  MCP client, instead of in `packages/agent` against JSON Schema.
- DP-005 enforces the parts that already agree (names, parameters, required
  parameters, hints) instead of being entirely report-only.
- The template replay check (COMPATIBILITY gate 5) landed with DP-001.

## Phase 1 results

DP-101 through DP-107 are implemented locally. The user's request authorizes
implementation of Phase 1; recommendations D-04, D-05, D-06 and D-09 are prepared
for review, without recording an approval that has not been received. Deployment,
subscriber communication and the CLI release remain separate owner actions.

- **DP-101:** MCP callback list/day activity use the dashboard's member filters.
  Contacts-by-outcome narrows both matching and returned latest-call facts to
  that member's calls; personal and organization ownership remain distinct.
- **DP-102:** manual lead add/delete and status transitions verify current
  administrator authority in their services. Every campaign analytics entry
  point checks ownership and membership there; adapter checks remain. CRM sync
  and inbound contact events keep the workspace-checked `addContactToCampaign`
  system path.
- **DP-103:** call reads use `callRecordingData`, the event recording projection,
  with the latest public mp3 or no URL; encrypted archive URLs are never returned.
- **DP-104:** optional `idempotencyKey` goes through `startCallForClient` with
  `agent_mcp`; REST defaults remain `agent_api`. MCP keys use authenticated user
  plus workspace and cannot meet integration keys. Unkeyed output is unchanged;
  keyed output adds `idempotent_replayed`. The CLI flag is ready in source.
- **DP-105:** `cancel_ai_voice_agent_call` and source CLI `voice-agents cancel-call`
  use atomic `cancelQueued`, with explicit confirmation and member restriction.
- **DP-106:** bulk DNC inserts return only new rows and reuse `publishDncCreated`;
  duplicates and racing requests emit no new event. Existing subscribers will
  receive events for bulk additions after rollout; announce that behavior first.
- **DP-107:** JSON refusals set `isError: true` without changing their text.
  HTTP exceptions become JSON errors retaining explicit codes; success payloads
  stay unchanged. The published CLI already reads this error shape and exits 1.
  No structured-output work from Phase 2 was introduced.

### Validation

- Backend: 369 tests, including 228 compatibility tests, green. Public API and
  published CLI fixtures are unchanged; the MCP baseline records only the new
  tool and optional key.
- Services: 2,198 tests green. Database: unit/contract suites green. Agent: 45
  tests green. CLI: four real-process tests with a stub MCP server cover
  confirmation, flag forwarding, JSON output and refusal exit code 1.
- Disposable PostgreSQL 17: nine contact-history tests, twelve client-key tests,
  34 dispatch/cancellation tests and one concurrent DNC event test, all green.
  All providers and event delivery are stubbed. Only the disposable database had
  its schema and existing DNC indexes applied; no application database was used.
- Typechecks for services, database, agent, CLI and ChatGPT app pass. Backend,
  orchestrator, agent and targeted CLI builds pass. `pnpm format:check` passes;
  repository lint retains only the existing warning backlog, with architecture
  boundaries unchanged. The first lint run found generated Attio declarations
  from an over-broad root CLI build; formatting those ignored build artifacts
  removes their errors without changing tracked Attio sources.
- An additional backend-wide `tsc -p tsconfig.json --noEmit` (including test
  files excluded by the normal build) still reports six existing test errors:
  four in `dialer.controller.spec.ts`, one in `public-api.contract.spec.ts` and
  one in `mcp.campaign-local-timezone.spec.ts`. These diagnostics predate Phase 1
  and the review corrections; the public contract test's line numbers shifted.
  No new Phase 1 test has a type error. Normal backend build and all 369 backend
  tests pass. `pnpm lint` exits zero with 144 existing warnings and zero errors.
- No production calls, messages or charges; no schema migration, credential
  change, version bump, deployment, merge or publication. Source CLI additions
  await the next approved release.
- Read-only staging verification remains pending an approved deployment.

The contract review also verifies Redis failure tolerance after authentication,
contact ownership and call filtering, analyzed AI-call fields, real cancellation
refusals and HTTP 500-to-200 webhook retries. CI compares the target snapshot
separately from PR snapshot freshness; fixed comparator fixtures cover nullable
unions, exclusive unions and new-property fallbacks. Template expression replay
and output-schema comparison remain explicitly deferred in TESTING-PLAN.md.

## Phase 2 results

Implemented in commit `32b69949` on branch `feat/developer-platform-phase-2`,
on top of PR #198. The request to work Phase 2 was taken as the go-ahead
for option C (D-01) with the fallback the DP-006 spike recommended: a generated
CommonJS copy of the schemas, not a second package. Nothing an existing client
receives changed: the MCP baseline, the Public API contract and the published
CLI 0.3.0 fixtures pass unmodified.

- **DP-202 — operation catalog.** `packages/agent/src/operations`: 78
  operations, one per matrix row, each with its policy (workspace, least
  authority, member scope, sensitivity, confirmation, idempotency, billing), the
  events it emits, its owning service method and its availability on the three
  interfaces — a route, tool or command, or missing with a plan, deferred with a
  decision, excluded with a reason. `TOOL_CATALOG` is derived from it and is
  identical to the hand-written one (42 entries, same order and fields). Tests:
  completeness, one owner per MCP tool, every cell declared, policy consistent
  with the MCP hints; the backend checks that every named service method,
  webhook event and public route exists (`mcp.catalog.spec.ts`).
- **DP-203 — one schema source.** The server's MCP input definitions moved
  verbatim into `packages/agent/src/schemas` (`…Shape`, with the `…Schema`
  objects the CLI and the ChatGPT app use built from them).
  `pnpm contracts:sync` writes a CommonJS-compatible copy of `src/schemas` and
  `src/operations` to `apps/backend/src/generated/agent-contracts` (relative
  imports without `.js`), and a test fails while it is stale. Every tool is
  registered as `@McpTool(catalogTool(name))`; `mcp.zod.ts` keeps only the
  handlers' input types and `McpFunc` lost about 690 lines of definitions. The
  drift report went from 155 differences to 0 and every kind is now enforced.
  The CLI and the ChatGPT app now validate with the server's exact schemas:
  seven of the eight constraint differences widen what they accept (`confirm`
  on two tools, three campaign filters, the length limits of `to`), one narrows
  to a limit the server already enforced (at most 11 `outcomes`), and 54
  parameter descriptions take the server's wording.
- **DP-201 — execution context.** `ExecutionContext` and its four factories in
  `@ringee/platform` (`fromIntegrationKey`, `fromPersonalKey`, `fromOAuthUser`,
  `fromClerkUser`). The Public API guard attaches one next to the resolved key;
  MCP (Streamable HTTP, SSE, connector URLs) and the ChatGPT endpoint build one
  per tool call and pass it as the handlers' third argument. Existing services
  still receive the plain two-field ownership context (`toOwnershipContext`), so
  behavior and persisted data are unchanged. Personal keys and OAuth read the
  member's role in the same single membership query
  (`OrganizationService.getActiveWorkspace`). `fromClerkUser` is ready for the
  dashboard and not wired (optional and gradual, as planned).
- **DP-205 — composition into services.** Workspace picker
  (`OrganizationService.listWorkspaces`), lead import from a job's own snapshot
  (`LeadSearchService.importFromJob`), analytics windows (`resolveDashboardRange`
  and `dayWindow`, which also take an offset), day activity
  (`DashboardService.getDayActivity`) and pipeline results
  (`PipelineResultsService.getResults`, a new service beside its sources because
  of their dependencies, which also re-checks the admin rule). MCP output is
  unchanged and the adapter keeps its checks as defense in depth. One
  implementation rises from 59.3% to 64.8% (WS-1, LD-3, AP-2).
- **DP-204 — structured results.** Every tool result also carries its JSON as
  `structuredContent` (refusals too, still `isError`); the text block is
  byte-for-byte what it was. `RingeeMcpClient` prefers it, so the CLI and the
  ChatGPT app stop depending on text parsing. The baseline records an
  `outputSchema` once a tool declares one, and the comparator checks outputs in
  the client's direction: a removed or no longer guaranteed property, a wider
  type or a removed schema is breaking (negative checks included).
- **DP-206 — generated documentation.** `pnpm docs:generate` writes, from the
  catalog: [parity-manifest.json](parity-manifest.json) (still read by
  `pnpm parity:report`), the coverage, matrix, exclusion and deferral tables of
  [PARITY-MATRIX.md](PARITY-MATRIX.md), [the MCP tool
  reference](generated/mcp-tools.md), [the CLI reference](generated/cli.md)
  (from the CLI's own command tree, with every flag) and
  [OpenAPI 3.1](generated/openapi.json) for every route, status, header and
  required response field of the consumer contract. Tests fail while any of it
  is stale.
- **DP-207 — blocking gates.** CI checks the backend copy and every generated
  document in a named step, and runs the parity report with `--strict`.
- **DP-208 — not started.** Optional; waits for D-14.

### Open after Phase 2

- **An `outputSchema` per tool (rest of DP-204).** Declaring one makes the
  server validate every success result (zod) and SDK clients validate it too
  (Ajv): a schema that misses one real output turns a working call into an
  error. Several handlers return service objects as they are, so each output
  contract needs fixtures of the handler's real output first. The baseline field,
  the comparator and its negative checks are ready for it, tool by tool; the
  Contacts pilot is the natural first.
- **New optional parameters on published tools (D-15).** DP-003 compares a
  new optional parameter with what the old schema accepted under its name. It
  is additive when the schema sets `additionalProperties: false`, or when the
  parameter accepts every value the old fallback accepted. The published input
  schemas leave `additionalProperties` unset and accept undeclared arguments,
  so a typed parameter added to one of them is breaking. Wave A serves the new
  filters through dedicated tools and keeps the inputs to the existing tools
  stable.
- **OpenAPI request bodies** list field names only: their types live in the
  routes' DTOs, not yet in the catalog. Response schemas cover everything the
  consumer contract guarantees.

### Validation

All run with CI's placeholder environment and no `.env`, no network and no
database; providers stubbed.

- Agent package: 65 tests (catalog, backend copy freshness, generated
  documentation, drift at zero, client prefers structured content). CLI: 6
  tests (reference freshness and coverage). Backend: 392 tests, including the
  unchanged MCP baseline, the published CLI 0.3.0 fixtures (116 calls), the
  Public API contract, the catalog checks, the execution-context wiring,
  structured content and the output-schema negative checks. Services: 2,223
  tests. Database: 110 (59 opt-in Postgres tests skipped, as in CI).
  Orchestrator: 5. Platform: 800 (11 new factory tests).
- Nest preview of the whole API graph resolves with the new providers
  (`PipelineResultsService`, the new `DashboardService` and `McpFunc`
  dependencies), and the worker's module spec passes.
- `pnpm build:backend` succeeds, and the compiled catalog loads from `dist` the
  way production runs it (78 operations, 42 tools, 42 registrations, zod
  resolved): the DP-006 runtime failure is gone. `Dockerfile.compose` already
  copies `apps/backend`, so the image needs no change (not built: no Docker
  here).
- All package typechecks pass. `pnpm lint`: 0 errors, 142 warnings (two fewer
  than before, none added). `pnpm format:check` passes. The parity report
  passes with `--strict`.
- No deployment, migration, credential change, version bump, merge or
  publication. The ChatGPT app and the MCP server change only at their next
  deploy.

## Phase 3 results

The request to work on Phase 3 selects Contacts for D-02. The changes are on
`feat/developer-platform-phase-2`, on top of the foundation commit.

- `ContactService` uses the authenticated execution context for contact search,
  call history, source attribution and confirmed deletion. Integration keys
  read at workspace level. MCP and CLI member reads show workspace contacts
  with the member's own call history. The catalog records the flat Public API
  response as `contacts.get` (CT-2) and the existing MCP/CLI activity response
  as `contacts.getActivity` (CT-12).
- Public `PUT /api/v1/contacts`, MCP `upsert_contact` and CLI
  `contacts upsert --phone +14155552671 --name "Jane Doe"` share the
  phone-keyed upsert. A repeated request reuses the contact and saves an
  initial note only on creation.
- Public `POST /api/v1/contacts/{contactId}/notes` accepts a body such as
  `{"content":"Follow up Friday"}` with a Custom Integration key. It accepts
  non-blank content up to 2,000 characters and returns `201` with `id`,
  `contactId`, `content` and `createdAt`.
  The same append is available through MCP `add_contact_note` and CLI
  `contacts note <contactId> --content "Follow up Friday"`. Each successful
  request adds a note. The `note.created` outbox entry is deduplicated by the
  stored note ID per subscriber.
- The [OpenAPI reference](generated/openapi.json), [MCP tool reference](generated/mcp-tools.md),
  [CLI reference](generated/cli.md) and [parity matrix](PARITY-MATRIX.md)
  reflect the pilot. The MCP baseline records two added tools. The Public API
  fixture adds the note route and retains the existing n8n entries.

### Validation

- 404 backend tests passed with the production HTTP and in-memory MCP test
  harnesses. Coverage includes n8n's public contract, the twelve template
  replays, additive MCP comparison and the 116 published CLI 0.3.0 calls. The
  follow-up tests cover output-schema regressions, revoked organization
  membership in ChatGPT MCP and blank upsert emails.
- 29 tests passed against disposable PostgreSQL 17 databases. They cover
  personal and organization isolation, admin and member call history,
  confirmed deletion, note event attribution, and concurrent upserts.
- The agent, source CLI, platform, services, database and orchestrator suites
  passed. The backend, database, orchestrator, agent and targeted CLI builds
  passed. The aggregate build stopped in the frontend's Google Fonts fetch.
- Type checks and formatting passed. Repository lint reported zero errors
  and 142 existing warnings. `pnpm parity:report --strict` passes and the
  drift report records zero schema differences.

Staging verification requires an approved deployment. The CLI commands are in
source pending a release decision (D-12). The phase ships without a new
capability flag or database migration.

## Phase 4 results

- **Wave A.** Public reads cover call dispositions, tags, contact lists and
  their entries, meetings, campaigns and their leads and reports, DNC, and the
  identity of the authenticated integration. Public call history accepts
  `campaign_id`, `agent_id` and multiple outcome or status values. MCP and CLI
  expose single call detail, call session lists, meeting and contact-list reads,
  AI voice agent detail and calls, and qualification templates. Exact DNC
  checks use the workspace list on all three interfaces.
- **Wave B.** Public, MCP and CLI share callback creation and lifecycle
  operations and meeting scheduling, editing and cancellation. Public
  integrations can add DNC numbers and campaign leads. DNC insertion emits
  `dnc.created` only for new entries. Campaign lead import requires a current
  organization admin and reuses contacts and campaign entries on retries.
- New REST bodies and responses use camelCase. Multi-word query parameters use
  snake_case. Campaign integration reads are workspace-wide. Person-based
  reads enforce campaign assignment and member scope where applicable.
  Integration identity responses contain the workspace and integration IDs.
- MCP adds 21 tools. The filtered reads use `search_calls`,
  `search_ai_voice_agents` and `query_call_analytics`. The CLI uses the new tools
  when the relevant flags are provided and retains its existing calls for the
  published flags. Phase 4 adds 24 REST routes, documented in the
  [OpenAPI reference](generated/openapi.json).
- Wave C requires decisions D-10 and D-11. Callback creation generates one
  callback per successful request. A client-supplied replay key for creation
  requires D-13. The existing `/v1/capabilities` response remains the rollout
  contract. Read-only staging verification requires deployment approval, and
  publication of the source CLI requires D-12.

### Validation

- All 525 backend tests passed, including the new HTTP and MCP contracts,
  the published n8n contract and template replay, and all 116 published CLI
  0.3.0 tool calls.
- All 2,236 service tests passed. They cover workspace and member isolation,
  live campaign authority, callback placement races and replay of callback
  completion. The 24 opt-in PostgreSQL tests passed against a disposable local
  database, including the shared AI agent filter for KPIs and time series and
  member scope on linked records in call detail.
- CodeRabbit reviewed the local Phase 4 diff and raised 12 observations. The
  follow-up fixed answered-call counts under the human-only filter, tested
  existing resources with a key from another workspace, and tightened member
  scope on meetings and callbacks linked to a call.
- The PR #201 review brought five more fixes. Under an AI voice agent filter,
  KPI callbacks follow CALL-016 attribution, and a period with more than
  20,000 exceptions asks for a shorter one. `outcome` now restricts every
  analytics block, as its description says, so the dashboard's outcome filter
  drives every widget. The per-member table honors a personal scope. An edit
  that does not move a meeting never rewrites its start or length. The catalog
  credits `CallbackService` with its ownership and future-time checks. Public
  bookings keep the MCP behavior (no availability check): requiring a free
  slot there is an owner decision, like MT-4. Database 118, services 2,238 and
  backend 525 tests pass, and the opt-in agent-filter suite passes on a
  disposable PostgreSQL 17.
- A CodeRabbit CLI pass over Phase 4 and those fixes (2026-12-15) brought
  three more. `get_call_session` opens only a member's own session, the ones
  `list_call_sessions` lists (`sessions.get` is now member-scoped). The KPIs'
  agent-filter exceptions skip callbacks the count leaves out (cancelled,
  another campaign's, another outcome's), so those cannot reach the 20,000
  limit. Each analytics test in the opt-in agent-filter suite now sets up its
  own calls. Seven findings did not hold. Integration keys are workspace
  principals with no member scope. Callback writes and call details are
  member-scoped in their services, and campaign reads check assignment. Each
  additional MCP tool has its own handler. `createMany` skips duplicate
  leads. The agent call's nested meeting is never serialized. Database 119,
  services 2,241 and backend 525 tests pass, and the opt-in suite passes with
  16 tests.
- The agent and CLI suites passed, along with lint, formatting and builds for
  the backend, orchestrator, database, agent and CLI.
- `pnpm parity:report --strict` passes. The generated OpenAPI, MCP and CLI
  references match the operation catalog, and the MCP drift report records
  zero differences.

## Phase 5 results

- **DP-501:** Repository, backend and agent contributor rules document the
  operation catalog workflow. The pull request template lists the checks for
  programmable operations.
- **DP-502:** `pnpm parity:check` checks registered Nest routes, MCP tools and
  actual Commander commands against the catalog in both directions. The
  existing `/v1/sdk` routes use the Dialer SDK's contract. CLI infrastructure
  commands have explicit reasons, and catalog exclusions require a reason.
  The existing tests and the named CI parity step run these checks.
- **DP-503:** Three quickstarts and guides to errors, webhooks and idempotency
  are linked from the [developer platform index](README.md#developer-guides).
- **DP-504:** The source CLI can call a tool by name with JSON arguments.
  Sensitive, destructive and confirmation-required catalog operations need
  `--yes`. For other server-advertised tools, the CLI checks their read-only
  hints. Generic calls and legacy tool results print business refusal objects
  under `--json` with exit code 1.
  Curated help reads the catalog, and retired UUID variables warn on stderr
  and yield to an explicit API key or a saved login. The
  [0.4.0 release notes](../../apps/agent-cli/CHANGELOG.md) are ready for D-12.
  The root CLI scripts now select the CLI workspace by path.
- **DP-505:** The server instructions list confirmation, billing and
  organization authority from the MCP operations' policies. Assistant-facing
  text no longer refers to the retired `start_call` tool. The MCP contract
  snapshot records the wording changes.

### Validation

- 528 backend, 68 agent and 21 CLI tests pass locally, along with 13 webhook
  contract tests. The MCP contract comparison covers all 65 tools and records
  changes to the server instructions and the `search_contacts` description.
- `pnpm parity:check` detects an undeclared route, tool or command and an
  exclusion with a blank reason. Eligible availability is 100% for Public API,
  98.3% for CLI and 100% for MCP.
- Lint, formatting, generated reference checks and the backend, agent and CLI
  builds pass. Agent, CLI and ChatGPT app typechecks pass.

The optional integration request log (DP-506) requires a table and a migration
decision. Production rollout, read-only staging verification and CLI publishing
are tracked separately from this local implementation.

## Tasks

| ID     | Task                                               | Phase | Status                                                      | PR  |
| ------ | -------------------------------------------------- | ----- | ----------------------------------------------------------- | --- |
| DP-001 | Public API consumer contract fixture and suite     | 0     | Done (with template replay)                                 |     |
| DP-002 | Webhook contract suite                             | 0     | Done                                                        |     |
| DP-003 | MCP schema baseline and additive-only checker      | 0     | Done                                                        |     |
| DP-004 | Published CLI 0.3.0 fixtures                       | 0     | Done                                                        |     |
| DP-005 | Schema and catalog drift report                    | 0     | Done                                                        |     |
| DP-006 | Backend import spike for agent-package schemas     | 0     | Done: not viable as is; fallback recorded                   |     |
| DP-007 | Parity manifest v0 and report                      | 0     | Done                                                        |     |
| DP-008 | Documentation corrections (AUDIT D-01…D-07)        | 0     | Done for D-01…D-06; D-07 is in another repo                 |     |
| DP-101 | MCP read semantics for members                     | 1     | Implemented and tested locally                              |     |
| DP-102 | Authority into campaign services                   | 1     | Implemented and tested locally                              |     |
| DP-103 | MCP recording reference                            | 1     | Implemented and tested locally                              |     |
| DP-104 | Idempotency key for MCP/CLI AI call starts         | 1     | Implemented and tested locally                              |     |
| DP-105 | MCP tool to cancel a queued AI call                | 1     | Implemented and tested locally                              |     |
| DP-106 | DNC bulk events                                    | 1     | Implemented and tested locally                              |     |
| DP-107 | MCP error model                                    | 1     | Implemented and tested locally                              |     |
| DP-201 | Execution context and factories                    | 2     | Implemented and tested locally                              |     |
| DP-202 | Operation catalog                                  | 2     | Implemented and tested locally                              |     |
| DP-203 | Backend MCP derived from the catalog               | 2     | Implemented and tested locally                              |     |
| DP-204 | Structured MCP results                             | 2     | Structured content done; output schemas open                |     |
| DP-205 | Composition moved into services                    | 2     | Done. Offset available in `query_call_analytics` in Wave A. |     |
| DP-206 | Documentation generators                           | 2     | Implemented and tested locally                              |     |
| DP-207 | Gates blocking                                     | 2     | Implemented locally (CI steps)                              |     |
| DP-208 | Split `McpFunc` per resource (optional)            | 2     | Not started                                                 |     |
| DP-3xx | Contacts pilot                                     | 3     | Implemented locally                                         |     |
| DP-4Ax | Wave A operations                                  | 4     | Implemented locally                                         |     |
| DP-4Bx | Wave B operations (callbacks first)                | 4     | Implemented locally                                         |     |
| DP-501 | `AGENTS.md` rule and PR checklist                  | 5     | Implemented locally                                         |     |
| DP-502 | CI rules for undeclared adapters                   | 5     | Implemented locally                                         |     |
| DP-503 | Developer quickstarts and guides                   | 5     | Implemented locally                                         |     |
| DP-504 | CLI improvements and 0.4.0 release notes           | 5     | Implemented locally. Release awaits D-12.                   |     |
| DP-505 | MCP descriptions and instructions from the catalog | 5     | Implemented locally                                         |     |
| DP-506 | Public API request log (optional)                  | 5     | Awaits a decision on the table and migration                |     |

## Decisions

| ID   | Decision                                                     | Status                             | Date       | Outcome                                                               |
| ---- | ------------------------------------------------------------ | ---------------------------------- | ---------- | --------------------------------------------------------------------- |
| D-01 | Architecture option C, catalog in `packages/agent`           | Implemented on request; confirm    | 2026-12-10 | Option C; backend compiles a generated CommonJS copy (DP-006)         |
| D-02 | Pilot resource                                               | Implemented on request             | 2026-12-10 | Contacts                                                              |
| D-03 | Naming for new public routes                                 | Applied in Phase 4                 | 2026-12-11 | camelCase bodies and responses, snake_case query parameters.          |
| D-04 | MCP refusals as `isError`, CLI exit code 1                   | Prepared; rollout approval pending | 2026-12-10 | isError with existing ok/error; CLI exit 1                            |
| D-05 | Member read semantics for contacts-by-outcome and aggregates | Prepared; rollout approval pending | 2026-12-10 | Outcome matching and latest call narrowed to member                   |
| D-06 | `dnc.created` for bulk adds                                  | Prepared; rollout approval pending | 2026-12-10 | Event per inserted number; notify subscribers before rollout          |
| D-07 | Calling templates versus `queuedCalls`                       | Pending                            |            |                                                                       |
| D-08 | Integration keys when the creator is blocked or leaves       | Pending                            |            |                                                                       |
| D-09 | Idempotency scope for personal keys                          | Prepared; rollout approval pending | 2026-12-10 | Authenticated user + workspace; separate integration namespace        |
| D-10 | Public exposure of sensitive groups; dialer link on MCP/CLI  | Pending                            |            |                                                                       |
| D-11 | Webhook subscription API (with manual migration)             | Pending                            |            |                                                                       |
| D-12 | CLI release policy and publish approval                      | Pending                            |            |                                                                       |
| D-13 | Callback external id (with manual migration)                 | Pending                            |            |                                                                       |
| D-14 | Split `McpFunc` per resource                                 | Pending                            |            |                                                                       |
| D-15 | New optional parameters on published MCP tools               | Product decision pending           |            | Optional properties must preserve the old fallback's accepted values. |

## Risks

| Risk                                                                  | Likelihood | Impact | Mitigation                                                                                | Owner |
| --------------------------------------------------------------------- | ---------- | ------ | ----------------------------------------------------------------------------------------- | ----- |
| A change breaks the published n8n node or a template                  | Medium     | High   | Phase 0 contract suites (live once merged); additive-only rule                            |       |
| Exposing an older service drops an authority check                    | Medium     | High   | DP-102 and the authorization matrix before new exposure                                   |       |
| Duplicate paid AI calls on MCP/CLI retries                            | Medium     | High   | DP-104                                                                                    |       |
| Backend cannot consume the ESM agent package                          | Resolved   | Medium | Generated CommonJS copy with a freshness test (DP-203)                                    |       |
| A merge to `main` publishes the CLI or deploys unexpectedly           | Low        | High   | No version bump without D-12; no merge without approval                                   |       |
| Catalog becomes one more copy instead of the source                   | Low        | Medium | MCP tools are registered from it (DP-203); DP-502 extends that to routes and commands     |       |
| A wrong output schema turns working MCP calls into errors             | Medium     | High   | No `outputSchema` until each has fixtures of the real handler output (Phase 2 open item)  |       |
| Optional MCP parameters can change how existing calls are interpreted | Exists     | Medium | Keep published MCP tools stable where input behavior changes.                             |       |
| Parallel sessions conflict in `mcp.func.ts`                           | High       | Low    | Sequence PRs or DP-208 first                                                              |       |
| Template gate (`queuedCalls === false`) blocks customer calls         | Exists     | Medium | Decision D-07; the template replay check now fails if `queuedCalls` is flipped to hide it |       |
| Setup skill sends users to a retired URL (AUDIT D-08)                 | Exists     | Medium | Owner decision on the skill text                                                          |       |

## Change log

| Date       | Change                                                                                                                                                                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-10 | Audit, parity matrix, architecture, compatibility baseline, plan and testing plan written                                                                                                                                                                             |
| 2026-12-10 | Phase 0: contract gates DP-001…DP-005 with negative checks, parity manifest and report (DP-007), build spike verdict (DP-006), documentation corrections AUDIT D-01…D-06 (DP-008); new finding AUDIT D-08                                                             |
| 2026-12-10 | Phase 1 implemented locally: member reads, service authority, recording references, keyed starts, queued cancellation, DNC bulk events and MCP errors; four recommendations prepared for rollout review                                                               |
| 2026-12-10 | Phase 2 implemented locally: operation catalog, one schema source compiled by the backend from a generated copy, execution context, composition into services, structured MCP results, generated references and OpenAPI, blocking gates; output schemas and D-15 open |
| 2026-12-10 | PR #199 review: CLI reference names `--yes` only where declared; OpenAPI 400/422 error shapes and the `audio/mpeg` recording; AP-3 service and member scope                                                                                                           |
| 2026-12-10 | Phase 3 Contacts pilot: shared execution context, confirmed deletion, upsert and notes on all eligible interfaces, and generated references                                                                                                                           |
| 2026-12-15 | Phase 5: parity enforcement, developer guides, generic CLI tool invocation and MCP instructions from catalog policy                                                                                                                                                   |
