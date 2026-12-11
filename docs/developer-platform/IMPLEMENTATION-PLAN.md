# Implementation plan: Ringee developer platform

Incremental plan for the architecture in [ARCHITECTURE.md](ARCHITECTURE.md).
Compatibility gates come first, then integrity fixes to what already exists,
then the shared foundation, then one resource migrated end to end, then the
rest in waves. **Nothing in this plan starts without the owner's approval**, and
the decisions in §7 gate specific phases.

## 0. Summary

| Phase | Objective                                                                                                   | Effort (engineer-days) | Complexity  | Depends on                  | Runtime behavior change         |
| ----- | ----------------------------------------------------------------------------------------------------------- | ---------------------- | ----------- | --------------------------- | ------------------------------- |
| 0     | Baselines, compatibility gates, doc corrections, build spike                                                | 7–10                   | Low–medium  | —                           | None                            |
| 1     | Integrity and authorization alignment of existing operations                                                | 8–12                   | Medium      | Phase 0 gates               | Small, listed per task          |
| 2     | Foundation: execution context, operation catalog, one schema source, structured MCP results, generated docs | 14–20                  | Medium–high | Phase 0 (spike, drift test) | Additive only                   |
| 3     | Vertical pilot: Contacts on all three interfaces                                                            | 6–9                    | Medium      | Phase 2 (catalog, context)  | Additive (new tools and routes) |
| 4     | Expansion waves A (reads), B (writes), C (sensitive, after decisions)                                       | A 8–12, B 10–14, C TBD | Medium      | Phase 3                     | Additive                        |
| 5     | Enforcement and developer experience                                                                        | 5–8                    | Low–medium  | Phase 2; finishes after 4B  | Additive                        |

Total without wave C: **58–85 engineer-days**; about 7–10 calendar weeks with
two engineers working the parallel tracks in §3. Wave C is sized after its
decisions (the webhook subscription API alone is 8–12 days plus a manual
migration).

## 1. Ground rules for every phase

- Additive only. No existing route, tool, command, field, status, error code,
  event or credential changes meaning ([COMPATIBILITY.md](COMPATIBILITY.md) §1).
- The compatibility gates of Phase 0 must be green on every pull request.
- No database migration in phases 0–4 except where a decision explicitly
  approves one (D-11, D-13); migrations stay manual and outside Actions.
- No real calls, messages or charges in tests: providers are stubbed; Postgres
  suites stay opt-in and local.
- No merge to `main` without explicit approval (it deploys production and runs
  the npm publish workflow). No CLI version bump without an approved release.
- One pull request per task ID, small enough to revert alone.

## 2. Phases

### Phase 0 — Baselines, gates and corrections (no runtime change)

**Objective.** Make the current contracts machine-checked before anything moves.

**Scope**

| ID     | Task                                                                                                                                                                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DP-001 | Public API consumer contract fixture built from COMPATIBILITY §3 (routes, methods, statuses, headers, required response fields, error codes, capability keys and values, pagination maxima) and a suite that runs it over the existing HTTP harness |
| DP-002 | Webhook contract suite: event names (event spec and Prisma enum agree), envelope fields, a sign-then-verify vector for `Ringee-Signature`, header names                                                                                             |
| DP-003 | MCP baseline: generate a JSON snapshot of the 41 tools (name, JSON Schema of input via `z.toJSONSchema`, annotations, description hash) and an additive-only checker                                                                                |
| DP-004 | Published CLI 0.3.0 fixtures: every tool call the 0.3.0 bundle can make, with representative arguments, validated against the current server input schemas                                                                                          |
| DP-005 | Drift report: backend `mcp.zod.ts` against `packages/agent/src/schemas` (JSON Schema per tool) and `TOOL_CATALOG` against the backend decorators (names, annotations). Report-only; every difference recorded with which side wins                  |
| DP-006 | Spike (throwaway branch): the backend imports agent-package schemas; prove `build:backend`, the DI preview spec, `require.resolve` from `dist` and the Docker image; record the verdict and the fallback if it fails                                |
| DP-007 | Parity manifest v0: the matrix rows as data plus a `parity:report` script that prints the coverage table; report-only CI job                                                                                                                        |
| DP-008 | Documentation corrections from AUDIT D-01…D-06 (and an optional docs-only PR for D-07 in the n8n repository)                                                                                                                                        |

