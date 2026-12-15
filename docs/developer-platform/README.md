# Ringee developer platform: Public API, CLI and MCP

Audit, architecture and implementation plan for one programmable platform with
shared business logic, consistent contracts, automated parity and full backward
compatibility. Phase 4 waves A and B and Phase 5's enforcement and developer
experience work are implemented locally. Wave C requires decisions D-10 and
D-11. Read-only staging verification, the CLI release and per-tool MCP output
schemas are tracked in [PROGRESS.md](PROGRESS.md). The audit summary below
records the original baseline. Current coverage comes from the operation
catalog in [PARITY-MATRIX.md](PARITY-MATRIX.md).

## Developer guides

| Interface or topic | Start here                                                             | Reference                                                                       |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Public API         | [Create a Custom Integration and make a request](guides/public-api.md) | [OpenAPI](generated/openapi.json)                                               |
| CLI                | [Log in and run a command](guides/cli.md)                              | [Commands and flags](generated/cli.md)                                          |
| MCP                | [Connect an MCP client](guides/mcp.md)                                 | [Tools and arguments](generated/mcp-tools.md)                                   |
| Webhooks           | [Subscribe to and verify events](guides/webhooks.md)                   | [Event payloads](../../packages/platform/src/custom-integrations/event-spec.ts) |
| Errors and retries | [Error handling](guides/errors.md)                                     | [Idempotent call starts](guides/idempotency.md)                                 |

| Document                                         | Read it for                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| [AUDIT.md](AUDIT.md)                             | What exists today, with evidence, and what is wrong with it                                 |
| [PARITY-MATRIX.md](PARITY-MATRIX.md)             | Every programmable operation, per interface, with coverage numbers                          |
| [ARCHITECTURE.md](ARCHITECTURE.md)               | The recommended design, the alternatives and why they lost                                  |
| [COMPATIBILITY.md](COMPATIBILITY.md)             | What n8n, the published CLI, MCP clients and webhooks rely on, and the gates                |
| [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) | Phases, tasks, effort, risks, acceptance, rollback, decisions                               |
| [TESTING-PLAN.md](TESTING-PLAN.md)               | Test layers, consumer contracts and CI gates                                                |
| [PROGRESS.md](PROGRESS.md)                       | Status, milestones, metrics, decisions and risks                                            |
| [DRIFT-REPORT.md](DRIFT-REPORT.md)               | Generated: differences between the two MCP schema sets (DP-005), zero since DP-203          |
| [parity-manifest.json](parity-manifest.json)     | Generated from the operation catalog; read by `pnpm parity:report` (DP-007)                 |
| [generated/](generated/)                         | Generated from the catalog (DP-206): MCP tool and CLI references, OpenAPI 3.1 for `/api/v1` |

## Executive summary

### Current state

- **Public API** (`/api/v1`, Custom Integration key `cik_live_…`): 20 routes for
  AI voice agents (including idempotent Start Call and lead qualification),
  contacts and calls, plus `GET /v1/capabilities` and the click-to-call route the
  n8n node uses. No OpenAPI document. Mixed snake_case and camelCase, now frozen
  by consumers.
- **MCP** (personal key, connector URL or ChatGPT OAuth): 41 tools on one
  2,590-line adapter class. Results are JSON inside text; business refusals come
  back as successes with `ok: false`. Legacy UUID URLs answer 410.
- **CLI** (`ringee login` device flow): drives the MCP tools (all 41 in source,
  37 in the published 0.3.0) and uses REST only for login. The source has
  unreleased commands under the same version number.
- **Shared logic**: strong where money moves (every AI call goes through
  `VoiceAgentCallService` with DNC, balance, caller-ID, pacing and holds) and in
  event production. Weak elsewhere: two hand-kept schema sets for the same tools,
  and about half of the exposed operations decide authority, member scoping,
  confirmation or composition in an adapter.

### Parity today

| Interface  | Available | Consistent |
| ---------- | --------- | ---------- |
| Public API | 51.2%     | 48.8%      |
| CLI        | 73.3%     | 55.0%      |
| MCP        | 76.7%     | 55.0%      |

