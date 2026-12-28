# Integrations and consumers

Every surface listed here is a **consumer of Ringee's contracts**. Check the ones
your change touches before altering an API response, a Prisma enum, an MCP tool
schema, an SDK export or a webhook payload.

## Inbound — things that call Ringee

### Dialer SDK (`packages/dialer-sdk`, published)

Embeddable browser SDK loaded from unpkg/jsDelivr by third-party CRMs. Bundles
`@ringee/dialer-core` and `@telnyx/webrtc` via `tsup`.

- Auth: publishable key `pk_live_…` + `Origin` + OTP + live membership re-check.
- Backend: `apps/backend/src/api/sdk/*` (`@Public()` + `SdkSessionGuard`),
  services in `packages/services/src/services/sdk/*`.
- CORS: `sdkCors` is registered **before** the static credentialed CORS in
  `main.ts` so it owns SDK preflights. New origins go on the integration's
  `allowedOrigins`, not in `main.ts`.
- Calls: a `Call` row is created at authorize time (`source: "sdk"`, status
  `pending`) and adopted on `call.initiated` via a signed `X-Ringee-Call-Id`
  custom SIP header — never re-created.
- `apps/sdk-playground` exercises the real published bundle.

**Breaking change surface:** every export in `dist/index.d.ts` and
`dist/ui/index.d.ts`, and every option shape.

### Chrome extension (`apps/browser-extension`)

Click-to-dial and a side panel. `@telnyx/webrtc` is isolated to the offscreen
document by the Vite config. `src/lib/ringee-api.ts` is its API client; it sends
the same device-id header as the web app, which is what makes the
one-call-at-a-time rule treat it as a distinct device. Version lives in its
`package.json` and ships to the Chrome store — old versions stay in the field, so
API changes must be additive.

The extension and the web app do not share endpoints for a feature: the panel
reads through its own routes under `/api/extension/*` (`ExtensionController`),
which delegate to the same service as the web route and map the result field by
field. The Today tab is the web Call page's day ("My day") on
`/extension/queue`, `/extension/summary` and `/extension/lists/*`, over
`MyDayService` — never `/my-day/*`. A new panel feature gets an `/extension/*`
route over the service that owns it, so a change to a web route never reaches an
extension already in the field. (A few older calls — callbacks, meetings,
contacts, recordings — still go to shared routes.) A recording plays from
`/extension/calls/:id/recording`, decrypted server-side (`REC-001`): the panel's
CSP reaches only the API, so it cannot fetch and decrypt the stored copy the way
the web app does.

Two MV3 constraints shape the panel and the worker (2026-11-05):

- **The panel cannot renew its own session token.** Its Clerk copy holds the
  ~60 s token it loaded with, and every refresh it asks Clerk for fails, so
  without help every panel request answers 401 a minute after the panel opens.
  Saving a call outcome was one of them. The background worker loads a fresh
  Clerk client per request and always has a current token, so the panel asks it
  (`REQUEST_AUTH_TOKEN`, `lib/panel-token.ts`) whenever it has no token of its
  own or the API refused one. The worker answers extension pages only, never a
  content script. It mints the token for the request and says whose session it
  is. The panel uses it only for the user and workspace it shows, because the
  browser may have signed in to another one since the panel loaded.
- **Chrome stops the worker during a quiet call** (~30 s without an event; the
  offscreen engine reports only state changes). The call snapshot is therefore
  mirrored into `chrome.storage.session` (`lib/call-snapshot.ts`). A woken
  worker reads it back before it handles any message that reads or writes the
  call; a token request does not wait for it. Anything the wrap-up needs
  (contact, call id, start and end time) belongs in the snapshot, not in worker
  memory: without the contact, the post-call view cannot schedule a callback or
  book a meeting. Because the snapshot outlives the worker, it also records
  whose call it is: a finished call's wrap-up goes only to that user. A dial
  that a stopped worker was still authorizing is dropped when the next worker
  wakes.

