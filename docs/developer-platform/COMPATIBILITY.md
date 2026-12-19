# Compatibility baseline and gates

What existing consumers rely on today, recorded so that every phase of the
[implementation plan](IMPLEMENTATION-PLAN.md) can be checked against it. The n8n
baseline was read from the **published** `n8n-nodes-ringee@0.1.2` tarball (npm
registry integrity `sha512-asQMWfv…`, matched after download) and the twelve
commercial templates; the CLI baseline from the published `ringee@0.3.0`
tarball. Nothing in this initiative may require a consumer to update a node,
edit a workflow, re-enter a credential or re-register a webhook.

## 1. What counts as a breaking change

| Surface                | Breaking                                                                                                                                                                                                                                              | Safe (additive)                                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Public REST `/api/v1`  | Removing or renaming a route, method, field or query parameter; changing a status code, a header, an error `code`, an enum spelling, pagination maxima or defaults that change results, the authentication headers; making an optional field required | New routes, new optional request fields, new response fields, new enum values only where clients tolerate them, new capability keys |
| `GET /v1/capabilities` | Removing a key, changing `apiVersion`, or changing a value that clients branch on (see §3.6)                                                                                                                                                          | New keys                                                                                                                            |
| Webhooks               | Event names, envelope fields, `data` field meanings, signature scheme, header names, the timestamp tolerance clients use, delivery becoming less than at-least-once                                                                                   | New events (only to integrations that subscribe), new `data` fields                                                                 |
| MCP tools              | Renaming or removing a tool or parameter; tightening a schema (new required field, narrower enum or limit, type change); removing a result field; changing what a tool does                                                                           | New tools, new optional parameters, new result fields, `structuredContent` alongside the unchanged text                             |
| CLI                    | Renaming or removing a command, flag or positional argument; changing `--json` output fields; changing environment variables or the credentials file; changing the MCP `clientInfo.name` (`ringee-cli`, MCP-008)                                      | New commands and flags, new JSON fields                                                                                             |

## 2. Consumer inventory

| Consumer                                                                | Talks to                                                                    | Baseline section | Touched by this initiative?                                 |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------- |
| n8n node `n8n-nodes-ringee` 0.1.2 (published, verified on n8n Cloud)    | `/api/v1/*`, `/api/integrations/custom/click-to-call`, outbound webhooks    | §3               | Only additively; contract tests guard it                    |
| Twelve commercial n8n templates (website and GitHub)                    | Through the node, plus a direct `GET /api/v1/capabilities` in eight of them | §3.9             | Must keep running unchanged                                 |
| Scripts and apps using Custom Integration keys                          | Same as n8n                                                                 | §3, §4.1         | Same rules                                                  |
| Webhook receivers (any Custom Integration)                              | Signed outbound events                                                      | §3.8             | No change                                                   |
| MCP clients (claude.ai connectors, Claude Code plugin, other MCP hosts) | `/api/mcp`, `/api/mcp/sse`, `/api/mcp/k/:key/*`                             | §4.2             | Additively (new tools, `structuredContent`)                 |
| ChatGPT app                                                             | `/api/mcp` (OAuth, cards), agent-package schemas                            | §4.4             | Follows the catalog automatically                           |
| CLI `ringee` 0.3.0 installs and scripts                                 | MCP tools + `/api/cli/auth/*`                                               | §4.3             | Must keep working; new commands only in a new release       |
| Dialer SDK `@ringee/dialer-sdk`                                         | `/api/v1/sdk/*` (publishable key, origin, OTP)                              | §4.5             | No; any `/api/v1` middleware must exclude `/api/v1/sdk/*`   |
| Chrome extension                                                        | `/api/extension/*` and a few shared routes                                  | §4.6             | No                                                          |
| Attio app, HubSpot app                                                  | Their own routes and tokens; CRM sync outbox                                | §4.6             | No; only through shared services, covered by existing tests |

## 3. n8n baseline (published 0.1.2)

### 3.1 Credential and base URL

- Fields: `apiKey`, `baseUrl` (default `https://api.ringee.io`), `signingSecret`
  (trigger only).
- Header sent: `X-Ringee-Api-Key: <key>` (never Bearer).
- Base URL normalization in the node: trims trailing `/` and a trailing `/api`,
  then appends `/api`. Every path below is relative to that.