**Affected files.** `apps/backend/src/api/routes/public-api.http.spec.ts` and new
`*.contract.spec.ts` next to it; new spec under `apps/backend/src/mcp/`;
`packages/agent/src/**/*.test.ts`; a new script under `scripts/`;
`docs/engineering/{WORKSPACES,INTEGRATIONS,BUSINESS_RULES}.md`;
`packages/agent/AGENTS.md`; `.github/workflows/ci.yml` (report-only steps).

**Technical approach.** Reuse the HTTP harness that already mounts the public
controllers with stub services (it never boots `AppModule`, so the dial loop
stays stopped). Fixtures are JSON files reviewed like code. The MCP snapshot is
produced from `McpToolsRepository.getAllTools()` in a backend spec. Known
deviations (for example B-05) go in an allowlist that names the task fixing them.

**Dependencies.** None. All tasks run in parallel.

**Risks and mitigations.** Baselines could freeze current bugs as contract →
explicit allowlist entries with an owning task. ESM/CJS spike fails → fallback
recorded (dual-built schema folder or generated CommonJS copy) before Phase 2.

**Required tests.** The suites themselves, plus one negative check per suite: a
deliberately removed field or tightened schema must fail.

**Acceptance criteria.** Five suites run in CI; the negative checks fail as
expected; drift report and spike verdict attached to [PROGRESS.md](PROGRESS.md);
documentation no longer contradicts the code.

**Rollback.** Tests and docs only: revert the PR.

### Phase 1 — Integrity and authorization alignment

**Objective.** Fix what is wrong in existing operations before building on them.

| ID     | Task                                                                                                                                                                                                                                                                                                                         | Behavior change                                |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| DP-101 | Align MCP read semantics for organization members with the dashboard routes (callback list and the callbacks in day activity), and apply decision D-05 to contacts-by-outcome                                                                                                                                                | Members see what the dashboard shows them      |
| DP-102 | Move authority into services: `CampaignService.addLeadsManually`, `deleteLead`, `CampaignConfigService.transitionStatus`, ownership and membership for campaign analytics. Keep adapter checks. System flows (CRM sync, inbound `contact.upserted` into `addContactToCampaign`) keep a system path without a user role check | None for allowed callers                       |
| DP-103 | MCP call reads return the same recording reference events use, or none                                                                                                                                                                                                                                                       | The field becomes usable                       |
| DP-104 | Optional `idempotencyKey` on `start_ai_voice_agent_call` through `startCallForClient`, with an additive dispatch-source parameter (MCP keeps `agent_mcp`) and a personal-key scope (D-09); CLI flag ships with the next CLI release                                                                                          | Additive input                                 |
| DP-105 | New MCP tool `cancel_ai_voice_agent_call` over `VoiceAgentCallService.cancelQueued` (MCP already queues calls but cannot withdraw them)                                                                                                                                                                                      | Additive tool                                  |
| DP-106 | DNC bulk adds: apply decision D-06 (emit `dnc.created` per number, or document)                                                                                                                                                                                                                                              | Possibly new events                            |
| DP-107 | Error model: apply decision D-04 (refusals as `isError: true` with `ok` and `error` kept)                                                                                                                                                                                                                                    | Exit codes and assistant behavior, if approved |

