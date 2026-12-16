# Developer platform audit: Public API, CLI and MCP

Audit date: 2026-12-10. Code basis: `main` at `a939f27b`. The working branch adds
three commits (call sharing and AI-agent history filters) that do not touch the
public controllers, the MCP layer, the CLI or `packages/agent`.

Every statement below was checked against source or a published artifact unless
it is marked **Assumption** or **Not verified**. Rule IDs refer to
[`docs/engineering/BUSINESS_RULES.md`](../engineering/BUSINESS_RULES.md).

## 1. What was examined

| Area                        | Evidence read                                                                                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules and architecture docs | `AGENTS.md` (root, backend, services, agent), `docs/engineering/*` (ARCHITECTURE, INTEGRATIONS, WORKSPACES, SECURITY, BILLING, CANONICAL_IMPLEMENTATIONS, ARCHITECTURE_DEBT, BUSINESS_RULES), `docs/telnyx-cps-cost-protection.md` |
| Public API                  | `apps/backend/src/api/routes/public-*.ts`, both guards in `apps/backend/src/api/guards/`, `custom-integrations.webhook.controller.ts`, `CustomIntegrationAuthService`                                                              |
| MCP                         | `apps/backend/src/mcp/*` (2,590-line `mcp.func.ts`, 1,313-line `mcp.zod.ts`), `apps/backend/src/api/routes/mcp*.controller.ts`                                                                                                     |
| CLI                         | `apps/agent-cli/src/**`, `packages/agent/src/**` (catalog, schemas, clients, config), the **published** `ringee@0.3.0` tarball from npm                                                                                            |
| ChatGPT app                 | `apps/chatgpt-app/src/server/*`                                                                                                                                                                                                    |
| Shared services             | `VoiceAgentCallService`, `VoiceAgentResultService`, `ContactService`, `CallbackService`, `CampaignService`, `CampaignConfigService`, `ComplianceService` call sites                                                                |
| Route inventory             | Static extraction of every `@Controller` / HTTP decorator in `apps/backend/src`: 672 routes in about 80 controllers                                                                                                                |
| Webhooks and events         | `packages/platform/src/custom-integrations/event-spec.ts`, `webhook-signing.util.ts`, `CustomIntegrationEventType` enum                                                                                                            |
| n8n integration             | Sibling repository `../n8n-nodes-ringee` (docs, mock, 12 commercial templates) and the **published** `n8n-nodes-ringee@0.1.2` tarball (registry integrity `sha512-asQMWfv…` verified)                                              |
| CI/CD                       | `.github/workflows/ci.yml`, `npm-publish.yml`, `deploy-aws.yml`, `codeql.yml`                                                                                                                                                      |

## 2. Current state per interface

### 2.1 Public API (`/api/v1`)

- **Credential:** the Custom Integration key `cik_live_…`, sent as
  `X-Ringee-Api-Key` or `Authorization: Bearer`, never both
  (`CustomIntegrationApiKeyGuard`). The brief's "Custom App API Key" is this key;
  the product calls these **Custom Integrations** (no "Custom App" term exists in
  code or UI). Integrations are created only by an organization admin or a
  personal workspace owner (`@OrgAdminOnly()` on `integrations/custom`).
- **Identity:** `CustomIntegrationAuthService.resolveApiKey` returns
  `{ userId: integration.userId, organizationId }` from the stored row (HOOK-007).
  It checks the key hash and `status === "active"`; it does not re-read the
  creating user's membership, role or blocked state. Admin-only operations
  (qualification configuration) re-check admin authority inside the service.
- **Surface:** 21 routes plus one route outside `/v1` that the n8n node uses.

| Group           | Routes                                                                                                                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI voice agents | `GET /`, `POST /` (qualification agent only), `GET /phone-numbers`, `GET /:agentId`, `PATCH /:agentId/qualification`, `GET /qualification/templates`, `GET /qualification/results`, `POST /:agentId/calls`, `GET /:agentId/calls`, `GET /calls/:callId`, `POST /calls/:callId/cancel` |
| Contacts        | `GET /`, `GET /:id`, `POST /`, `PUT /` (upsert by phone), `PATCH /:id`, `DELETE /:id?confirm_phone_number=`                                                                                                                                                                           |
| Calls           | `GET /`, `GET /:id` (event-shaped, HOOK-010), `GET /:id/recording` (decrypted mp3, REC-001)                                                                                                                                                                                           |
| Discovery       | `GET /capabilities` (HOOK-011)                                                                                                                                                                                                                                                        |
| Outside `/v1`   | `POST /api/integrations/custom/click-to-call` (dialer link; reads only `X-Ringee-Api-Key`), `POST /api/integrations/custom/webhook` (inbound contact/company events)                                                                                                                  |

