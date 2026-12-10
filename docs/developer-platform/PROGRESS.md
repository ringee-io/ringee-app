# Progress

Tracker for the developer platform initiative. Update it in the same pull request
as the work it records.

## Status

| Phase                   | Status                                                       | Notes                                                                                                 |
| ----------------------- | ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------- |
| Audit and plan          | Done 2026-12-10                                              | This folder                                                                                           |
| 0 — Baselines and gates | Done 2026-12-10, on branch `feat/developer-platform-phase-0` | Not committed or merged yet. Docker image part of DP-006 not verified (Docker daemon unavailable)     |
| 1 — Integrity alignment | Not started                                                  | DP-101, DP-106, DP-107 also need decisions D-05, D-06, D-04                                           |
| 2 — Foundation          | Not started                                                  | Needs D-01. DP-203 must use a fallback: the backend cannot import the agent package as it is (DP-006) |
| 3 — Contacts pilot      | Not started                                                  | Needs D-02                                                                                            |
| 4 — Expansion waves     | Not started                                                  | Wave C needs D-10 / D-11                                                                              |
| 5 — Enforcement and DX  | Not started                                                  | Release work needs D-12                                                                               |

## Milestones

| Milestone               | Criteria (from the plan)                                                                                    | Status                                                   |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| M0 Gates live           | Five contract suites in CI, negative checks proven, drift report and spike verdict recorded                 | Met locally 2026-12-10; live in CI once the branch lands |
| M1 Integrity aligned    | No MCP/dashboard read deviations; replay-safe MCP start; MCP cancel; campaign writes authorized in services | Not started                                              |
| M2 Foundation           | Catalog of 78 operations; one schema source; structured MCP results; OpenAPI; blocking gates                | Not started                                              |
| M3 Pilot                | Contact cells ✅; n8n contract suite unchanged                                                              | Not started                                              |
| M4 Wave A               | MCP/CLI ≥ 90%, Public API ≥ 70% availability                                                                | Not started                                              |
| M5 Wave B + enforcement | Public ≥ 85%, MCP/CLI ≥ 95%, one implementation ≥ 90%, consistent on all three ≥ 60%                        | Not started                                              |

## Metrics

Computed by `pnpm parity:report` from [parity-manifest.json](parity-manifest.json)
since 2026-12-10 (the first row was computed by hand from
[PARITY-MATRIX.md](PARITY-MATRIX.md); the script reproduces it exactly).
Availability is over operations eligible now; "consistent on all three" is over
the 41 operations eligible on every interface.

| Date       | Source       | Public API | CLI   | MCP   | Pairs available | Available on all three | Consistent on all three | One implementation |
| ---------- | ------------ | ---------- | ----- | ----- | --------------- | ---------------------- | ----------------------- | ------------------ |
| 2026-12-10 | Audit (hand) | 51.2%      | 73.3% | 76.7% | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |
| 2026-12-10 | Manifest v0  | 51.2%      | 73.3% | 76.7% | 68.7%           | 31.7%                  | 19.5%                   | 50.0%              |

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
| DP-101 | MCP read semantics for members                     | 1     | Not started                                 |     |
| DP-102 | Authority into campaign services                   | 1     | Not started                                 |     |
| DP-103 | MCP recording reference                            | 1     | Not started                                 |     |
| DP-104 | Idempotency key for MCP/CLI AI call starts         | 1     | Not started                                 |     |
| DP-105 | MCP tool to cancel a queued AI call                | 1     | Not started                                 |     |
| DP-106 | DNC bulk events                                    | 1     | Not started                                 |     |
| DP-107 | MCP error model                                    | 1     | Not started                                 |     |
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

| ID   | Decision                                                     | Status  | Date | Outcome |
| ---- | ------------------------------------------------------------ | ------- | ---- | ------- |
| D-01 | Architecture option C, catalog in `packages/agent`           | Pending |      |         |
| D-02 | Pilot resource (Contacts recommended)                        | Pending |      |         |
| D-03 | Naming for new public routes                                 | Pending |      |         |
| D-04 | MCP refusals as `isError`, CLI exit code 1                   | Pending |      |         |
| D-05 | Member read semantics for contacts-by-outcome and aggregates | Pending |      |         |
| D-06 | `dnc.created` for bulk adds                                  | Pending |      |         |
| D-07 | Calling templates versus `queuedCalls`                       | Pending |      |         |
| D-08 | Integration keys when the creator is blocked or leaves       | Pending |      |         |
| D-09 | Idempotency scope for personal keys                          | Pending |      |         |
| D-10 | Public exposure of sensitive groups; dialer link on MCP/CLI  | Pending |      |         |
| D-11 | Webhook subscription API (with manual migration)             | Pending |      |         |
| D-12 | CLI release policy and publish approval                      | Pending |      |         |
| D-13 | Callback external id (with manual migration)                 | Pending |      |         |
| D-14 | Split `McpFunc` per resource                                 | Pending |      |         |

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