**Affected files.** `apps/backend/src/mcp/mcp.func.ts`, `mcp.zod.ts` and
`packages/agent/src/schemas/voice-agents.ts` (kept in step until Phase 2);
`packages/services/src/services/{campaign.service.ts,outbound/campaign-config.service.ts,outbound/callback.service.ts,voice-agents/voice-agent-call.service.ts}`;
`packages/agent/src/tools/catalog.ts`; `apps/agent-cli/src/commands/voice-agents.ts`.

**Dependencies.** Phase 0 suites green. DP-101, DP-106, DP-107 wait for their
decisions. Tasks are independent of each other.

**Risks and mitigations.** Members lose visibility they had over MCP → intended;
note in release notes. Authority checks break an internal caller → list every
caller of each method first (`grep`), add the system path, cover with tests.
Idempotency scopes collide → namespaced keys and a test that an integration key
and a personal key with the same client value never match.

**Required tests.** Authorization matrix for each touched operation
([TESTING-PLAN.md](TESTING-PLAN.md) §5); idempotent replay, race and key reuse for
MCP starts with a stubbed provider; contract suites unchanged; published CLI
fixtures pass.

**Acceptance criteria.** No known member-visibility deviation between MCP and
the dashboard; MCP start is replay-safe with a key; queued MCP calls can be
cancelled from MCP; campaign writes are refused by the service for a member even
when called without the adapter check; zero changes in the Public API contract
suite.

**Rollback.** Each task reverts alone. DP-104 and DP-105 are additive and unused
until a client sends the new input or calls the new tool.

### Phase 2 — Foundation

**Objective.** One contract source, one context, structured results, generated
documentation, blocking parity CI.

| ID     | Task                                                                                                                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DP-201 | `ExecutionContext` and its four factories in `@ringee/platform` (ARCHITECTURE §4.1); wire them in `CustomIntegrationApiKeyGuard`, `McpService` (both transports) and the ChatGPT MCP controller; existing `OwnershipContext` signatures unchanged |
| DP-202 | Operation catalog in `packages/agent/src/operations/` covering all 78 inventoried operations with availability, exclusions and policy; `TOOL_CATALOG` derived from it; catalog tests                                                              |
| DP-203 | Backend MCP takes names, descriptions, schemas and annotations from the catalog; `mcp.zod.ts` deleted or reduced to re-exports. Requires DP-005 with no unexplained difference and a passing DP-006                                               |
| DP-204 | `structuredContent` and `outputSchema` on every MCP tool, text block unchanged; `RingeeClient` prefers structured content. Starts with a spike on the no-op JSON-schema validator in `mcp.settings.ts`                                            |
| DP-205 | Move composition out of `McpFunc` into owning services: day activity, pipeline results, workspace payload, lead-import snapshot filtering, analytics presets (optional `utcOffset`, default unchanged)                                            |
| DP-206 | Generators: OpenAPI 3.1 for `/api/v1`, MCP tool reference, CLI reference, parity matrix; outputs committed; CI fails when they are stale                                                                                                          |
| DP-207 | Parity and contract jobs switch from report-only to blocking                                                                                                                                                                                      |
| DP-208 | Optional, decision D-14: split `McpFunc` into one class per resource (the tool repository reads several classes), so waves can run in parallel without conflicts in one 2,590-line file                                                           |

**Affected files.** `packages/platform/src/auth/` (new type and factories);
`apps/backend/src/api/guards/custom-integration-api-key.guard.ts`;
`apps/backend/src/mcp/*`; `apps/backend/src/api/routes/mcp*.controller.ts`;
`packages/agent/src/{operations,tools,schemas,clients,types}/`;
`packages/services/src/services/**` for DP-205; `apps/backend/package.json` (adds
`@ringee-io/agent`, also checked from `dist` per the services `AGENTS.md`); new
generator scripts; `docs/developer-platform/generated/`.