- **Validation:** class-validator DTOs from `@ringee/platform` plus hand-written
  query parsers (`public-api.query.ts`, `parseEnum`, `parseUuid`).
- **Pacing:** `PublicApiRateLimitGuard` (600/min per integration) covers
  contacts, calls, capabilities and four qualification routes. Listing agents,
  reading calls, starting and cancelling AI calls are not paced at this layer
  (documented in HOOK-006; AI calls are paced by the dispatch queue, CPS-001..012).
- **Idempotency:** `Idempotency-Key` on Start Call (HOOK-008), natural-key upsert
  on `PUT /v1/contacts` (HOOK-009).
- **Docs:** prose in `INTEGRATIONS.md` and `docs/developer/LEAD_QUALIFICATION_API.md`.
  There is **no OpenAPI document**; the n8n repository mirrors the contract by
  hand (`lib/types`, `tests/helpers/mock-ringee.ts`).
- **Naming:** mixed. Bodies and queries use snake_case in places
  (`from_number_id`, `contact_id`, `date_from`, `confirm_phone_number`), responses
  mix camelCase (`callCount`, `phoneNumber`) with snake_case (`idempotent_replayed`,
  `queued_at`, `extracted_data`). Existing names are contracts and cannot change.

### 2.2 MCP (`/api/mcp`, `/api/mcp/sse`, `/api/mcp/k/:key/*`, `/api/mcp/chatgpt/*`)

- **Credentials:** personal key `ringee_sk_…` (Streamable HTTP, stateless, or SSE),
  a connector URL carrying a personal key in the path, or a Clerk OAuth token for
  the ChatGPT connector. Legacy UUID URLs (`/api/mcp/:id/sse`,
  `/api/mcp/:userId/:orgId/sse`) answer **410** and grant nothing. Each request
  re-resolves the user's active workspace (MCP-006).
- **Surface:** 41 tools registered through the `@McpTool` decorator on one class,
  `McpFunc` (`apps/backend/src/mcp/mcp.func.ts`). A 42nd, `start_call`, is
  commented out.
- **Input schemas:** Zod raw shapes in `apps/backend/src/mcp/mcp.zod.ts`, validated
  by the MCP SDK.
- **Results:** every tool returns one text block of `JSON.stringify(result)`. No
  `outputSchema`, no `structuredContent`. Business refusals are returned as a
  successful result with `{ ok: false, error }` (for example a wrong delete
  confirmation or a callback in the past); thrown Nest exceptions become
  `isError: true`. Two error models coexist.
- **Telemetry:** `McpUsageEvent` per `initialize` and tool call (MCP-008), surface
  `cli` or `mcp` decided by `clientInfo.name === "ringee-cli"`.

### 2.3 CLI (`ringee`, `apps/agent-cli`)

- **Transport:** MCP for every operation, through `RingeeClient` in
  `packages/agent`, which validates arguments with its own Zod schemas and then
  calls the tool. Authentication lifecycle uses REST:
  `/api/cli/auth/device`, `/token`, `/whoami`, `/logout` (RFC 8628 device flow,
  MCP-007).
- **Credential resolution** (`packages/agent/src/config.ts`), in order:
  `RINGEE_MCP_URL`, then `RINGEE_BACKEND_URL` + `RINGEE_USER_ID` (legacy UUID URL),
  then `RINGEE_API_KEY`, then the saved login.
- **Commands:** one or more per MCP tool (41 tools covered), plus `login`,
  `logout`, `whoami`, `workspace list|use`, `config show|check|tools|flow|prompt`.
  Global `--json`.
- **Published vs source:** npm has `ringee@0.3.0` (2026-10-02). The source is
  also `0.3.0` but has more: `dispositions list`, `outcomes log --disposition`
  and the three qualification commands. The published CLI calls 37 tools.
  Because the version number did not change, `npm-publish.yml` (which publishes
  any version not on npm when `main` changes) will not release these changes
  until the version is bumped, and **will** release them automatically as soon
  as it is.

