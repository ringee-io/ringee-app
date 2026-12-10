# Progress

Tracker for the developer platform initiative. Update it in the same pull request
as the work it records.

## Status

| Phase                   | Status                                                       | Notes                                                                                                 |
| ----------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Audit and plan          | Done 2026-12-10                                              | This folder                                                                                           |
| 0 — Baselines and gates | Done 2026-12-10, on branch `feat/developer-platform-phase-0` | Not committed or merged yet. Docker image part of DP-006 not verified (Docker daemon unavailable)     |
| 1 — Integrity alignment | Implemented locally 2026-12-10                               | DP-101…DP-107; four recommendations prepared; rollout approval pending                                |
| 2 — Foundation          | Not started                                                  | Needs D-01. DP-203 must use a fallback: the backend cannot import the agent package as it is (DP-006) |
| 3 — Contacts pilot      | Not started                                                  | Needs D-02                                                                                            |
| 4 — Expansion waves     | Not started                                                  | Wave C needs D-10 / D-11                                                                              |
| 5 — Enforcement and DX  | Not started                                                  | Release work needs D-12                                                                               |

## Milestones

| Milestone               | Criteria (from the plan)                                                                                    | Status                                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| M0 Gates live           | Five contract suites in CI, negative checks proven, drift report and spike verdict recorded                 | Met locally 2026-12-10; live in CI once the branch lands                 |
| M1 Integrity aligned    | No MCP/dashboard read deviations; replay-safe MCP start; MCP cancel; campaign writes authorized in services | Met locally 2026-12-10; staging verification pending deployment approval |
| M2 Foundation           | Catalog of 78 operations; one schema source; structured MCP results; OpenAPI; blocking gates                | Not started                                                              |
| M3 Pilot                | Contact cells ✅; n8n contract suite unchanged                                                              | Not started                                                              |
| M4 Wave A               | MCP/CLI ≥ 90%, Public API ≥ 70% availability                                                                | Not started                                                              |
| M5 Wave B + enforcement | Public ≥ 85%, MCP/CLI ≥ 95%, one implementation ≥ 90%, consistent on all three ≥ 60%                        | Not started                                                              |

## Metrics

Computed by `pnpm parity:report` from [parity-manifest.json](parity-manifest.json)
since 2026-12-10 (the first row was computed by hand from
[PARITY-MATRIX.md](PARITY-MATRIX.md); the script reproduces it exactly).
Availability is over operations eligible now; "consistent on all three" is over
the 41 operations eligible on every interface.

| Date       | Source         | Public API | CLI   | MCP   | Pairs available | Available on all three | Consistent on all three | One implementation |
| ---------- | -------------- | ---------- | ----- | ----- | --------------- | ---------------------- | ----------------------- | ------------------ |
| 2026-12-10 | Audit (hand)   | 51.2%      | 73.3% | 76.7% | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |
| 2026-12-10 | Manifest v0    | 51.2%      | 73.3% | 76.7% | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |
| 2026-12-10 | Phase 1 source | 51.2%      | 75.0% | 78.3% | 69.9%           | 34.1%                  | 24.4%                   | 59.3%              |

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
| Catalog CLI examples                 | DP-008 | `packages/agent/src/contracts/catalog-cli.test.ts`                                                                          | 3     | Yes                                                                                         | `workspaces list` is not a command                                                                                                                       |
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
| D-05    | `packages/agent/src/tools/catalog.ts`, now guarded by `catalog-cli.test.ts`                                                                                                          |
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

## Tasks

| ID     | Task                                               | Phase | Status                                      | PR  |
| ------ | -------------------------------------------------- | ----- | ------------------------------------------- | --- |
| DP-001 | Public API consumer contract fixture and suite     | 0     | Done (with template replay)                 |     |
| DP-002 | Webhook contract suite                             | 0     | Done                                        |     |
| DP-003 | MCP schema baseline and additive-only checker      | 0     | Done                                        |     |
| DP-004 | Published CLI 0.3.0 fixtures                       | 0     | Done                                        |     |
| DP-005 | Schema and catalog drift report                    | 0     | Done                                        |     |
| DP-006 | Backend import spike for agent-package schemas     | 0     | Done: not viable as is; fallback recorded   |     |
| DP-007 | Parity manifest v0 and report                      | 0     | Done                                        |     |
| DP-008 | Documentation corrections (AUDIT D-01…D-07)        | 0     | Done for D-01…D-06; D-07 is in another repo |     |
| DP-101 | MCP read semantics for members                     | 1     | Implemented and tested locally              |     |
| DP-102 | Authority into campaign services                   | 1     | Implemented and tested locally              |     |
| DP-103 | MCP recording reference                            | 1     | Implemented and tested locally              |     |
| DP-104 | Idempotency key for MCP/CLI AI call starts         | 1     | Implemented and tested locally              |     |
| DP-105 | MCP tool to cancel a queued AI call                | 1     | Implemented and tested locally              |     |
| DP-106 | DNC bulk events                                    | 1     | Implemented and tested locally              |     |
| DP-107 | MCP error model                                    | 1     | Implemented and tested locally              |     |
| DP-201 | Execution context and factories                    | 2     | Not started                                 |     |
| DP-202 | Operation catalog                                  | 2     | Not started                                 |     |
| DP-203 | Backend MCP derived from the catalog               | 2     | Not started                                 |     |
| DP-204 | Structured MCP results                             | 2     | Not started                                 |     |
| DP-205 | Composition moved into services                    | 2     | Not started                                 |     |
| DP-206 | Documentation generators                           | 2     | Not started                                 |     |
| DP-207 | Gates blocking                                     | 2     | Not started                                 |     |
| DP-208 | Split `McpFunc` per resource (optional)            | 2     | Not started                                 |     |
| DP-3xx | Contacts pilot                                     | 3     | Not started                                 |     |
| DP-4Ax | Wave A operations                                  | 4     | Not started                                 |     |
| DP-4Bx | Wave B operations (callbacks first)                | 4     | Not started                                 |     |
| DP-501 | `AGENTS.md` rule and PR checklist                  | 5     | Not started                                 |     |
| DP-502 | CI rules for undeclared adapters                   | 5     | Not started                                 |     |
| DP-503 | Developer quickstarts and guides                   | 5     | Not started                                 |     |
| DP-504 | CLI improvements and 0.4.0 release notes           | 5     | Not started                                 |     |
| DP-505 | MCP descriptions and instructions from the catalog | 5     | Not started                                 |     |
| DP-506 | Public API request log (optional)                  | 5     | Not started                                 |     |