- Credential test: `GET /v1/capabilities`.

### 3.2 Operations and the requests they make

| Node operation                                                | Request                                                                                                                   | Requires capability                |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| AI Voice Agent → Get Many                                     | `GET /v1/ai-voice-agents?type&page&limit`                                                                                 | —                                  |
| AI Voice Agent → Get                                          | `GET /v1/ai-voice-agents/:agentId`                                                                                        | —                                  |
| AI Voice Agent → Start Call                                   | `POST /v1/ai-voice-agents/:agentId/calls` body `{ to, from_number_id?, variables?, metadata? }`, header `Idempotency-Key` | `idempotentCalls` (always checked) |
| AI Voice Agent → Get Call Status / Result                     | `GET /v1/ai-voice-agents/calls/:callId`                                                                                   | —                                  |
| AI Voice Agent → Cancel Call                                  | `POST /v1/ai-voice-agents/calls/:callId/cancel`                                                                           | `queuedCalls`                      |
| AI Voice Agent → Get Many Calls                               | `GET /v1/ai-voice-agents/:agentId/calls?page&limit`                                                                       | —                                  |
| Call → Get                                                    | `GET /v1/calls/:callId`                                                                                                   | —                                  |
| Call → Get Many                                               | `GET /v1/calls?contact_id&outcome&status&date_from&date_to&page&limit`                                                    | —                                  |
| Call → Create Dialer Link                                     | `POST /integrations/custom/click-to-call` body `{ phoneNumber, agentEmail?, fromNumber? }`                                | —                                  |
| Contact → Create / Create or Update                           | `POST /v1/contacts` / `PUT /v1/contacts`                                                                                  | —                                  |
| Contact → Get / Get Many                                      | `GET /v1/contacts/:id` / `GET /v1/contacts?query&page&limit`                                                              | —                                  |
| Contact → Update / Delete                                     | `PATCH /v1/contacts/:id` / `DELETE /v1/contacts/:id?confirm_phone_number=`                                                | —                                  |
| Phone Number → Get / Get Many                                 | `GET /v1/ai-voice-agents/phone-numbers`                                                                                   | —                                  |
| Recording → Get / Download                                    | `GET /v1/calls/:id`, then `GET /v1/calls/:id/recording`                                                                   | —                                  |
| Transcript → Get / Summary / Analysis / Extracted Information | `GET /v1/calls/:id`                                                                                                       | —                                  |

Pagination: the node asks for `limit` up to **100** and stops when a page has
fewer items than requested or the reported `total` is reached. The maximum of
100 and the `data` / `total` fields are therefore part of the contract.

### 3.3 Response fields read

- Agent: `id, name, type, status, voice, callCount, callerNumberId, callsFrom,
createdAt, updatedAt`; list adds `callerNumbers`, `variablesByType`; detail adds
  `variables[{ key, label, required, description }]`.
- Caller number: `id, phoneNumber, isoCountry, kind` (`purchased` or
  `verified_caller_id`).
- Start Call: `id, status`, and with a key `idempotent_replayed`; when queued
  `queued_at, expires_at`. Statuses 201, 202 and 200 (+ `Idempotent-Replayed:
true`).
- AI call result: `call_id, status, outcome, summary, sentiment, extracted_data,
metadata`, plus `queued_at, expires_at` when queued, plus `qualification,
qualification_configuration_version` for qualification calls
  (`VoiceAgentResultService.toResult`; MCP returns the same object).
- Contact: `id, name, firstName, lastName, phoneNumber, email, company, jobTitle,
state, website, revenue, companySize, source, lastCallAt, createdAt, updatedAt`;
  upsert adds `created`; delete answers `{ deleted: true, id }`.
- Call summary: `id, direction, status, source, fromNumber, toNumber, contactId,
startedAt, answeredAt, endedAt, createdAt, durationSeconds, outcome,
outcomeNote, dispositionName`. Call detail: the `data.call` object of events
  (HOOK-010).
- Dialer link: `dialerUrl, expiresAt, toNumber, fromNumber, contactId`.

### 3.4 Status values and enums