### 2.4 Shared layer today

- `packages/agent` declares itself the shared contract (catalog, schemas, rules)
  for the MCP server, CLI and ChatGPT app, but the backend MCP does **not**
  import it. Its `TOOL_CATALOG` (41 entries) and the backend decorators list the
  same tool names today; they are kept equal by hand and no test compares them.
- The ChatGPT app proxies to the backend MCP but publishes the **agent package's**
  schemas to ChatGPT, while Claude and other MCP clients receive the backend's
  `mcp.zod.ts`. Two schema sets face external clients.
- Business logic is shared well where it matters most for money: every AI call
  start converges on `VoiceAgentCallService.startCall`; DNC, balance, caller-ID,
  variable validation, dispatch pacing and credit holds run there for all
  surfaces. Outbound events are produced inside services (`CallbackService`,
  `CustomIntegrationOutboundService`), so a new adapter inherits them.

## 3. Findings

Severity: **High** can cause duplicate paid work, wrong authorization or a
broken integration; **Medium** causes drift or inconsistent behavior;
**Low** is documentation or hygiene.

### 3.1 Duplicated logic and drift risks

| ID   | Sev    | Finding                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Evidence                                                                                     |
| ---- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| A-01 | High   | Two hand-maintained input-schema sets for the same 41 tools: backend raw shapes and agent-package `z.object`s. Both reach external clients (MCP clients and ChatGPT). No drift test.                                                                                                                                                                                                                                                                      | `apps/backend/src/mcp/mcp.zod.ts`, `packages/agent/src/schemas/*`                            |
| A-02 | Medium | Tool metadata (annotations, sensitivity) declared twice: `@McpTool` annotations and `TOOL_CATALOG`. Catalog tests check only the catalog against itself.                                                                                                                                                                                                                                                                                                  | `mcp.func.ts`, `packages/agent/src/tools/catalog.ts`, `catalog.test.ts`                      |
| A-03 | Medium | Result types re-declared by hand (818 lines) and parsed from JSON text by the client.                                                                                                                                                                                                                                                                                                                                                                     | `packages/agent/src/types/index.ts`, `clients/mcp-client.ts`                                 |
| A-04 | High   | Role authority is decided in adapters. Campaign writes (`addLeadsManually`, `deleteLead`, `transitionStatus`) check admin only in the REST guard (`@OrgAdminOnly`) and in MCP (`assertOrgAdmin`); the services do not. Campaign analytics trusts its caller for ownership ("the analytics service takes a bare campaignId"). Newer code (qualification) re-checks in the service. A new adapter over the older services would inherit no authority check. | `campaign.controller.ts`, `mcp.func.ts`, `campaign.service.ts`, `campaign-config.service.ts` |
| A-05 | Medium | Role and member scoping are re-implemented in the MCP adapter (`isOrgAdmin`, `callHistoryUserId`, `buildDashboardContext`) instead of the canonical `resolveMemberFilter` / `createDashboardContext`. REST reads the role from the Clerk session claim; MCP reads Ringee's membership table.                                                                                                                                                              | `mcp.func.ts` lines 275–380, `platform/src/auth/ownership.types.ts`                          |
| A-06 | Medium | The same rule implemented twice: contact delete confirmation (`ContactService.deleteConfirmed` for REST, adapter code for MCP); contact ownership re-check in the MCP adapter before `updateContact`, which already checks.                                                                                                                                                                                                                               | `public-contacts.controller.ts`, `mcp.func.ts`                                               |
| A-07 | Medium | Business composition inside the MCP adapter: day activity (3 services), pipeline results (4 services), lead-import snapshot filtering, analytics range presets, workspace payload. These are not reusable by REST or by future surfaces.                                                                                                                                                                                                                  | `mcp.func.ts`                                                                                |
| A-08 | Medium | Positional service signatures invite adapter mistakes: `ContactService.listContacts(ctx, search, sort, page, limit, tagIds, memberUserId)` is called with `undefined` placeholders from three adapters.                                                                                                                                                                                                                                                   | `contact.service.ts`, three callers                                                          |

### 3.2 Inconsistencies between interfaces