### CLI (`apps/agent-cli`, published as `ringee`)

Drives the MCP tool surface. Commands mirror the tool catalog: activity,
analytics, campaigns, contacts, dnc, leads, pipelines, sessions and AI voice
agents. A renamed or retightened tool schema breaks installed CLIs.

### MCP server (`apps/backend/src/mcp` + `packages/agent`)

Transports: Streamable HTTP `POST /api/mcp` (stateless, the canonical endpoint
for every client), SSE `/api/mcp/sse`, keyed connector URLs `/api/mcp/k/<key>/…`
for clients that can send neither a header nor OAuth. The tools are registered with
`@McpTool` in `apps/backend/src/mcp/mcp.func.ts`, and MCP clients receive the
input schemas of `apps/backend/src/mcp/mcp.zod.ts`. `@ringee-io/agent` keeps a
second set of schemas (validated by the CLI before it sends), the tool catalog, prompts and agent safety rules; the skills
under `.claude/skills/` and `.agents/skills/` are generated/installed from there
(`pnpm agent:install-skills`, `pnpm agent:package-skills`). Until the two schema
sets become one (docs/developer-platform, DP-203), a tool's parameters,
required parameters and hints must match in both:
`packages/agent/src/contracts/schema-drift.test.ts` enforces it, and
`apps/backend/src/mcp/mcp.contract.spec.ts` refuses a breaking change to what
MCP clients receive.

Authorization is one layer with two mechanisms (`MCP-010`): a personal API key
(`ringee_sk_…`, `MCP-006`) or an OAuth 2.1 access token from Clerk, Ringee's
authorization server, bound to the endpoint it reached. OAuth clients discover
it from the 401 challenge and
`/.well-known/oauth-protected-resource/api/mcp`; Clerk must allow `openid` for
dynamically registered clients (ChatGPT asks for it) and include the audience in
tokens. The old URLs with a user or organization UUID in the path answer 410 —
see [SECURITY.md](SECURITY.md) and `DEBT-005`.

Business refusals carry `isError: true`, retaining JSON `ok: false` and `error`
so the published CLI reports failure with exit code 1. Successful text payloads
are unchanged. `cancel_ai_voice_agent_call` withdraws a queued call only, with
`callId` and explicit `confirm: true`; a member cannot cancel a teammate's call.
The source CLI provides `voice-agents cancel-call <callId> --yes` for the next
approved release.

`log_call_outcome` takes either a canonical `outcome` (as it always did) or a
workspace `dispositionId` from `list_dispositions`; with a disposition the
backend records the outcome it maps to and ignores any outcome sent beside it
(`DISP-005`). `outcome` became optional — a relaxation, not a breaking change for
assistants that cached the old schema. The CLI mirrors it:
`ringee dispositions list`, `ringee outcomes log <callId> --disposition <id>`.

### AI voice agents: list and trigger surfaces

External agent surfaces expose listing and execution for existing voice-agent
types. Lead Qualification also exposes configuration and result operations
through public REST, MCP, the typed agent client and CLI; configuration changes
require a current organization administrator. Simulation is dashboard-only:
exposing it elsewhere is an open decision (docs/developer-platform, VA-12). Other agent types are
created and edited in the authenticated dashboard. Access follows AGENT-011:
organization workspaces and enrolled personal workspaces can execute agents;
Lead Qualification configuration requires an organization.

| Surface            | List                                          | Trigger                                                                                     |
| ------------------ | --------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Dashboard REST     | `GET /api/ai-voice-agents?page=1&limit=20`    | `POST /api/ai-voice-agents/:agentId/calls`                                                  |
| Public REST        | `GET /api/v1/ai-voice-agents?page=1&limit=20` | `POST /api/v1/ai-voice-agents/:agentId/calls`                                               |
| MCP                | `list_ai_voice_agents`                        | `start_ai_voice_agent_call`                                                                 |
| `@ringee-io/agent` | `listAiVoiceAgents({ limit })`                | `startAiVoiceAgentCall({ agentId, to, fromNumberId, variables, metadata })`                 |
| CLI                | `ringee voice-agents list`                    | `ringee voice-agents call <agentId> --to +E164 [--from <numberId>] [--var key=value] --yes` |