**Dependencies.** DP-203 needs DP-005 and DP-006. DP-206 needs DP-202. DP-201,
DP-202, DP-204 and DP-205 run in parallel. The DP-006 spike found that the backend
cannot import the agent package as it is (ESM package: ts-node refuses it, the
built alias stays unresolved at runtime, and the Docker build does not copy it),
so DP-203 starts with the fallback recorded in [PROGRESS.md](PROGRESS.md): a
generated CommonJS copy of the schemas with a freshness check, or a
format-neutral shared package.

**Risks and mitigations.** Module-format break → only after the spike, and
`mcp.zod.ts` stays until the catalog path is proven on staging. Validation shifts
subtly when schemas collapse → JSON Schema equality against the Phase 0 snapshot
and the published CLI fixtures. The catalog becomes a third copy if adapters do
not read it → tests fail when an `@McpTool` or a `/v1` route is not derived from
an entry. Context factories mis-derive authority → factory unit tests per
credential and the authorization matrix.

**Required tests.** Catalog completeness and consistency; factory tests; MCP
protocol tests with an in-memory client (text unchanged, structured content
valid against `outputSchema`); OpenAPI checked against the contract suite's real
responses; DI preview specs for both apps.

**Acceptance criteria.** A single schema source per MCP tool; 41 tools return
structured content; OpenAPI and references generated and fresh; parity and
contract gates blocking; the published CLI and every contract suite pass
unchanged.

**Rollback.** DP-203 reverts to `mcp.zod.ts` (kept until proven). Everything else
is additive and reverts per PR.