| ID   | Sev    | Finding                                                                                                                                                                                                                                                                |
| ---- | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B-01 | High   | AI call start: REST supports `Idempotency-Key` (HOOK-008); MCP and CLI have no key. MCP marks the tool non-idempotent and lets calls queue (`queue: true`). A retried CLI command or a looping assistant can place a second paid call.                                 |
| B-02 | Medium | A call queued from MCP cannot be cancelled from MCP or CLI; only `POST /v1/ai-voice-agents/calls/:id/cancel` exists.                                                                                                                                                   |
| B-03 | Medium | "Get one contact" returns a flat contact over REST and the contact plus recent activity over MCP: two operations under one name.                                                                                                                                       |
| B-04 | Medium | Call history: REST lists summaries filtered by one outcome/status and no campaign; MCP lists full detail with multi-value filters and `campaignId` / `none`; neither exposes the agent filter the dashboard has (CALL-016). REST has a single-call read; MCP does not. |
| B-05 | Medium | Recording access differs: REST streams the decrypted file; events carry the shareable copy; MCP call reads return a third, different reference. Clients cannot rely on one meaning.                                                                                    |
| B-06 | Medium | Read semantics for organization members differ between the dashboard REST routes and some MCP reads. Details were reported to the owner outside this public document; fixing them is Phase 1.                                                                          |
| B-07 | Medium | `add_to_dnc` emits `dnc.created` for one number and nothing for several (the bulk path skips the webhook).                                                                                                                                                             |
| B-08 | Low    | Same field, two names: `qualificationTemplateId` (REST) and `templateId` (MCP and agent package).                                                                                                                                                                      |
| B-09 | Low    | Defaults differ: contact page size 20 (max 100) over REST, 10 (max 50) over MCP; agent listing paginates over REST, takes only `limit` over MCP.                                                                                                                       |
| B-10 | Medium | Analytics presets (`today`, `7d`, …) over MCP are computed in the server's clock, while the dashboard sends the browser's range and `get_day_activity` takes an offset.                                                                                                |
| B-11 | Low    | MCP-001 says ids come from tool results, but `tagIds` are accepted by create/update/import tools and no tool lists tags; `templateId` is accepted but no tool lists templates.                                                                                         |

### 3.3 Missing capabilities (eligible, not exposed)

From the [parity matrix](PARITY-MATRIX.md): callback cancel, reschedule and
complete (requested by an existing CLI integrator) on every interface; meeting
list, get, update and cancel; contact notes; tag and contact-list reads; single
call read, agent detail, agent call list, qualification templates and queued
call cancel on MCP/CLI; contact upsert on MCP/CLI; dispositions, DNC check/list,
campaign reads and analytics on the Public API; webhook subscription
registration (needs a table, so a manual migration).

### 3.4 Documentation and contract hygiene

| ID   | Finding                                                                                                                                                                                                                                                 |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D-01 | `WORKSPACES.md` (non-Clerk identities) and `INTEGRATIONS.md` (MCP section) still describe MCP authorization as the workspace UUID in the URL. `SECURITY.md` is current: those URLs answer 410.                                                          |
| D-02 | `packages/agent/AGENTS.md` describes the legacy UUID URL as working. The CLI help and `resolveConfig` still offer `RINGEE_BACKEND_URL` + `RINGEE_USER_ID`, which now resolves to a 410 URL and takes precedence over a saved login.                     |
| D-03 | MCP server instructions (guidelines 1 and 4) and rule MCP-004 describe `start_call`, which is not registered.                                                                                                                                           |
| D-04 | `INTEGRATIONS.md` says qualification simulation is exposed over REST, MCP and CLI; it exists only on the dashboard route.                                                                                                                               |
| D-05 | Catalog CLI examples say `ringee workspaces list` / `switch`; the command is `ringee workspace list` / `use`.                                                                                                                                           |
| D-06 | `connection-info` still reads `MCP_LEGACY_UUID_URLS` to offer a URL that can no longer work.                                                                                                                                                            |
| D-07 | The n8n repository's `docs/compatibility.md` says the credential test reads `/api/v1/contacts`; the published 0.1.2 credential tests `GET /api/v1/capabilities`.                                                                                        |
| D-08 | Found in Phase 0: the published `ringee-setup` skill tells users to paste the UUID connector URL (now 410) and points to a "Legacy connection URL" setting. `packages/agent/README.md` and `apps/agent-cli/README.md` said the same (fixed in Phase 0). |