The public REST routes use the API key issued for a Custom Integration. Send it
as either `X-Ringee-Api-Key: cik_live_…` or
`Authorization: Bearer cik_live_…`; never both. The key resolves the user and
organization from the stored integration, so the request accepts no workspace
identity from the client. Disabled integrations fail with `401`.

Execution-only companion routes are:

- `GET /api/v1/ai-voice-agents/phone-numbers`
- `GET /api/v1/ai-voice-agents/:agentId` (the agent and the `variables` its calls accept)
- `GET /api/v1/ai-voice-agents/:agentId/calls`
- `GET /api/v1/ai-voice-agents/calls/:callId`

The REST trigger body uses the API's existing snake-case field for caller ID:

```json
{
  "to": "+13055550123",
  "from_number_id": "00000000-0000-4000-8000-000000000000",
  "variables": { "first_name": "Carlos" },
  "metadata": { "external_id": "crm-123" }
}
```

All trigger paths converge on `VoiceAgentCallService.startCall`; none may
reimplement DNC, balance, caller-ID or variable validation. The MCP catalog marks
the trigger as credit-consuming and confirmation-required, and the CLI enforces
that contract with `--yes`. Results are read with
`get_ai_voice_agent_call`, `getAiVoiceAgentCall` or
`ringee voice-agents call-result <callId>`.

The canonical AI call outcomes emitted to consumers use the same spellings as
`CallOutcome`: `meeting_booked`, `callback_scheduled`, `no_answer`,
`no_conversation`, `not_interested` and `wrong_number`. A meeting or callback
outcome is accepted only after its live tool succeeds. A carrier no-answer,
busy result or voicemail is reported as `no_answer` — a voicemail found by
answering-machine detection included (AGENT-026), so detection adds no outcome
value; `no_conversation` is reserved for a call that was answered but contained
no meaningful exchange.

#### Idempotent starts (HOOK-008)

Send `Idempotency-Key` (1–255 characters of `A-Za-z0-9._:@/+=~-`) when the caller
can retry. The first request places the call and returns `201 { id, status,
idempotent_replayed: false }`; a repeat returns `200` with the original call,
`idempotent_replayed: true` and `Idempotent-Replayed: true`, without dialing and
without re-running the balance or DNC gates. A key reused for another agent or
number is `422`. A key whose first attempt failed before any call was placed is
refused with `409 { code: "idempotency_key_failed" }` rather than answered as a
success; a client that wants to try again sends a new key. Without the header the
response is the unchanged `{ id, status }`.

A client that retries should first read `GET /api/v1/capabilities` (HOOK-011): a
deployment that predates idempotent starts answers `404` there and ignores the
header, so a retry would dial again.

MCP/CLI use the same `startCallForClient` path, with optional `idempotencyKey`
(`--idempotency-key` in the source CLI). The server derives the scope from user
plus active workspace, separate from every integration key. Dispatch remains
`agent_mcp`; REST remains `agent_api`. A keyed MCP response adds
`idempotent_replayed`. CLI changes wait for the next approved release.

### Public REST: contacts and calls

The same Custom Integration key authenticates two more resource groups, paced at
600 requests per minute per integration (HOOK-006) and scoped to the key's
workspace (HOOK-007). They exist for server-to-server tools such as the n8n node.

