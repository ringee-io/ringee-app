# Target architecture: one operation, one implementation, three interfaces

A proposal that Phase 2 started to implement (2026-12-10, see
[PROGRESS.md](PROGRESS.md#phase-2-results)): the execution context (§4.1), the
operation catalog (§4.2) with one schema per MCP tool (§4.3), structured MCP
results without output schemas yet (§4.5) and the generated documentation
(§4.9). It builds on what [AUDIT.md](AUDIT.md) found and keeps every existing
credential, route, tool, command and event working.

## 1. Goals and non-goals

**Goals**

- One implementation of each programmable operation, with its business rules,
  authority checks and validation in `@ringee/services`.
- One contract per operation (input, output, policy, availability), from which
  the MCP schema, CLI help, OpenAPI document and parity matrix are produced.
- Explicit availability per interface, with recorded reasons for exclusions.
- CI that fails when interfaces drift or a published contract breaks.

**Non-goals**

- No new SDK, connector, gateway or transport.
- No change to how any interface authenticates: Custom Integration keys for the
  Public API, `ringee login` / personal keys for the CLI, personal keys,
  connector URLs and the ChatGPT OAuth token for MCP.
- No RBAC or mandatory scope system. Per-key scopes stay a future option.
- No generic runtime dispatcher, no rewrite, no big-bang migration, no database
  change required by the foundation.

## 2. The proposed diagram, layer by layer

| Layer in the brief               | Exists today?                                                                                                         | Verdict                                                                                                                          |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Three independent credentials    | Yes (`CustomIntegrationApiKeyGuard`, `PersonalApiKeyGuard`, ChatGPT OAuth, CLI device flow)                           | Keep exactly as they are                                                                                                         |
| Normalized execution context     | Partly: `OwnershipContext { userId, organizationId? }` everywhere; role, principal kind and source are rebuilt ad hoc | **Adopt**, as an additive extension of `OwnershipContext` (§4.1)                                                                 |
| Unified operation registry       | Partly: `TOOL_CATALOG` in `packages/agent` (MCP tools only) and the `@McpTool` decorator registry                     | **Adopt as a declarative catalog** that extends the existing one (§4.2). Reject a runtime registry that executes operations (§3) |
| Shared application services      | Yes, `@ringee/services`; but about half of the exposed operations keep policy in adapters                             | **Keep and complete**: move authority, member scoping, confirmation and composition into the owning services (§4.4)              |
| Ringee core                      | Yes                                                                                                                   | Unchanged                                                                                                                        |
| Telephony, billing, DB, security | Yes: `VoiceAgentCallService`, `ProviderDispatchService`, `CreditService`, repositories, guards                        | Unchanged; every interface keeps reaching them through the same services                                                         |
| Events and webhooks              | Yes: produced in services, catalogued in `event-spec.ts`, delivered by the outbox                                     | Unchanged; the catalog only records which events an operation emits                                                              |

### Resulting shape

```text
 Public API /api/v1           CLI `ringee`                       MCP /api/mcp
 cik_live_ key                ringee login → ringee_sk_          ringee_sk_ key · connector URL · Clerk OAuth
 CustomIntegrationApiKeyGuard  (operations over MCP,              PersonalApiKeyGuard · OAuth guard
                               auth over /api/cli/auth/*)
        │                            │                                  │
        └──────── ExecutionContext factory, one per credential ─────────┘
                                     │
   Operation catalog (packages/agent): input/output schemas, policy, events,
   availability and exclusions per interface — metadata and tests, not a dispatcher
                                     │
   Owning service method in @ringee/services: authority, member scope,
   confirmation, idempotency, validation, composition
                                     │
   Repositories (@ringee/database) · provider adapters (@ringee/platform)
   VoiceAgentCallService → ProviderDispatchService (CPS) · CreditService holds/debits
                                     │
   Events: CustomIntegrationOutboundService outbox → signed webhooks (event-spec.ts)
```

## 3. Alternatives considered

| Option                                                                                                    | Compatibility risk | Complexity | Duplication removed | Parity enforced | Fits current patterns | Verdict                   |
| --------------------------------------------------------------------------------------------------------- | ------------------ | ---------- | ------------------- | --------------- | --------------------- | ------------------------- |
| A. Status quo plus a checklist                                                                            | None               | Very low   | None                | By discipline   | Yes                   | Rejected: drift continues |
| B. Runtime operation registry that generates REST routes, MCP tools and CLI commands and dispatches calls | High               | High       | High                | Strong          | No                    | Rejected                  |
| **C. Declarative catalog + policy in services + thin hand-written adapters + CI gates**                   | Low                | Medium     | High                | Strong          | Yes                   | **Recommended**           |
| D. Public REST as the only backend; MCP and CLI become REST clients                                       | High               | Medium     | Medium              | Medium          | No                    | Rejected                  |
| E. MCP as the only backend; REST proxies tools (`/v1/tools/:name`)                                        | High               | Medium     | Medium              | Medium          | No                    | Rejected                  |
| F. New gateway (GraphQL or gRPC) in front of services                                                     | Medium             | High       | Medium              | Medium          | No                    | Rejected (new surface)    |

Why B loses: the public routes carry bespoke, consumed semantics (Start Call
answers 201, 202 or 200 with `Idempotent-Replayed`; contacts upsert answers 201 or
200; recordings stream bytes; some fields are snake_case). A generic router would
need an escape hatch for each, and generated CLI commands would replace the
curated, published ones. B also fights NestJS DI and the guard model the repo
enforces. Why D and E lose: the Public API's principal is a workspace-bound
integration while the CLI and MCP act as a user who switches workspaces
(MCP-006). Serving one through the other means unifying credentials, which the
brief forbids, and MCP tool shapes are not the REST contract n8n depends on.

C keeps every existing adapter and validator, removes duplicated policy by moving
it down, and gets parity from metadata plus tests. It extends owners that already
exist (`packages/agent` catalog, `@McpTool`, services), as `AGENTS.md` requires.

## 4. Components

### 4.1 Execution context

An additive type in `@ringee/platform` next to `OwnershipContext`. Because it
extends it, every existing service keeps compiling and behaving the same.

```ts
export interface ExecutionContext extends OwnershipContext {
  /** Who acts. A person, or a workspace-level integration. */
  actor:
    | { kind: "user"; userId: string }
    | { kind: "integration"; integrationId: string; ownerUserId: string };
  /** Resolved once per request from Ringee's membership table. */
  authority: "owner" | "admin" | "member";
  /** Set when member-scoped reads apply (same rule as resolveMemberFilter). */
  memberScopeUserId?: string;
  /** Where the request came from. Attribution only, never authorization. */
  source:
    | "dashboard"
    | "public_api"
    | "mcp"
    | "cli"
    | "chatgpt"
    | "extension"
    | "sdk"
    | "system";
  credential: {
    method: "clerk" | "integration_key" | "personal_key" | "oauth";
    id?: string;
  };
  requestId?: string;
}
```

Factories, one per credential, called by the existing guards or services:

| Factory              | Called from                                 | Rules it encodes (unchanged behavior)                                                                                                                   |
| -------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `fromIntegrationKey` | `CustomIntegrationApiKeyGuard`              | Workspace from the stored integration (HOOK-007); no member narrowing; authority computed live only where a service needs admin (as today)              |
| `fromPersonalKey`    | `McpService` (Streamable HTTP and SSE)      | Active workspace re-resolved per request (MCP-006); member narrowing for members; `source` is `cli` when `clientInfo.name === "ringee-cli"`, else `mcp` |
| `fromOAuthUser`      | `McpService` (Streamable HTTP)              | As `fromPersonalKey`, `source: "mcp"`; the credential names the OAuth client (MCP-010)                                                                  |
| `fromClerkUser`      | Dashboard controllers, optional and gradual | Same as `createOwnershipContext(user)` plus `resolveMemberFilter(user)`                                                                                 |

Notes:

- `clientInfo` is asserted by the client, so `source` is for attribution and
  telemetry only.
- Existing persisted attribution values (`DispatchSource` `agent_api` /
  `agent_mcp`, `CallSessionSource.mcp`, contact `source: "mcp" | "api"`, DNC
  `source: "mcp"`) stay as they are; a mapping table derives them from `source`.
  Persisted enum values are contracts.
- Integration principals keep today's semantics. Whether an integration should
  stop working when its creator is blocked or removed is an owner decision, not
  part of this change, because flipping it would break running n8n workflows.

### 4.2 Operation catalog (the registry)

Extend the existing owner, `packages/agent`, with `src/operations/`. The current
`TOOL_CATALOG` becomes a derived view so the CLI and ChatGPT app keep working.

```ts
export interface OperationContract {
  id: string; // "callbacks.cancel" — stable
  resource: string;
  summary: string;
  input: z.ZodObject<z.ZodRawShape>; // canonical, camelCase
  output: z.ZodType;
  policy: {
    workspace: "any" | "organization";
    authority: "member" | "admin"; // minimum, enforced by the service
    memberScoped: boolean; // reads narrowed for members
    sensitivity: "read" | "write" | "sensitive" | "destructive";
    confirmation?: "flag" | "double"; // MCP/CLI confirmation contract (MCP-002/003)
    idempotency: "natural" | "key" | "none";
    billing: "none" | "ringee_credits" | "provider_credits";
  };
  emits?: string[]; // event names from event-spec.ts
  service: string; // "CallbackService.cancel", checked by a test
  interfaces: {
    public:
      | { method: string; path: string }
      | { excluded: string }
      | { deferred: string };
    mcp: { tool: string } | { excluded: string } | { deferred: string };
    cli: { command: string } | { excluded: string } | { deferred: string };
  };
}
```

What the catalog is used for:

1. The backend's `@McpTool` takes name, description, input schema and annotations
   from the catalog entry (annotations derived from `policy`).
2. CLI help, the generic tool invoker (§4.5) and confirmation prompts read it.
3. Generators produce the OpenAPI document for `/api/v1`, the MCP tool reference,
   the CLI reference and the parity matrix.
4. Parity tests check that each declared adapter exists and each undeclared one
   does not, that every exclusion has a reason, and that the named service method
   exists.

It never executes anything. Execution stays in Nest services behind the existing
guards.

### 4.3 One schema per contract

- **MCP inputs.** The backend imports the agent package's schemas and drops
  `mcp.zod.ts`, once two preconditions hold: a drift test proves the two sets are
  equivalent today (or records each difference and which one wins), and a build
  spike proves the CommonJS backend can compile and run the ESM-authored package
  (Phase 0). Both run on Zod 4.1.12.
- **Existing public routes.** Their class-validator DTOs stay the validators, so
  nothing a client sends is judged differently. The catalog holds a descriptive
  Zod contract for each, and contract tests run it against the real controllers.
- **New public routes.** Validate with the catalog's Zod schema through a small
  Nest pipe (no new dependency), so validation and documentation cannot diverge.
- **Wire names.** The catalog is camelCase. Each adapter declares its wire
  mapping; existing snake_case fields stay. The convention for new public routes
  is an owner decision (recommendation in the plan).
- **JSON Schema and OpenAPI** come from `z.toJSONSchema`, built into the installed
  Zod 4. No new dependency.

### 4.4 Policy lives in the owning service

Each catalog operation maps to one existing service method that takes
`(ctx: ExecutionContext, input)`. Moving policy down means:

- **Authority:** `CampaignService.addLeadsManually`, `deleteLead`,
  `CampaignConfigService.transitionStatus` and the campaign analytics reads check
  admin or membership themselves, with `OrganizationRepository.isWorkspaceAdmin`,
  as qualification code already does. Adapter checks stay as defense in depth
  until the tests prove the service check.
- **Member scoping:** services read `ctx.memberScopeUserId` instead of each
  adapter computing it (`callHistoryUserId` disappears).
- **Rules:** contact delete confirmation goes through
  `ContactService.deleteConfirmed` on every surface; "callback must be in the
  future" moves into `CallbackService`.
- **Composition:** day activity and pipeline results move from `McpFunc` into
  services so REST can reuse them.

Adapters keep only transport, context building, wire mapping, projections,
status codes and headers, MCP content, and CLI formatting. No new service layer
is added beside the owners (`CANONICAL_IMPLEMENTATIONS.md`).

### 4.5 Adapters

- **Public REST.** Controllers stay thin and keep their routes, DTOs and status
  codes. The catalog lists method and path; a test checks the Nest router has
  them. New routes are added only for catalog operations marked public.
- **MCP.** `@McpTool(fromCatalog("callbacks.cancel"))`. Results gain
  `structuredContent` and an `outputSchema` (MCP 2025-06-18); the text block stays
  byte-for-byte what it is today, so clients that parse it keep working.
  `mcp.settings.ts` installs a no-op JSON-schema validator to avoid an Ajv
  interop crash; Phase 2 starts with a spike that confirms output schemas work
  with it, or replaces it with a Zod-backed one (no new dependency).
- **CLI.** Curated commands stay the stable UX. Add `ringee call <tool> --input
<json>` that works for any tool the server lists, so a new MCP tool is usable
  from the CLI without a CLI release. It applies the catalog's confirmation
  policy, and for a tool its bundled catalog does not know it falls back to the
  server's annotations: anything not `readOnlyHint: true` needs `--yes`. Exit code
  1 on any refusal, JSON on stdout with `--json`.
- **ChatGPT app.** Connects to the canonical endpoint with OAuth (MCP-010) and
  renders the catalog's cards, so it follows automatically; its own proxy
  server was retired (DEBT-022).

### 4.6 Error model

Canonical error: `{ code, message, fields? }` with stable codes (`not_found`,
`forbidden`, `validation_failed`, `conflict`, `confirmation_required`,
`idempotency_key_failed`, `insufficient_credits`, `dnc_blocked`, …).

| Interface  | Mapping                                                                                                                                                                                                                             |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public API | HTTP status and the current Nest body `{ statusCode, message, error, fields? }`; `code` added where missing. Existing codes (`idempotency_key_failed`, `call_not_cancellable`, `dispatch_queue_full`, …) and statuses do not change |
| MCP        | `isError: true`, text message, `structuredContent: { ok: false, code, error }`. Keeping `ok` and `error` preserves the field the published CLI reads (`data.error`)                                                                 |
| CLI        | Exit code 1 for any refusal, the message on stderr, the structured error on stdout with `--json`                                                                                                                                    |

Turning today's `{ ok: false }` successes into `isError: true` changes exit codes
and assistant behavior, so it is listed as an owner decision.

### 4.7 Idempotency

- **Paid operations** accept a client key on every interface: the existing
  `Idempotency-Key` header, an optional `idempotencyKey` input on
  `start_ai_voice_agent_call`, and `--idempotency-key` on the CLI (which also
  reuses one generated key across its own transport retries).
- **Scope** always comes from the credential: the integration id for REST (as
  today), and the user plus workspace for personal keys, so a re-login does not
  break a replay and the namespaces cannot collide (`clientIdempotencyKey`).
  `startCallForClient` needs one additive parameter so MCP keeps its own
  `agent_mcp` dispatch source and pacing class.
- **Natural keys** stay: contact upsert by phone. Idempotent callback creation
  needs an external id column, so a manual migration and an owner decision.

### 4.8 Events and webhooks

Unchanged. Producers stay in services, `event-spec.ts` stays the single
catalogue, envelopes and signatures stay. The catalog's `emits` field feeds a
test that every write path of an operation produces the same events (the DNC
bulk path is the known gap). A webhook subscription API remains a deferred
decision because it needs a table and a hand-applied migration.

### 4.9 Generated documentation

From the catalog and `event-spec.ts`: OpenAPI 3.1 for `/api/v1`, an MCP tool
reference, a CLI reference, a webhook reference and the parity matrix. They are
committed as static files and diffed in CI. Serving them from the backend would
need a new `@Public()` route; publishing them from the docs or marketing site
avoids that.

## 5. Should the CLI keep MCP as its transport?

| Option                                          | For                                                                                                                                                                                                 | Against                                                                                                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Keep MCP (plus `/api/cli/auth/*` for login)** | Same personal-key principal and workspace switching as MCP; usage telemetry already splits CLI from MCP; new tools reach the CLI through the generic invoker; the published 0.3.0 CLI keeps working | JSON parsed from text until `structuredContent` lands; binary results (recordings) need a URL; two requests per command over stateless HTTP               |
| Public API (`/api/v1`)                          | REST status codes, binary downloads                                                                                                                                                                 | Needs the CLI to hold a `cik_live_` key or the Public API to accept personal keys: credential unification, forbidden. Covers a fraction of the operations |
| A new REST namespace for personal keys          | Clean HTTP semantics                                                                                                                                                                                | A second programmable surface to keep in parity, duplicating the MCP layer                                                                                |

**Decision proposed: keep MCP.** Fix its weaknesses where they are (structured
results, error model, idempotency, exit codes) instead of moving the CLI.

## 6. Telephony and billing integrity when sharing logic

| Risk                                                           | Guard in this design                                                                                                                                                                     |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new adapter skips DNC, balance, caller-ID or variable checks | Every AI call stays on `VoiceAgentCallService.startCall`; adapters never reimplement a gate (INTEGRATIONS.md). A test asserts no adapter imports a provider or dispatch service directly |
| Retries dial twice                                             | Idempotency keys on every paid path (§4.7); replay answered before the gates, as HOOK-008 defines                                                                                        |
| Pacing changes because the dispatch source changed             | Sources stay `agent_api` and `agent_mcp`; CPS-003 (no class bypasses the account ceiling) untouched                                                                                      |
| Queue semantics drift (queued, cancelled, expired)             | Status enums are contracts; MCP/CLI gain cancel through the same `cancelQueued`                                                                                                          |
| Credits debited twice                                          | Settlement stays in webhooks and reconcilers keyed per call (`ai-voice-agent-cost:<callId>`, BILL-020); no interface touches `CreditService` directly                                    |
| Human calls placed server-side                                 | Programmable surfaces never place a human call: dialer links and call sessions hand the dial to a person's device, which keeps `ConcurrentCallGuardService` (CALL-001)                   |
| Authority lost when an older service gains an adapter          | Authority moves into services before any new exposure; authorization matrix tests per operation                                                                                          |
| Event duplicated or lost when a producer moves                 | Producers do not move; outbox dedupe keys unchanged; `emits` test                                                                                                                        |

## 7. What does not change

Credentials and guards, ownership filters, the CPS dispatcher and queue, credit
holds and settlement, Temporal workflows, webhook delivery and signatures, the
event catalogue, the database schema, and every existing route, tool, command,
field, status value and error code.