### 3.5 Pre-existing compatibility issue found during the audit

The twelve commercial templates distributed from ringee.io (copies in
`apps/frontend/public/integrations/n8n/workflows/commercial/`, on `main`)
include eight calling templates that read `GET /api/v1/capabilities` and stop
before any paid work unless `apiVersion === 1`, `idempotentCalls === true`
**and `queuedCalls === false`**. `main` always answers `queuedCalls: true`
(constant in `public-capabilities.controller.ts`). The n8n release audit
documents this as deliberate ("queue-enabled Ringee Cloud unsupported for these
calling candidates until a suitable public dispatch deadline exists").
Consequence: against any deployment of current `main`, those eight templates
refuse to place calls by design. It also means the `capabilities` **values**, not
only its keys, are a consumed contract. See [COMPATIBILITY.md](COMPATIBILITY.md#5-known-pre-existing-issues).

### 3.6 Security posture (summary)

Strong, verified: hashed keys with constant-time checks; workspace derived from
the credential on every surface (HOOK-007, MCP-006); fail-closed DNC and balance
gates inside the shared call service; destructive MCP tools double-guarded;
paid tools require `--yes` in the CLI; CodeQL on pull requests.

Risks this initiative must handle:

1. Authority enforced in adapters (A-04, A-05): exposing an older service through
   a new adapter can silently drop an admin or member check. Mitigation: move
   authority into services before any new exposure (Phase 1).
2. Principal semantics are implicit: an integration key behaves as a
   workspace-level principal with no member narrowing; a personal key behaves as
   a member or admin. The normalized execution context must make this explicit
   rather than change it.
3. Bearer links (call sessions, click-to-call, share links) and provider-credit
   spending (lead reveal) need explicit decisions before reaching another
   credential type.
4. Open items affecting member visibility were reported privately; this
   repository is public, so they are not described here.

## 4. Technical debt relevant to the initiative

- `McpFunc` is a 2,590-line class with 22 injected services. It is the de facto
  MCP application layer and mixes projection, policy and composition.
- `mcp.settings.ts` installs a no-op JSON-schema validator to avoid an Ajv
  interop crash (tool input is still validated by Zod). Whether it interferes
  with `outputSchema` is not verified; Phase 2 starts with a spike on it.
- Published contracts have no machine-readable baseline: no OpenAPI, no MCP
  schema snapshot, no record of what the published CLI sends. Compatibility rests
  on prose and on the n8n repository's own mock.
- CI has no contract or parity gate. It runs lint, format, architecture
  boundaries, typecheck, tests and builds. Merges to `main` trigger the npm
  publish workflow and the AWS deploy workflow.

## 5. What is already right and should be kept

- One execution path for paid AI calls, with idempotency, queueing and holds.
- Workspace identity derived only from credentials, never from the request.
- Event production inside services, with a single event catalogue
  (`event-spec.ts`) driving validation, payloads and in-app docs.
- Capability discovery (`GET /v1/capabilities`) that clients already use to fail
  closed on older deployments.
- The device-flow login and usage telemetry for agent surfaces.

## 6. Verified facts versus assumptions

| Statement                                                                     | Status                                                                                           |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Route, tool and command inventories                                           | Verified from source (static extraction) and published tarballs                                  |
| Published n8n node 0.1.2: 6 resources, 24 operations, 9 trigger events        | Verified from the npm tarball (integrity matched the registry)                                   |
| Published CLI 0.3.0 calls 37 tools                                            | Verified from the npm tarball                                                                    |
| Production serves the same public API as `main`                               | **Not verified** (no production access requested)                                                |
| Production has retired UUID MCP URLs                                          | Consistent with evidence: this session's Claude Code plugin received 410 from the production MCP |
| How many customers use the CLI, the MCP or each n8n template                  | **Not verified** (telemetry exists in `McpUsageEvent`; not queried)                              |
| "Custom App API Key" in the brief means the Custom Integration key            | **Assumption** (no other public API credential exists)                                           |
| No real calls, messages or charges were made; no deploy, publish or migration | Verified (read-only audit)                                                                       |