Over 78 inventoried operations, 62 are eligible on at least one interface now.
Operation × interface pairs: 68.7% available, 53.4% consistent. Of the 41
operations eligible on all three interfaces, 13 (31.7%) are available on all
three and 8 (19.5%) behave the same on all three. 50% of available operations
have a single implementation with no rule in an adapter.

### Main gaps and inconsistencies

- AI call start is idempotent over REST but not over MCP or CLI, which queue
  calls and cannot cancel them.
- Callback cancel, reschedule and complete exist only in the dashboard (an
  existing CLI integrator asked for them); meetings beyond booking, contact notes,
  tag and list reads are missing everywhere; MCP has no single-call read.
- The same operation has different shapes or rules per interface: contact get,
  call history filters, recording references, delete confirmation, DNC bulk
  events, analytics time ranges, field names.
- Authority for older campaign operations lives only in the REST guard and the
  MCP adapter, not in the services.
- Several engineering docs still describe retired MCP authentication.
- Pre-existing: eight commercial n8n calling templates refuse to dial unless
  `queuedCalls` is `false`, and `main` always answers `true`.

### Recommendation

Option C in [ARCHITECTURE.md](ARCHITECTURE.md): a **declarative operation
catalog** in the existing `packages/agent` (contracts, policy, availability and
exclusions per interface), **policy moved into the owning services**, an additive
**execution context** that makes principal, authority, member scope and source
explicit, and **thin hand-written adapters** checked by CI. The catalog drives
MCP schemas, CLI help, a generic `ringee call`, OpenAPI and the parity matrix; it
never executes anything. The CLI keeps MCP as its transport. Credentials stay
exactly as they are.

Rejected: status quo with a checklist (drift continues); a runtime registry that
generates routes, tools and commands (breaks bespoke public semantics and the
published CLI); serving MCP and CLI from the Public API or the reverse (requires
unifying credentials); a new gateway (new surface).

### Risks

- **Integrations:** the published n8n node, its twelve templates, the published
  CLI and MCP clients all consume exact shapes, statuses, error codes and even
  capability values. Mitigated by consumer contract suites before any change and
  an additive-only rule.
- **Security:** adapters that hold authority can lose it when an older service
  gains a new adapter; principal semantics differ by credential and must be made
  explicit without being changed; bearer links and provider-credit spending need
  decisions. Open items affecting member visibility were reported to the owner
  privately because this repository is public.
- **Telephony and billing:** duplicate paid calls on retries (fixed by
  idempotency on every paid path); pacing classes and queue states must stay as
  they are; settlement stays downstream and keyed per call, untouched.

### Plan, effort and critical path

Phases: 0 baselines and gates (7–10 days) → 1 integrity alignment (8–12) →
2 foundation (14–20) → 3 Contacts pilot (6–9) → 4 waves A and B (18–26) →
5 enforcement and developer experience (5–8). **58–85 engineer-days** without
the decision-gated wave C, about 7–10 weeks with two engineers. Critical path:
MCP baseline and drift test → build spike → catalog → single schema source →
pilot → waves.

### Expected benefits

New operations written once and declared on three interfaces in one place;
breaking changes caught in CI instead of by customers; replay-safe paid actions
everywhere; generated OpenAPI and references; measured parity, targeted at ≥ 85%
Public API and ≥ 95% MCP/CLI availability, and ≥ 90% single implementation.

### Acceptance

The milestones M0–M5 and the Definition of Done in
[IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) §5–6, with every gate in
[TESTING-PLAN.md](TESTING-PLAN.md) §9 blocking.

### Decisions for the owner

Fourteen, listed with recommendations in the plan §7. The ones that unblock the
start: D-01 (architecture), D-02 (pilot), D-04 (error model), D-09 (idempotency
scope) and D-12 (CLI release policy).

### Verification limits

- Production was not inspected: whether it runs `main`'s public API is not
  verified. This session's own MCP client receiving 410 on a UUID URL is
  consistent with production having retired those URLs.
- Usage of the CLI, MCP and templates was not measured (`McpUsageEvent` exists,
  not queried).
- No test, build or n8n instance was run; the audit is source and
  published-artifact reading. The published n8n 0.1.2 and CLI 0.3.0 tarballs were
  downloaded and read, never executed.
- "Custom App API Key" in the brief is taken to mean the Custom Integration key;
  no other public API credential exists.