- AI call status: `queued, created, initiating, ringing, in_progress, completed,
no_answer, busy, voicemail, failed, cancelled, expired`; final: `completed,
no_answer, busy, voicemail, failed, cancelled, expired`; never dialed: `queued,
cancelled, expired`.
- AI outcomes: `meeting_booked, callback_scheduled, not_interested, no_answer,
no_conversation, wrong_number, confirmed, cannot_attend, callback_requested,
appointment_booked, unknown`.
- Call status: `pending, ringing, answered, recording, completed, failed`.
- Call outcome (`CallOutcome`): `meeting_booked, sale, interested, follow_up,
callback_scheduled, not_interested, no_answer, no_conversation, voicemail,
wrong_number, gatekeeper`.

### 3.5 Error semantics relied on

- Nest body `{ statusCode, message: string | string[], error, fields? }`.
- `401` bad or disabled key; `404` for another workspace's id (same as missing,
  HOOK-007); `404 Cannot GET …` on an older server is read as "too old".
- `409` with `code: idempotency_key_failed | idempotency_key_cancelled |
idempotency_key_expired`; `422` for a key reused on another agent or number;
  `409 call_not_cancellable`; `429` with `Retry-After` (pacing) and
  `dispatch_queue_full` / `dispatch_deferred` (capacity, with `retryAfterMs` in
  the body and no header; the node does not retry these); `400 Contact already
exists` on create.

### 3.6 Capabilities contract

`GET /v1/capabilities` answers `{ apiVersion: 1, capabilities: { leadQualification,
agentDetail, contacts, calls, idempotentCalls, queuedCalls } }`, all `true` on
`main`. Consumers branch on **values**:

- The node requires `idempotentCalls === true` before any Start Call and
  `queuedCalls === true` before Cancel Call (cached five minutes per credential).
- Eight commercial templates require `apiVersion === 1`, `idempotentCalls ===
true` and `queuedCalls === false` before dialing (§5.1).

Rules: never remove a key, never bump `apiVersion` for an additive change, and
never flip `queuedCalls` to make templates pass: it would misreport the server
and the node would refuse Cancel Call.

### 3.7 Idempotency

Key pattern `^[A-Za-z0-9._:@/+=~-]{1,255}$` on both sides. The node's automatic
key is `n8n:<workflowId>:<executionId>:<nodeId>:r<run>:i<item>` (or
`…:op-<operation>`). Server semantics are HOOK-008: replay before gates, `200`
on replay, `409`/`422` as above, keys never expire.

### 3.8 Webhooks

- Events the node offers (9): `call.completed, call.outcome.updated, call.failed,
call.missed, recording.ready, meeting.created, callback.created, note.created,
dnc.created`. The enum has four more for the unreleased qualification
  candidate: `lead.qualification.completed, lead.qualification.updated,
lead.qualified, lead.disqualified`.
- Envelope: `{ event, eventId, occurredAt, workspaceId, integrationId, data }`;
  AI-call events add `data.agent`, `data.externalId`, `data.user`, `data.call`.
- Signature: `Ringee-Signature: t=<unix>,v1=<hex>` and `Ringee-Timestamp`;
  `v1 = HMAC-SHA256(secret, "<t>.<raw body>")`. The node accepts ±300 s and
  de-duplicates on `eventId`.
- Delivery: at least once, outbox drained every 5 s, 15 s timeout, retries with
  backoff, re-signed per attempt with a stable `eventId`.
- Registration: one Outbound URL per Custom Integration, set in the dashboard;
  the trigger's `webhookMethods` do not register anything.
- Timing: `call.completed` may precede transcript, recording and analysis;
  `call.outcome.updated` is not published for agent-only outcomes, so templates
  wait and read the result.

### 3.9 Commercial workflow templates

Ringee distributes these templates under
`apps/frontend/public/integrations/n8n/workflows/commercial/`. The first twelve
were sourced from `../n8n-nodes-ringee/workflows/commercial/*/workflow.json`.

