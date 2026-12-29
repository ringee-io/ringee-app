# packages/services — domain rules

Where Ringee's business logic lives. Consumed by `apps/backend` (HTTP), the
Temporal activities in `apps/orchestrator`, and the MCP tool layer.

Every service takes an `OwnershipContext` and enforces the workspace rule itself.
Never assume the caller already checked.

## Billing — read `docs/engineering/BILLING.md` before touching credits

`CreditService` is the **only** way a balance moves. There are exactly three doors:

| Direction   | Method                                        | Ledger        |
| ----------- | --------------------------------------------- | ------------- |
| Purchase in | `creditTopupOnce` — Stripe webhook only       | `CreditTopup` |
| Grant in    | `grantCreditsOnce` — offers, promos, goodwill | `CreditGrant` |
| Out         | `consumeCredits(ctx, amount, ref)`            | `CreditDebit` |

- The ledger row and the balance move in **one transaction**; a duplicate
  idempotency key returns `debited: false` / `granted: false` and leaves the
  balance alone. Gate side effects on that boolean.
- The idempotency `ref` on `consumeCredits` is **required** — that is what keeps
  the ledger reconciled with the balance. Two valid shapes:
  - keyed on the thing paid for (`call-cost:<callId>`) when a provider could
    redeliver the same settlement event;
  - `incurredCostDebitRef(subject, source)` when the cost was already incurred
    upstream (an AI completion), so a retry is a NEW cost, not a replay.
- Never write `prisma.credit.update` from a service. Never credit a balance from
  anywhere but the confirmed Stripe webhook.
- Auto-reload charges are started by an atomic `active -> charging` CAS and are
  credited only by the webhook. Do not re-arm to `active` anywhere else.

## Telephony — read `docs/engineering/TELEPHONY.md`

- Provider commands go through `TelephonyService` (`@ringee/platform`), never a
  Telnyx SDK import (ESLint `ARCH-001`).
- `CallService.handleTelephonyEvent` owns the call lifecycle and is the single
  writer of `Call.status`. It takes a normalized `TelephonyEvent`, never a raw
  carrier payload — do not reintroduce provider types here.
- One call at a time per user is `ConcurrentCallGuardService`, and it limits the
  personal workspace only (CALL-001). Every dial surface reserves through
  `requestDial` with its context's `organizationId`, binds on `call.initiated`
  only when the guard `appliesTo` the workspace, and releases on hangup. A new
  surface that skips it is a bug, not a shortcut.
- `isCallAlive()` returning `null` means "could not tell" — it must never be read
  as "the call ended".
- Inbound destinations are decided in one place: `inbound-routing/`. The carrier
  layer says which number was called, `InboundRouteResolverService` says who owns
  the call, and `InboundCallRouterService` rings them through one handler per
  destination type. Do not add a routing decision to a webhook handler, and do
  not add a second fallback beside `legacyInboundDestination`.

## AI voice agents placing calls on their own

Anything that dials an agent without a person pressing a button — reminder
calls (AGENT-019), scheduled agent callbacks (AGENT-014) — goes through
`VoiceAgentCallService.startCall` like every other surface, and:

- persists its correlation first: pass `idempotencyKey`, one per dial try, so a
  worker that crashed after dialing finds the earlier `AiVoiceAgentCall`
  instead of placing a second leg;
- reads `VoiceAgentCallStartError.outcome`: only `retryable_before_placement`
  may be retried; `placed_pending_reconciliation` means a leg may exist and is
  linked, never redialed;
- keeps the write that records a placed call outside the dial's own error
  handling: once `startCall` has returned, a failed write is not a failed dial.
  The claim is left to expire and the next tick links the call by its key;
- dials only on tools verified against the current blueprint: with a
  `beforePlacement` guard, `startCall` refuses an agent whose tools it could not
  verify or re-sync, before placement (`retryable_before_placement`). Tool
  parameters are not read back from the provider, so a schema change behind an
  unchanged tool URL still needs the agents re-synced;
- re-checks what it is calling about right before the dial (versions, calling
  window, DNC through `startCall`), because the row it planned from may be stale.
  `startCall` fills the contact's blank fields from the call's variables
  before `beforePlacement` runs, so a guard fenced on `Contact.updatedAt`
  re-reads the contact there instead of comparing the version its plan read.

Voice-agent work exists in both workspace types (AGENT-011): an organization,
or a personal workspace (`userId` + `organizationId: null`) enrolled in the
pilot. Deferred work rebuilds its scope from the persisted row (`workspaceOf`),
never from the workspace its owner has open now. Compare a row to a context with
`isInWorkspace` and two rows with `isSameWorkspace` — `a.organizationId ===
b.organizationId` pairs every personal row with every other, since all are null.
Admission is `voiceAgentAutomationsEnabled(row)` on the row's own
`userId`/`organizationId`; claim queries take `automationAdmissionFilter()`
inside the query. Membership and authority are
`OrganizationRepository.isWorkspaceMember` / `isWorkspaceAdmin`: a personal
workspace's only member and administrator is its owner.