**Outcome (2026-12-10, implemented locally).** DP-201…DP-207 as planned, with
DP-203 on the generated CommonJS copy. Two parts stay open: an `outputSchema`
per tool (structured content ships without one, since a schema that misses a
real output turns a working call into an error) and the MCP side of the
analytics offset, which the DP-003 gate classifies as breaking (decision D-15).
DP-208 waits for D-14. Details: [PROGRESS.md](PROGRESS.md#phase-2-results).

### Phase 3 — Vertical pilot: Contacts

**Objective.** Prove the full pattern on one resource that already exists on all
three interfaces, is consumed by the published n8n node and moves no money.

**Scope.** Rows CT-1…CT-6 and CT-8: shared `ContactService` methods take the
execution context; delete goes through `deleteConfirmed` everywhere; the MCP
adapter's duplicated checks go; `contacts.get` and `contacts.getActivity` become
two catalog operations (both current shapes kept); new `upsert_contact` and
`add_contact_note` tools; CLI `contacts upsert` and `contacts note`; Public
`POST /v1/contacts/:id/notes`; generated docs for all of it.

**Why Contacts over the alternatives.** Callbacks would add value faster
(customer-requested cancel and reschedule) but is not consumed by n8n today, so
it would not prove the hardest constraint. AI calls carry money and the most
heavily used n8n contract, too much risk for a first slice. Contacts exercise
migration without breakage, a destructive operation with confirmation,
natural-key idempotency, member scoping for user principals and workspace
scoping for integration keys. Callbacks follow as the first wave B slice.

**Affected files.** `packages/services/src/services/contact.service.ts`;
`apps/backend/src/api/routes/public-contacts.controller.ts`;
`apps/backend/src/mcp/` (contact tools); `packages/agent/src/operations/contacts.ts`;
`apps/agent-cli/src/commands/contacts.ts`.

**Dependencies.** DP-201, DP-202, DP-203.

**Risks and mitigations.** Any change to the public contact shape breaks n8n →
the DP-001 suite guards it and the projections are not touched. The note route
emits `note.created` → existing producer, idempotency on the stored note kept.

**Required tests.** Contract suites unchanged; authorization matrix for every
contact operation; MCP additive check passes; CLI command tests and fixtures.

**Acceptance criteria.** Every eligible contact cell in the matrix is ✅; zero
diffs in the n8n contract suite; the published CLI 0.3.0 fixture passes; the
three references show the new operations.

**Rollback.** New routes and tools are additive and not advertised in
`capabilities` until verified on staging; revert per PR.

**Outcome (2026-12-10).** The Contacts pilot covers CT-1 through CT-6, CT-8 and
CT-12, the existing activity view now declared as its own operation. The two new
MCP tools and CLI commands share the note and upsert methods with the Public
API. [PROGRESS.md](PROGRESS.md#phase-3-results) records verification and rollout.

### Phase 4 — Expansion waves

Each operation follows the workflow in §4. Waves run in parallel by resource.

| Wave                          | Operations (matrix IDs)                                                                                                                                                       | Effort     | Gate                              |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------- |
| A — reads, low risk           | CL-1 filter parity, CL-2, CL-5, CT-9, LS-1, MT-2, SS-5, CP-1, CP-2, CP-4, CP-7, DN-1, DN-2, VA-1, VA-2, VA-7, VA-10, AN-1, WS-3                                               | 8–12 days  | Phase 3 accepted                  |
| B — writes, medium risk       | CB-1…CB-5 (Callbacks slice first), MT-1, MT-3, DN-3 (Public), CP-5 (Public, after DP-102)                                                                                     | 10–14 days | Wave A pattern stable             |
| C — sensitive, decision-gated | SS-1…SS-5 on Public, LD-1…LD-3 on Public, CL-4 on Public, CL-6 on MCP/CLI, CP-3 and CP-6 on Public, AN-1/AN-2/AP-1/AP-2 on Public, AC-1, EV-1, VA-12, CT-10, LS-2, MT-4, AP-3 | TBD        | Decision D-10 (and D-11 for EV-1) |

**Risks and mitigations.** Scope creep → only matrix rows, each with its catalog
entry first. New public routes become permanent once used → ship them
unadvertised, verify on staging, then add the capability key. Callback
idempotent create needs a column → decision D-13, manual migration, not in
wave B by default.

**Acceptance criteria.** Milestones M4 and M5 in §5.

**Rollback.** Per operation; unadvertised routes and new tools can be removed
before any client depends on them.

### Phase 5 — Enforcement and developer experience

| ID     | Task                                                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DP-501 | `AGENTS.md` section "Programmable operations" (text in §4), `packages/agent/AGENTS.md` and `apps/backend/AGENTS.md` updates, PR template checklist                                  |
| DP-502 | CI rules: a new `/v1` route, `@McpTool` or CLI command without a catalog entry fails; an exclusion without a reason fails                                                           |
| DP-503 | Developer docs: one quickstart per interface (Custom Integration key, `ringee login`, MCP connector), webhook guide, error codes, idempotency guide, linked to generated references |
| DP-504 | CLI: generic `ringee call`, exit code 1 on refusals, stable `--json`, help from the catalog, warning for the 410 legacy variables; release notes for 0.4.0 (release needs D-12)     |
| DP-505 | MCP: descriptions and server instructions generated from the catalog, `start_call` references removed, billing and confirmation stated from policy                                  |
| DP-506 | Optional: Public API request log per integration (needs a table: decision and manual migration)                                                                                     |

Effort 5–8 days; DP-501 and DP-502 can land as soon as Phase 2 is done.

## 3. Parallel tracks and critical path

```text
Track 1 (gates):        DP-001 ─ DP-002 ─ DP-003 ─ DP-004 ──────────────┐
Track 2 (contracts):    DP-005 ─ DP-006 (spike) ─────────┐               │
Track 3 (docs):         DP-008 (anytime)                 │               │
                                                         ▼               ▼
Phase 1 (independent):  DP-101 · DP-102 · DP-103 · DP-104 · DP-105 · DP-106 · DP-107
Phase 2:                DP-201 ┐
                        DP-202 ┼─► DP-203 ─► DP-206 ─► DP-207
                        DP-204 ┘    (needs DP-005, DP-006)
                        DP-205 (parallel)   DP-208 (optional, enables parallel waves)
Phase 3:                pilot (needs DP-201, DP-202, DP-203)
Phase 4:                wave A ∥ wave B (by resource) ─► wave C (after decisions)
Phase 5:                DP-501, DP-502 after Phase 2; DP-503…DP-505 alongside waves
```

**Critical path:** DP-003/DP-005 → DP-006 → DP-202 → DP-203 → Phase 3 pilot →
waves. Phase 1 runs beside Phase 2 but shares `mcp.func.ts`; merge those PRs in
sequence or do DP-208 first.

## 4. Workflow for every new programmable operation

The nine steps in the brief, mapped to artifacts and checks:

| Step                                    | Artifact                                                                                             | Enforced by                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| 1. Define or reuse the domain operation | Method on the owning service (search `CANONICAL_IMPLEMENTATIONS.md` first)                           | Review; catalog test that `service` names an existing method          |
| 2. Define its contracts                 | Catalog entry: input and output Zod schemas, policy, `emits`                                         | Catalog tests (required fields, schema present)                       |
| 3. Declare availability                 | `interfaces.public`, `.mcp`, `.cli`: an adapter, `excluded: reason` or `deferred: decision`          | Parity test fails on a missing declaration                            |
| 4. Justify exclusions                   | Reason string; for sensitive groups a decision ID                                                    | Parity test fails on an empty reason                                  |
| 5. Implement adapters                   | Thin controller handler, `@McpTool(fromCatalog(id))`, curated CLI command (or rely on `ringee call`) | Parity test: every declared adapter exists and no undeclared one does |
| 6. Verify policies                      | Authority, member scope, confirmation, idempotency and billing in the service                        | Authorization matrix and integrity tests required by `policy` values  |
| 7. Contract and parity tests            | Additions to the contract suites and snapshots                                                       | Additive-only checkers                                                |
| 8. Integration compatibility            | Contract suites, published CLI fixtures, template replay                                             | CI gates (COMPATIBILITY §6)                                           |
| 9. Documentation                        | Regenerated OpenAPI and references; prose quickstart when the use case is new                        | Stale-generated-file check                                            |

Text proposed for `AGENTS.md` (DP-501):

> **Programmable operations.** An operation reachable from the Public API, the
> CLI or MCP is declared once in `packages/agent/src/operations` with its
> contracts, policy and availability on all three interfaces. Exclusions carry a
> reason. Business rules and authority live in the owning service; adapters only
> authenticate, build the execution context, map wire names and shape the
> response. Add, never rename: published contracts are in
> `docs/developer-platform/COMPATIBILITY.md`, and CI rejects breaking changes to
> them.

## 5. Milestones

| Milestone               | Measurable criteria                                                                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M0 Gates live           | Five contract suites in CI with negative checks proven; drift report and spike verdict recorded                                                                                                     |
| M1 Integrity aligned    | Zero known MCP/dashboard read-semantics deviations; MCP AI call start replay-safe; MCP cancel available; campaign writes authorized in services                                                     |
| M2 Foundation           | Catalog covers 78 operations; one schema source for 41 tools; structured content on all tools; OpenAPI generated; parity and contract gates blocking                                                |
| M3 Pilot                | All eligible contact cells ✅; no diff in the n8n contract suite                                                                                                                                    |
| M4 Wave A               | MCP and CLI availability ≥ 90% of eligible-now operations (from 76.7% and 73.3%); Public API ≥ 70% (from 51.2%)                                                                                     |
| M5 Wave B + enforcement | Public API ≥ 85%, MCP and CLI ≥ 95%; one-implementation rate ≥ 90% (from 50%); consistent on all three ≥ 60% of operations eligible on all three (from 19.5%); `AGENTS.md` rule and CI rules active |

## 6. Definition of Done

**Per operation:** catalog entry complete; service owns every rule; adapters
declared and present (or excluded with a reason); authorization matrix and,
where `policy` requires, integrity tests pass; contract suites additive-only;
generated references refreshed; `BUSINESS_RULES.md` updated when a rule is
added or changed; the matrix row reaches ✅ or a recorded exclusion.

**Per phase:** acceptance criteria met; lint, format, architecture boundaries,
typecheck, tests and builds green (`AGENTS.md` Definition of Done); staging
verification for runtime changes, read-only, with a test integration key and no
calls; [PROGRESS.md](PROGRESS.md) updated with metrics; no merge to `main` or
release without the owner's go.

**Initiative done:** M5 reached; every remaining gap is either an approved
exclusion or a tracked decision.

## 7. Decisions requiring approval

| ID   | Decision                                                                                                                                                                                      | Recommendation                                                                                                     | Blocks                                              |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------- |
| D-01 | Architecture option C and the catalog in `packages/agent`                                                                                                                                     | Approve                                                                                                            | Phase 2                                             |
| D-02 | Pilot resource                                                                                                                                                                                | Contacts                                                                                                           | Phase 3                                             |
| D-03 | Naming for new public routes                                                                                                                                                                  | camelCase bodies and responses, snake_case query parameters (the current majority on `/v1`); never rename old ones | Wave A                                              |
| D-04 | MCP refusals as `isError: true` (keeping `ok` and `error`), CLI exit code 1                                                                                                                   | Approve                                                                                                            | DP-107, DP-504                                      |
| D-05 | Read semantics for members on contacts-by-outcome (and any aggregate a member reads)                                                                                                          | Same narrowing as call history                                                                                     | DP-101                                              |
| D-06 | `dnc.created` for every number of a bulk add                                                                                                                                                  | Approve, announced as new events to existing subscribers                                                           | DP-106                                              |
| D-07 | Calling templates that require `queuedCalls === false`                                                                                                                                        | Per-integration dispatch window plus a new capability key; template JSON update only, no node release              | Template fix                                        |
| D-08 | Integration keys when their creator is blocked or leaves                                                                                                                                      | Keep current behavior; revisit with customer notice                                                                | None now                                            |
| D-09 | Idempotency scope for personal keys                                                                                                                                                           | User plus workspace                                                                                                | DP-104                                              |
| D-10 | Public exposure of sensitive groups (call sessions, leads, outcomes, analytics, balance) and a dialer link on MCP/CLI                                                                         | Decide per group; none in waves A–B                                                                                | Wave C                                              |
| D-11 | Webhook subscription API (table, delivery change, manual migration)                                                                                                                           | Yes, after wave B                                                                                                  | EV-1                                                |
| D-12 | CLI release policy: when to bump to 0.4.0 (publishes automatically on merge); manual approval on the `npm` environment                                                                        | Add approval, release after Phase 3                                                                                | DP-504                                              |
| D-13 | External id on callbacks for idempotent create (manual migration)                                                                                                                             | Yes, with the callbacks slice if the customer still needs it                                                       | Part of wave B                                      |
| D-14 | Split `McpFunc` per resource                                                                                                                                                                  | Yes, before waves                                                                                                  | DP-208                                              |
| D-15 | New optional parameters on published MCP tools: the DP-003 gate calls them breaking, because the server strips unknown arguments today and a typed parameter refuses values it used to ignore | Treat them as additive (undeclared arguments are not a supported contract) and record the rule in COMPATIBILITY §1 | Wave A filters, `utcOffset` on `get_call_analytics` |

## 8. Assumptions behind the estimates

- Engineers already familiar with the repo; estimates include tests and docs,
  not review latency or staging queues.
- The build spike passes or its fallback costs at most two extra days. It did
  not pass (2026-12-10); the recorded fallback is expected to fit those two days.
- No database migration is needed outside D-11, D-13 and DP-506.
- CI time grows by a few minutes at most: contract suites use stub services and
  no external network.