| Template                         | Ringee operations                                                                    | Trigger events                      | Direct capability check |
| -------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------- | ----------------------- |
| 01 Appointment confirmation      | Start Call, Get Call Result, Cancel Call, Contact Create or Update                   | —                                   | No                      |
| 02 Lead qualification            | Start Call, Get Call Status, Get Call Result, Cancel Call, Contact Create or Update  | —                                   | Yes                     |
| 03 Instant inbound leads         | Same as 02                                                                           | —                                   | Yes                     |
| 04 Missed-call recovery          | Same as 02 + Call Get, Contact Get Many                                              | `call.missed`                       | Yes                     |
| 05 AI agent phone tool           | Same as 02 + Agent Get Many, Get Many Calls, Contact Get Many, Phone Number Get Many | —                                   | Yes                     |
| 06 CRM sales follow-up           | Same as 02                                                                           | —                                   | Yes                     |
| 07 Call summary to CRM           | Call Get                                                                             | `call.completed`, `recording.ready` | No                      |
| 08 AI receptionist handoff       | Call Get                                                                             | `call.completed`                    | No                      |
| 09 AI appointment booking        | Same as 02                                                                           | `meeting.created`                   | Yes                     |
| 10 Authorized payment reminders  | Same as 02                                                                           | —                                   | Yes                     |
| 11 Controlled sheet calling      | Same as 02                                                                           | —                                   | Yes                     |
| 12 Sales call performance report | Call Get Many                                                                        | —                                   | No                      |
| 13 Odoo contact call review      | Call Get                                                                             | —                                   | No                      |

### 3.10 Unreleased candidate (0.2.0-rc.1)

Adds qualification agent creation, configuration and results, and the four
qualification events, over routes already on `main`. It is not part of the
baseline, but the initiative must keep those routes and events stable so the
candidate can ship without a backend change.

## 4. Other baselines

### 4.1 Custom Integration scripts

Same contract as §3. Integrations are workspace-level principals: no member
narrowing; admin-only operations re-check the creator's authority in the
service. Changing either is an owner decision (plan, decision D-08).

### 4.2 MCP clients

- 65 tools (list in [PARITY-MATRIX.md](PARITY-MATRIX.md), reference in
  [generated/mcp-tools.md](generated/mcp-tools.md)); names, parameters and
  annotations are the contract. Results are one JSON text block; clients and the
  published CLI parse it. Since DP-204 every result also carries that JSON as
  `structuredContent`, and the text is byte-for-byte unchanged. No tool declares
  an `outputSchema` yet: once one does, clients validate results against it, so
  its fields become contract in the other direction (removing one is breaking).
- **Optional parameters (decision D-15).** The DP-003 suite accepts a new
  optional parameter that narrows nothing the old schema accepted under its
  name. For example, `start_ai_voice_agent_call.variables` has a string
  fallback. An optional named property of type string preserves the values
  that schema accepts. Where `additionalProperties` is unset, the fallback
  accepts all values. A new type constraint is breaking if it excludes any
  of those values.
  Phase 4 serves new filters through `search_calls`,
  `search_ai_voice_agents` and `query_call_analytics`, preserving the inputs to
  the published tools and the behavior of older clients.
- Transports: Streamable HTTP `POST /api/mcp` (stateless; a personal API key
  or an OAuth access token, MCP-010), SSE `/api/mcp/sse`, key-in-path
  `/api/mcp/k/:key/*`. The ChatGPT app's own route `/api/mcp/chatgpt/*` was
  retired with its server (DEBT-022) and answers 410 like the legacy UUID URLs.
  The 401 on `POST /api/mcp` carries an OAuth challenge (`resource_metadata`);
  its status and body for API-key clients are unchanged.
- ChatGPT card metadata (`openai/*` `_meta`, `ui://ringee/*` resources) is
  additive: other clients ignore it, and the tool snapshot is unchanged.
- Legacy UUID URLs answer 410 with a migration message; this is current
  behavior, not a change proposed here.
- Server instructions text is read by assistants; edits are behavior changes and
  go through review.

### 4.3 CLI

- Published 0.3.0 calls 37 tools with the argument shapes in its bundle; every
  call it can make must keep validating against the server schemas (fixture test
  in Phase 0).
- Credentials file `~/.config/ringee/credentials.json` (mode 0600), environment
  variables `RINGEE_API_KEY`, `RINGEE_BACKEND_URL`, `RINGEE_MCP_URL`,
  `RINGEE_USER_ID`, `RINGEE_ORG_ID`, MCP `clientInfo.name = "ringee-cli"`.