## Decisions

| ID   | Decision                                                     | Status                             | Date       | Outcome                                                        |
| ---- | ------------------------------------------------------------ | ---------------------------------- | ---------- | -------------------------------------------------------------- |
| D-01 | Architecture option C, catalog in `packages/agent`           | Pending                            |            |                                                                |
| D-02 | Pilot resource (Contacts recommended)                        | Pending                            |            |                                                                |
| D-03 | Naming for new public routes                                 | Pending                            |            |                                                                |
| D-04 | MCP refusals as `isError`, CLI exit code 1                   | Prepared; rollout approval pending | 2026-12-10 | isError with existing ok/error; CLI exit 1                     |
| D-05 | Member read semantics for contacts-by-outcome and aggregates | Prepared; rollout approval pending | 2026-12-10 | Outcome matching and latest call narrowed to member            |
| D-06 | `dnc.created` for bulk adds                                  | Prepared; rollout approval pending | 2026-12-10 | Event per inserted number; notify subscribers before rollout   |
| D-07 | Calling templates versus `queuedCalls`                       | Pending                            |            |                                                                |
| D-08 | Integration keys when the creator is blocked or leaves       | Pending                            |            |                                                                |
| D-09 | Idempotency scope for personal keys                          | Prepared; rollout approval pending | 2026-12-10 | Authenticated user + workspace; separate integration namespace |
| D-10 | Public exposure of sensitive groups; dialer link on MCP/CLI  | Pending                            |            |                                                                |
| D-11 | Webhook subscription API (with manual migration)             | Pending                            |            |                                                                |
| D-12 | CLI release policy and publish approval                      | Pending                            |            |                                                                |
| D-13 | Callback external id (with manual migration)                 | Pending                            |            |                                                                |
| D-14 | Split `McpFunc` per resource                                 | Pending                            |            |                                                                |

## Risks

| Risk                                                          | Likelihood | Impact | Mitigation                                                                                | Owner |
| ------------------------------------------------------------- | ---------- | ------ | ----------------------------------------------------------------------------------------- | ----- |
| A change breaks the published n8n node or a template          | Medium     | High   | Phase 0 contract suites (live once merged); additive-only rule                            |       |
| Exposing an older service drops an authority check            | Medium     | High   | DP-102 and the authorization matrix before new exposure                                   |       |
| Duplicate paid AI calls on MCP/CLI retries                    | Medium     | High   | DP-104                                                                                    |       |
| Backend cannot consume the ESM agent package                  | Confirmed  | Medium | DP-006 verdict: generated CommonJS copy (or a format-neutral package) before DP-203       |       |
| A merge to `main` publishes the CLI or deploys unexpectedly   | Low        | High   | No version bump without D-12; no merge without approval                                   |       |
| Catalog becomes one more copy instead of the source           | Medium     | Medium | DP-203 and DP-502 make adapters derive from it                                            |       |
| Parallel sessions conflict in `mcp.func.ts`                   | High       | Low    | Sequence PRs or DP-208 first                                                              |       |
| Template gate (`queuedCalls === false`) blocks customer calls | Exists     | Medium | Decision D-07; the template replay check now fails if `queuedCalls` is flipped to hide it |       |
| Setup skill sends users to a retired URL (AUDIT D-08)         | Exists     | Medium | Owner decision on the skill text                                                          |       |

## Change log

| Date       | Change                                                                                                                                                                                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-10 | Audit, parity matrix, architecture, compatibility baseline, plan and testing plan written                                                                                                                 |
| 2026-12-10 | Phase 0: contract gates DP-001…DP-005 with negative checks, parity manifest and report (DP-007), build spike verdict (DP-006), documentation corrections AUDIT D-01…D-06 (DP-008); new finding AUDIT D-08 |
| 2026-12-10 | Phase 1 implemented locally: member reads, service authority, recording references, keyed starts, queued cancellation, DNC bulk events and MCP errors; four recommendations prepared for rollout review   |