A call can hold more than one agent (AGENT-021): the agent that placed it and
one that took it over through a handoff. A voice-agent tool therefore never
decides who may act on a call from `AiVoiceAgentCall.agentId` alone — it asks
`VoiceAgentHandoffService.grantFor`, which refuses the agent that handed the
call away and binds the one that took it to the meeting it was handed.

## The assistant — `services/assistant`

The floating bar on every dashboard page (`WRK-008`, `BILL-024`, `MCP-012`). Not
AI Agents (`services/ai-agents`): a change to one must not move the other. They
share the conversation tables, the event types, which only grow, and the Claude
adapter.

- It adds no operations. Its tools are the MCP server's, behind the
  `ASSISTANT_TOOLS` port that `apps/backend` implements, so its providers are
  registered by the backend and not by `ServicesModule`.
- What needs an OK is decided in `needsApproval` and enforced here. The prompt
  only explains it to the model. Never make a rule out of a sentence in it.
- Re-read the person's authority (`AssistantAuthorityService.refresh`) before
  acting for them: a turn runs for minutes and an approval waits for thirty.
- Within a turn the history only grows, and Claude's thinking goes back exactly
  as it came (`AiReplay`): it is valid only behind the same instructions, tools
  and messages.
- The instructions and the tools are a fixed prefix that Claude caches. A date, a
  name or a role goes in `renderContext`, with the message.
- Charge first, then use the reply: `settle` runs before anything is done with it.
- An Undo needs an operation that really reverses the change, and only while it
  stands as the action left it. The owning service's write is what checks that
  (`AssistantUndoService`): a read before it leaves room for a change in between.
  Otherwise the card has no button. What it takes back is named by the operation's
  own result, never looked up afterwards, and it reads `undone` only once it is.
- A key is not stored as it was sent. An AI call is found again with
  `clientIdempotencyKey(personalClientScope(ctx), key)`, as `McpFunc` starts it.
- What an approval names on its card goes into its stored input
  (`AssistantCardsService.approval`): the number a call goes out from is the one
  the person read, not the one configured when they answer.
- `payload`, `toolPayload` and `agentState` are JSONB, which gives keys back in
  another order. Compare what is stored with `isDeepStrictEqual`, never as text.
- The backoffice measures its use from these same rows, with SQL no type checker
  follows into the JSON: how a turn ended, `step`, `topic`, the `page` in the
  context, the card types, what was decided, and the ledger's `ai.assistant.*`.
  Rename one and change `AssistantUsageRepository` with it
  (`assistant-usage.spec.ts` fails first). It counts, and never returns a word
  that anybody wrote (`WRK-008`). The name on a step is one of those: Claude can
  call a tool it made up, so only the names in `ASSISTANT_TOOLS` are returned.

## Campaigns and outbound

- Campaigns are organization-only: `ensureOrganization(ctx)` first.
- Load the campaign, compare `campaign.organizationId` to `ctx.organizationId`,
  and check `campaignMemberRepo.isMember` for non-admins before returning it.
- Leads are claimed with `SELECT FOR UPDATE SKIP LOCKED`
  (`CampaignLeadRepository.lockNextLead`). Never hand-roll lead selection.
- `CampaignService.addLeadsManually`, `CampaignService.deleteLead` and
  `CampaignConfigService.transitionStatus` re-read administrator authority;
  campaign analytics enforce workspace and campaign membership there too.
  Keep `addContactToCampaign` as the existing
  workspace-checked system path for CRM sync and inbound integration events.
- Dialing must respect the calling window (`ComplianceService.isWithinCallingWindow`)
  and DNC scope. Personal and org DNC lists are never queried together.
- Campaign calls go through the same credit, concurrency and caller-ID gates as
  manual calls. Campaigns get no exemptions.

## Adding a service

Search first — `index.ts` lists every existing service, and several domains are
already split into subfolders (`outbound/`, `sdk/`, `crm/`, `ai-pipeline/`,
`offers/`, `security/`, `transcription/`). Extend the owner of the responsibility
rather than adding a second service for the same concept, and export it from the
domain barrel so `@ringee/services` stays the single entry point.

## Adding a runtime dependency

`apps/backend` and `apps/orchestrator` compile this package (and
`packages/platform`) into their own `dist`, and their Dockerfiles run that
output against the app's `node_modules`. A package imported here must
therefore also be a dependency of **both apps**, at the same version — declared
only in `packages/services/package.json` it type-checks, builds and passes
every test, then crashes the API at boot with `MODULE_NOT_FOUND` (production,
2026-10-10). Check from the built output, which resolves the way production
does: `node -e "require.resolve('<pkg>', { paths: ['apps/backend/dist/packages/services/src'] })"`.