| Route                                   | Purpose                                                                                                  |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/contacts?query&page&limit` | Search or list (`*` lists all). `{ data, total, page, limit, totalPages }`                               |
| `GET /api/v1/contacts/:id`              | One contact                                                                                              |
| `POST /api/v1/contacts`                 | Create; `400` if the number exists                                                                       |
| `PUT /api/v1/contacts`                  | Create or update by phone number (HOOK-009); `201` created, `200` found                                  |
| `PATCH /api/v1/contacts/:id`            | Update the supplied fields                                                                               |
| `DELETE /api/v1/contacts/:id`           | Soft delete; needs `confirm_phone_number` equal to the contact's number                                  |
| `GET /api/v1/calls`                     | Calls newest first; `contact_id`, `outcome`, `status`, `date_from`, `date_to`                            |
| `GET /api/v1/calls/:id`                 | The call as events carry it (`data.call`); `:id` is the call id or the id Start Call returned (HOOK-010) |
| `GET /api/v1/calls/:id/recording`       | The recording as decrypted `audio/mpeg`                                                                  |
| `GET /api/v1/capabilities`              | `{ apiVersion, capabilities }`: what this deployment guarantees (HOOK-011)                               |

Contact writes go through `ContactService`; calls through `CallService` and
`CustomIntegrationOutboundService`. None of them reimplements ownership checks.

### Callbacks from a live voice-agent call

Every voice-agent blueprint includes `schedule_callback`, a provider webhook
tool at `POST /api/ai-voice-agents/tools/:agentId/schedule-callback`. It accepts
an absolute future `scheduled_at` with an explicit time-zone offset and an
optional note. Agent, workspace, source call and contact are server-derived.
Provider retries return the callback already created for that conversation.

The existing callback scheduler claims due agent callbacks atomically and calls
the same person with the same agent through `VoiceAgentCallService.startCall`.
The new call retains the original variables and metadata, including
`external_id`. Callbacks created by a human keep their existing behavior and are
never dialed automatically.

### Human support from a live voice-agent call

Every voice-agent blueprint includes `request_human_support`. It is a provider
webhook tool, not an MCP tool: it is used by the speaking agent during a live
conversation when the person explicitly requests a human or another tool fails
and a person must finish the request.

- Endpoint: `POST /api/ai-voice-agents/tools/:agentId/request-human-support`.
- Model-supplied input: only `subject` and `message`.
- Server-derived context: workspace, agent, current call and contact details.
- Authorization: the per-agent secret plus the provider-filled call-control-id
  header (AGENT-003).
- Delivery: email plus push to every resolved organization admin; a personal
  workspace notifies its owner.
- Replay behavior: provider retries are collapsed to one request per call for
  24 hours. If no recipient has a usable delivery channel, the marker is
  released so a later retry can try again.

The tool returns success only after at least one delivery channel is available.
The speaking agent may promise follow-up only after that success, and never
promises a response time.

### n8n community node (`ringee-io/n8n-nodes-ringee`, separate repository)

The official n8n integration lives **outside this repository** and talks to
Ringee only through the public REST API and Custom Integration webhooks; it
imports nothing from here. It is a consumer of every route and event below, and
it is published to npm (`n8n-nodes-ringee`), so installed workflows outlive any
API change.

**Breaking change surface:** every `/api/v1` route and field in the table below,
the `Idempotency-Key` behavior, the webhook envelope and signature
(`Ringee-Signature`), and the event names in `event-spec.ts`. Additive only; the
node's own `docs/api-capability-matrix.md` records what it relies on. A change
to these needs the matrix and the node's mock (`tests/helpers/mock-ringee.ts`)
updated in the same cycle, and the Ringee side deployed before a node release
that needs it.

### ChatGPT app (`apps/chatgpt-app`)

OpenAI Apps SDK widget cards. ChatGPT connects to the canonical MCP endpoint
(`POST /api/mcp`, OAuth, `MCP-010`) like any other client, and the backend
serves the cards built here: `pnpm widgets:sync` copies the bundle into
`apps/backend/src/generated/chatgpt-widgets` (a backend test fails while it is
stale), and the card tools come from `CHATGPT_APP_CARD_TOOLS` in
`packages/agent/src/operations/chatgpt-app.ts`. There is no separate ChatGPT
server: the app's own (`chatgpt.ringee.io/mcp`) and its route
`/api/mcp/chatgpt/*` were retired (`DEBT-022`). This package also keeps a local
gallery of the cards (`pnpm dev:chatgpt-app`). Domain verification is served
from `/.well-known/openai-apps-challenge`, excluded from the `/api` prefix in
`main.ts`.

### Attio app (`apps/attio`)

Runs inside Attio's own sandboxed runtime with its own SDK, linter and rules —
see `apps/attio/AGENTS.md`. It is a separate execution environment, not a normal
Node app. Backend counterpart: `attio-app.controller.ts` / `AttioAppService`.
Its call history carries `outcome` (canonical) and, additively, `dispositionName`.

## Outbound — things Ringee calls

### CRM sync (`packages/platform/src/crm`, `packages/services/src/services/crm`)

Provider registry pattern: `provider.ts` + `registry.ts` + `providers/*`.
Registered adapters include Attio, HubSpot, Odoo (14–18 and 19+), Pipedrive,
HighLevel, Kommo, Zoho CRM, noCRM.io, Capsule, monday CRM, Bitrix24 and
ActiveCampaign. `salesforce` remains an enum value reserved for a future
adapter. Sync uses an outbox drained by Temporal. See the [CRM matrix](../product/CRM_INTEGRATIONS.md)
for provider capabilities, tests and external dependencies.

**Opening a CRM.** Registering an adapter does not offer it to customers.
`connectableCrmProviders` (`packages/platform/src/crm/connectable.ts`) decides
which CRMs accept new connections in a deployment: an OAuth CRM once its client
id and secret are set, and a CRM that uses the customer's own API key once
`CRM_API_KEY_PROVIDERS` names it. `GET /crm/providers` returns that list and
the catalog shows the others as "Soon". When the API cannot answer, the catalog
falls back to `available` in the frontend's `PROVIDER_META`, so a new CRM
starts there as `false`. Closing a CRM stops new connections only. Existing
ones stay registered, but an OAuth connection cannot renew its token without
the app credentials. The API and the workers both need them.

Provider routing data lives in `CrmConnection.providerMetadata`. The provider
checks its own tenant identifiers and HTTPS origins, and calls customer
subdomains through the public-network transport. Build provider credentials
with `toCrmCredentials` or `runWithFreshCredentials`. OAuth state is encrypted,
bound to the initiating browser and consumed once via Redis. Token refresh
renews a per-connection lease through the exchange and credential write and
updates the row only while it still holds the previous ciphertext.

Verified HighLevel, HubSpot and monday events enqueue `record.refresh` in the
existing outbox. Deliveries are deduplicated per connection and read the
source record with its current tenant credential. monday also restricts
records to the boards selected for that connection.
Apply the CRM outbox compatibility migration manually before deploying the API
and workers. New refreshes, call logs, disposition follow-ups, and jobs for new
providers use `pending_v2` and `in_progress_v2`. Workers that only claim
`pending` and `in_progress` leave those jobs available for a compatible worker,
including after rollback. Keep the additive migration in place during rollback.
Creation of a local person or company reserves the connection and external
record key on its CRM link in the same transaction. A retry can find the
original record by that key even when the provider has changed its phone or
name.

Matching uses `normalizePhoneE164` and `phoneMatchesSuffix` from
`packages/platform/src/crm/phone.ts` — the server-side phone helpers.
Call logs with a failed match lookup carry the pending phone in the outbox
snapshot. The worker resolves the match before sending the call. A disposition
saved during delivery updates the snapshot for retries and schedules a note
against the final external record in the same database transaction. The worker
stores the external account with the call result and sends the follow-up only
to that account. Only an adapter confirmation that it wrote the disposition
allows the worker to skip a matching follow-up revision.
For call logs that predate the account receipt, a call-linked follow-up fails
with an account verification error. A connection's current account cannot
establish where an earlier export landed.

noCRM person imports checkpoint the next lead offset after processing each
page, including partial pages returned when the daily quota runs out. A later
pass resumes there. People that could not be saved are queued as
`record.refresh` before the checkpoint moves past them. Phone lookup narrows the collection to possible matches
using the lead descriptions, then checks the typed phone and mobile fields.

**Per-connection capabilities.** A provider's `capabilities` constant says what
the adapter can do; `CrmConnection.capabilities` says what one connected
account allows, recorded at connect time. Outbound services skip a connection
that recorded `false` for the capability they need (`supportsTasks`,
`supportsRecordingUpload`) — an absent value means "not known", never "no".
Ask `CrmConnectionService.allows(connection, flag)`, which types the flag,
instead of reading the JSON column inline.

**HubSpot** (`providers/hubspot/`). OAuth app configured through the
`HUBSPOT_OAUTH_*` variables. The app itself is defined in `apps/hubspot`, a
HubSpot developer project (`hs project upload`): its scopes must equal the ones
Ringee requests, or HubSpot rejects the install URL, and its `uid` must never
change — see `apps/hubspot/AGENTS.md`. Details that bite:

- Every request is pinned to one date-based API version, `HUBSPOT_API_VERSION`
  in `hubspot.api.ts` — OAuth included (the `v1` OAuth endpoints stop refreshing
  on 2027-02-16). Bumping it is a reviewed code change, not configuration.
- Calls are native call activities (direction, duration, status, built-in
  outcome, inline recording). `Call.durationSeconds` includes ringing, so the
  call's status comes from its outcome and `CrmCallLogInput.answered`, never
  from the duration.
- The built-in outcome (`hs_call_disposition`) maps from the canonical
  `outcome`, never from the workspace's own disposition, which only adds a
  "Disposition" line to the body (`DISP-002`).
- A `403` is a missing scope, not a revoked token: it must never mark the
  connection revoked. Revocation is `invalid_grant` from the OAuth endpoints.
- HubSpot's searchable phone properties hold the national number (no country
  code), so phone lookups search that form as well as E.164
  (`phoneNationalNumber`), and results are re-checked against the real number.
- Creates are not idempotent in HubSpot. Calls, meetings and recording notes
  look for the activity a previous attempt left before creating one; the
  search index lags writes by seconds, so this narrows the duplicate window
  rather than closing it.
- Existing records only get their empty properties filled — Ringee never
  overwrites a name, e-mail or number someone typed into HubSpot. Every
  property the adapter writes must also be in `HUBSPOT_CONTACT_PROPERTIES`
  (what it reads): a value it did not read looks like a gap and would be
  overwritten.
- A contact a call has to create gets everything Ringee knows about the
  person (`crmPersonDetails`: name, e-mail, company, job title, website,
  LinkedIn, city, state, zip, country) and, as its owner, the HubSpot user the
  call's member is linked to (see member links below). The owner is written
  only on create; an existing contact keeps whoever owns it. The call activity
  carries the same owner, as HubSpot's own calling logs it.
- A value the portal rejects — a property it does not define
  (`hs_linkedin_url` is not on every portal), a validation rule, an owner who
  left — is dropped and the write retried without it
  (`HUBSPOT_*_OPTIONAL_PROPERTIES`), so one field never costs the contact or
  the call. `phone` is never dropped from a create.
- The person a call log found or created is linked to the number
  (`CrmMatchingService.rememberLoggedRecord`) and the call's recording is
  queued for upload right after the log lands: the recording is usually
  processed before the agent saves the outcome, when that person did not
  exist yet. Without the link a meeting booked on the call could create the
  contact a second time.

**Member links.** Which CRM user each workspace member is, per connection —
Integrations → CRM → Manage → Team. A member is linked to the CRM user with
one of their e-mails (the primary one, or one Clerk verified) until an admin
picks another CRM user or nobody; only that choice is stored
(`CrmMemberLink`). `CrmMemberLinkService.resolveCrmMemberId` answers at push
time, from a five-minute cache of the CRM's users, and never fails a sync: an
unreadable CRM costs the record its owner, not the record. An adapter opts in
with `supportsOwnerAssignment`; only HubSpot does so far, and the tab shows
the other CRMs' users read-only.

**Campaign membership from the CRM.** A synced person joins an outbound campaign
by carrying its Ringee campaign id in a field the CRM admin named `Campaign`
(also `campaign`, `Campaign ID`, `Ringee Campaign` — matched case- and
separator-insensitively by `readCrmCampaignField`). The value is read from the
adapter's normalized `customFields`, never from the raw provider payload: Attio
flattens its scalar attributes in `mapAttioCustomFields`, and Odoo exposes
`x_campaign` / `x_studio_campaign` under the plain `campaign` key.

`CrmContactSyncService` then validates the campaign against the connection's
workspace and calls `CampaignService.addContactToCampaign` — the same idempotent
door the Custom Integrations `contact.upserted` event uses, so re-syncing a
person never resets the attempts or dispositions of an existing lead. Anything
that does not resolve (a campaign name instead of an id, a campaign from another
workspace, a personal-workspace connection) is reported on the sync result and
counted in the bulk-sync log; it never fails the contact, because the contact is
what the sync exists to bring in.

### Custom Integrations (webhooks)

The generic, customer-facing integration surface.

- **Inbound**: `contact.upserted`, `company.upserted`, `contact.deleted`,
  `company.deleted` — HMAC-verified, validated against the event spec.
- **Outbound**: signed, queued and drained every 5s in batches of 100 with a 15s
  per-request timeout, with a delivery log and a failure notifier.
- **Single source of truth for both**:
  `packages/platform/src/custom-integrations/event-spec.ts`. It drives inbound
  validation, outbound payload shape **and** the customer-facing documentation
  tab in the dashboard. Changing it changes public docs and live contracts.
- Envelope: `{ event, eventId, occurredAt, data }`, plus `workspaceId` and
  `integrationId` on outbound.
- Outbound events name their actors, resolved centrally in
  `CustomIntegrationOutboundService` rather than by each producer: `data.user`
  (`{ id, email, fullName }`, the primary email) is the workspace user the event
  belongs to, and `data.agent` (`{ id, name }`) is the AI voice agent when one
  produced it. Both are ownership-checked, and a producer that already set
  either keeps its own value. Each lookup is best-effort and isolated: one that
  fails leaves its field off the payload rather than dropping the event, so
  `data.user` is absent when that user can no longer be resolved.
- Every outbound event that names a `callId` also carries `data.call`, the
  call's full detail (`buildCallDetailData`): outcome and `outcomeNote`, contact,
  shareable recording URL, the transcript with its segments, the AI voice
  agent's analysis, and the call's meetings, callbacks and campaign attempts
  with their notes. It is read centrally, workspace-scoped
  (`CallRepository.findEventDetailForOwner`), and replaces any summary a
  producer attached. Cost, provider ids and the encrypted `Recording.url` are
  never sent. It is a snapshot at queue time, so an early event can precede the
  transcript and recording.
- A call recorded with a workspace disposition carries it beside the canonical
  outcome: `data.disposition` (`{ id, name }`) on `call.outcome.updated` and in
  `data.call`, and `dispositionName` on the CRM call log, which each provider
  renders as a "Disposition" line. All additive: `outcome` keeps its meaning
  (`DISP-001`), and a call without a disposition sends exactly what it did
  before — no key at all.
- `call.outcome.updated` has one producer for outcomes a person records,
  `CustomIntegrationOutboundService.enqueueCallOutcomeUpdated`, called by every
  surface that writes one: the web and extension dialers and the MCP
  (`MeetingService.updateCallOutcome`, also on a booking), the mobile/extension
  call screen (`CallService.setOutcome`), magic-link sessions and campaign
  dispositions that map to a `CallOutcome`. It is called only when the write
  changed something: `CallRepository.recordOutcome` does not rewrite an
  identical outcome and note, and says whether it wrote, so a retried save
  publishes nothing new. The dedupe key is that write's revision
  (`<callId>:outcome:<outcome>:<Call.updatedAt>`), so an outbox replay is one
  event and a later change — another outcome, or a note on the same one — is a
  new one. Keyed on the call alone, every change after the first was dropped.
- A same-key producer replay reopens a failed outbox delivery with its original
  envelope and a fresh retry budget. Sent rows, sending rows and future leases
  are preserved; a replay never changes a delivery's payload or destination.
- A note written with an outcome (post-call view, campaign wrap-up, session) is
  also saved on the call's contact (`ContactService.addCallNote`, as the mobile
  app always did) and so publishes `note.created`, named after its author. It
  is idempotent on the stored note — not added again when its author already
  left it on the contact since the call began — so a retry adds one a failed
  save left out.
- AI voice-agent calls use the same fan-out: terminal status publishes
  `call.completed`/`call.failed`, post-call analysis publishes
  `call.outcome.updated`, confirmed callbacks and bookings publish
  `callback.created` and `meeting.created`, and the recovered recording publishes
  `recording.ready`. When the trigger metadata contains `external_id`, every
  event produced by that call exposes it as `data.externalId`. Only events
  actually produced by the call are sent, and each is filtered by the
  integration's configured subscriptions.

### Enrichment (`packages/platform/src/enrichment`)

Apollo and Prospeo behind a registry, with waterfall fallback. Billed to the
customer's own provider account, not to Ringee credits (`BILL-017`).

### Other providers

Clerk (auth, orgs, webhooks) · Stripe (payments) · Telnyx (voice, numbers,
messaging, WebRTC) · Deepgram (transcription) · Resend (email) · Firebase (push)
· S3/R2 (storage) · OpenAI / Anthropic (AI pipelines and agents).

### The address providers call Ringee back on

Every URL handed to a provider — an agent's tools, its analysis callback, a call
status callback, a calling application's event webhook — is built as
`${PUBLIC_BACKEND_URL}/api/...`, because `api` is the backend's global prefix.

**`PUBLIC_BACKEND_URL` is an origin and nothing else.** A value carrying a path
(`https://api.example.com/public`) produces URLs the provider dutifully calls
and Ringee answers `404` to — every one of them, at once, reporting the failure
nowhere a person looks. What it looks like from the outside is an agent that
says it is having a technical problem and books nothing, a call with no summary
and no outcome, and no error anywhere. Deployment configuration is responsible
for supplying the bare origin; `apiConfiguration` uses the value unchanged.

The configuration a provider **stores** — an assistant's tool webhooks, an
insight group's callback — is written at save time and outlives the code and
address it was built from. Before every dial, `ensureToolEndpoints` restores
missing tools and stale URLs while `ensureInsightGroup` re-points the callback.
That is what recovers both an agent created before a new required tool existed
and one whose URLs predate the current address.

## Contract change checklist

| Changing                    | Also check                                                           |
| --------------------------- | -------------------------------------------------------------------- |
| A Prisma enum               | frontend labels, MCP schemas, SDK types, `event-spec.ts`             |
| An `/api` response shape    | web, extension, CLI, Attio, ChatGPT app, SDK                         |
| An MCP tool schema          | `packages/agent` catalog + tests, CLI commands, skill files          |
| An SDK export               | `dist` typings, playground, `package.json` version                   |
| A webhook payload           | `event-spec.ts`, the docs tab, live customer endpoints               |
| A `/api/v1` route or field  | the n8n node (`ringee-io/n8n-nodes-ringee`), Custom Integration docs |
| Auth or ownership behaviour | every non-Clerk identity in [WORKSPACES.md](WORKSPACES.md)           |