- `--json` prints the tool result object unchanged; scripts parse it.
- Exit codes today: `1` when a tool throws or a guard refuses (`--yes` missing),
  `0` when a tool answers `{ ok: false }` without `isError`. Recommendation D-04
  is implemented and will deploy with this PR: those refusals set `isError: true`
  while retaining `ok` and `error`, so the existing CLI exits `1`.

### 4.4 ChatGPT app

ChatGPT connects to the canonical endpoint `POST /api/mcp` with OAuth (MCP-010),
which serves the cards for the tools in
`packages/agent/src/operations/chatgpt-app.ts`; model-gated tools keep their
confirmation flow. ChatGPT receives the server's tools and schemas like any
other MCP client: the app's own proxy server and its route `/api/mcp/chatgpt/*`
were retired (DEBT-022). It inherits catalog changes, so catalog edits are
reviewed as ChatGPT-visible contract changes.

### 4.5 Dialer SDK

`/api/v1/sdk/*` shares the `/api/v1` prefix but uses publishable keys, origin
checks and SDK sessions (`SdkSessionGuard`). Any guard, pipe, interceptor or
OpenAPI generator added for the Public API must be scoped to the Custom
Integration controllers, never to the whole `/api/v1` prefix.

### 4.6 Extension, Attio, HubSpot

They do not use the three interfaces. They are affected only if a shared service
changes behavior; service changes in this plan are authority checks that already
hold at their routes, and their existing specs run in CI.

## 5. Known pre-existing issues

### 5.1 Calling templates versus `queuedCalls: true`

Eight templates (02, 03, 04, 05, 06, 09, 10, 11) refuse to place calls unless
`queuedCalls === false`, and `main` answers `true`. Their own release audit calls
this deliberate until a public dispatch deadline exists, because the published
node cannot send one. Any fix must not require a node release, so the options
are server-side:

1. A per-integration maximum queue wait (set on the Custom Integration in the
   dashboard) that the dispatcher enforces for calls started with that key, plus
   a new capability key (for example `integrationDispatchWindow: true`) that
   corrected templates can require instead of `queuedCalls === false`. Template
   JSON changes are not npm releases.
2. Leave as is and document that those templates need a queue-disabled
   deployment.

This is decision D-07 in the plan; nothing changes until it is made.

### 5.2 CLI legacy environment variables

`RINGEE_BACKEND_URL` + `RINGEE_USER_ID` still build a UUID URL that now answers 410. In the published 0.3.0 CLI they take precedence over a saved login. The
source CLI warns and falls back to `RINGEE_API_KEY` or a saved login when
available. An explicit `RINGEE_MCP_URL` keeps highest precedence.

### 5.3 Stale UUID connector URLs

MCP clients configured with a UUID URL (including Claude Code plugin installs)
get 410. That is the intended security behavior; the remedy is user action
(create a connector URL or use an API key), and the docs listed in AUDIT D-01
and D-02 should say so.

## 6. Gates

Every phase must pass these before merge (detail in
[TESTING-PLAN.md](TESTING-PLAN.md); all five exist since Phase 0 and run in
`pnpm test`, see [PROGRESS.md](PROGRESS.md#gates)):

1. Public API consumer contract suite built from §3 (routes, methods, statuses,
   headers, fields, errors, capabilities values, pagination maxima).
2. Webhook contract suite (event names, envelope, signature vector).
3. MCP schema baseline with an additive-only checker.
4. Published CLI 0.3.0 call fixtures validate against current schemas.
5. Template replay check: the operations and events used in §3.9 exist with the
   same shapes in the contract suite.

Since Phase 2 these are blocking too: the backend's generated copy of the tool
contracts and every document generated from the operation catalog are fresh,
and the parity report finds every tool, route and command the catalog names
(DP-207).

## 7. Release and deploy order

- The backend ships first; a client release (CLI, node) that needs a new
  capability says so and checks `GET /v1/capabilities` or `tools/list`.
- Merging to `main` triggers `deploy-aws.yml` and `npm-publish.yml`. Work in this
  plan lands without a CLI version bump until a release is approved; staging is
  the place to verify, through the existing staging flow.
- No n8n package release is planned or needed for any phase.
