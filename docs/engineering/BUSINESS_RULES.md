# Business rules

Rules extracted from the code as it exists today. Each has a stable ID so it can
be referenced from code comments, tests, PRs, issues and agent instructions.

**These are constraints, not suggestions.** Do not remove, weaken or bypass one to
make an implementation easier. If a feature requires changing a rule, say so
explicitly, name the ID, and change the rule and this document deliberately.

Rules marked **`Needs confirmation`** are behaviours visible in the code whose
_intent_ could not be verified. Do not treat them as binding.

---

## Workspace & tenancy (`WRK`)

### WRK-001 — A workspace is either an organization or a single user, never both

`buildOwnershipFilter` filters by `organizationId` alone when one is present, and
by `userId` **plus** `organizationId: null` when it is not.

- **Source of truth:** `packages/platform/src/auth/ownership.types.ts`
- **Affected:** every tenant-scoped repository and service
- **Why:** one predicate for tenancy across ~90 repositories
- **Risk if violated:** an org member sees personal rows, or a freelancer's data
  merges into an organization's

### WRK-002 — A resource is never acted on by id alone

Services load the row, then check it belongs to the caller's workspace before
returning or mutating it (`CampaignService.getCampaignById` is the reference).
For a row already loaded that check is `isInWorkspace(ctx, row)`, and two rows
are compared with `isSameWorkspace` (`ownership.types.ts`): an organization
matches on `organizationId`, a personal workspace on its owner's `userId` **and**
a null organization — comparing `organizationId` alone pairs every personal row
with every other.

- **Source of truth:** `packages/services/src/services/campaign.service.ts`,
  `isInWorkspace` / `isSameWorkspace` in `packages/platform/src/auth/ownership.types.ts`
- **Risk if violated:** cross-workspace data exposure — a guessed or leaked UUID
  becomes read/write access

### WRK-003 — Org members are forced to their own data on member-scoped lists

`resolveMemberFilter` returns the requested `memberId` only for `org:admin`. An
`org:member` is pinned to their own `user.id` whatever they ask for. Freelancers
need no narrowing (WRK-001 already restricts them).

- **Source of truth:** `resolveMemberFilter` in `ownership.types.ts`
- **Affected:** pending actions, recordings, call history, callbacks, dashboard
  analytics, contacts-by-call-outcome and everything the assistant reads, acts on
  or suggests (`MCP-012`). Outcome matching and returned latest call facts use the
  same member scope; an administrator keeps the workspace view.
- **Risk if violated:** a member reads a teammate's calls and recordings

### WRK-004 — Freelancers are unrestricted; role limits apply only inside an org

`OrgAdminGuard` returns true when there is no `clerkOrgId`. `useOrgRole()` mirrors
this with `canAccessAdminFeatures = !hasOrg || isOrgAdmin`.

- **Source of truth:** `packages/platform/src/auth/org-admin.guard.ts`,
  `packages/frontend-shared/src/hooks/use-org-role.ts`
- **Risk if violated:** solo users are locked out of features they own

### WRK-005 — Frontend role checks are never the boundary

`RoleGuard` and `hiddenForMember` are UX. The server enforces the same rule with
`@OrgAdminOnly()` (47 usages) and `@SuperAdminOnly()`.

- **Risk if violated:** privilege escalation by typing a URL

### WRK-006 — Backoffice access is an email allowlist, resolved from Clerk

`SuperAdminGuard` reads the Clerk user's verified emails and compares them to
`BACKOFFICE_SUPER_ADMIN_EMAILS`, falling back to a hard-coded list.

- **Source of truth:** `apps/backend/src/api/guards/super-admin.guard.ts`
- **Note:** the fallback list must stay in sync with
  `apps/frontend/src/features/backoffice/lib/super-admins.ts`

### WRK-007 — A blocked account cannot authenticate

`ClerkAuthGuard` rejects a user with `blockedAt` set. The one exception is a
block created by a Clerk ban that Clerk has since lifted, which is repaired on
the next request; a block from any other Ringee enforcement path is never lifted
automatically.

- **Source of truth:** `apps/backend/src/clerk.auth.guard.ts`

### WRK-008 — An assistant conversation belongs to the person who started it

A conversation with the floating assistant (`AiConversation.agent = assistant`)
is private to its user inside the workspace it was started in. Nobody else opens
it, an administrator of the organization included, and they are told it does not
exist. The same person does not find it from another of their workspaces either.

It holds for every way in: list, read, stream ticket and the open stream,
message, stop, rename, archive, approvals and undo. The conversations of AI
Agents keep their own rule: an organization shares them.

Ringee's own backoffice is no exception. It measures how much the assistant is
used and by whom (messages, days, topics, tools, answers, credit), and never
gets a title, a message, an answer, or what a tool was given or gave back.

- **Source of truth:** `AiConversationService.assertAccess`, which every read and
  write of a conversation passes; `AiConversationRepository.listForOwner` filters
  the list (+ `assistant-privacy.spec.ts`); `AssistantUsageRepository` only counts
- **Why:** people write to it what they would not put in a shared record, and its
  answers carry what their own role lets them see
- **Risk if violated:** an administrator, or a teammate, reads somebody's private
  conversation or approves an action in their name

---

## Authentication (`AUTH`)

### AUTH-001 — Every route is authenticated unless explicitly made public

`ClerkAuthGuard` is registered as a global `APP_GUARD`.

- **Source of truth:** `apps/backend/src/app.module.ts`

### AUTH-002 — Every `@Public()` route carries its own proof of authorization

Verified provider signature (Telnyx, Stripe, Clerk), hashed magic-link token
(`CallSessionAccessTokenService`), SDK session (`SdkSessionGuard`), or API key
(`CustomIntegration`, or a personal key via `PersonalApiKeyGuard`). A
`@Public()` route with none of these is a vulnerability. The `ringee login`
device endpoints are the one shape without a credential up front: starting a
login grants nothing, and the key is released only against the device code
(`MCP-007`).

- **Risk if violated:** unauthenticated access to tenant data or spend

### AUTH-003 — The Ringee user id comes from the authenticated Clerk login, not the client

A request acts as the `User` row that owns its Clerk login (`User.clerkId`):
the row the Clerk webhooks sync, the block check reads, and every member picker
resolves (`/user/by-clerk-ids`). Clerk `privateMetadata.userId` caches that id.
When it names another user, the owning row wins (confirmed uncached), the guard
logs both ids and repairs the metadata. The metadata stands alone only when no
row owns the login. A missing id is repaired by syncing from Clerk on the first
request (signup race); `CurrentUser` throws when there is still none. To move a
login to another user, change `User.clerkId`: the guard follows the database.

- **Source of truth:** `ClerkAuthGuard.resolveRingeeUser`,
  `packages/platform/src/auth/clerk/current.user.ts`
- **Why:** campaign membership (`CMP-002`), member filters and blocks are all
  stored against the owning row. A login whose metadata named another id saw
  none of the campaigns it was assigned, while admins — who skip the
  membership filter — saw them (2026-12-08).
- **Risk if violated:** members refused what they were assigned; a login
  acting as another user's id

---

## Billing & credits (`BILL`)

### BILL-001 — `CreditService` is the only path to a balance

Three doors: `creditTopupOnce` (purchases), `grantCreditsOnce` (non-purchase
grants), `consumeCredits` (debits). Nothing else may write `Credit.amount`.

- **Source of truth:** `packages/services/src/services/credit.service.ts`
- **Risk if violated:** unaudited money movement, no idempotency

### BILL-002 — Credits are added by the confirmed Stripe webhook, and only there

`creditTopupOnce` is called exclusively after Stripe confirms payment — for
one-time top-ups, saved-card charges, auto-reload and monthly-fund cycles alike.
Monthly funding reads the finalized invoice's subscription metadata and subtotal
(before discounts/tax), never the subscription's mutable current amount.
Direct PaymentIntent discounts refuse first-purchase, redemption-capped and
product-limited coupons: these require native Stripe redemption, which merely
changing an intent's amount does not perform.

- **Source of truth:** `credit.service.ts`,
  `apps/backend/src/api/routes/stripe.controller.ts`
- **Risk if violated:** credits granted for a payment that never settled

### BILL-003 — Every balance change is idempotent and ledgered in one transaction

The `ref` on `consumeCredits` is required, so no debit can take an unledgered
path. See [BILLING.md](BILLING.md) for which of the two key shapes to use.

`CreditTopup`, `CreditGrant` and `CreditDebit` each hold a unique idempotency key
written in the same transaction as the balance move. A duplicate key returns
`false` / `debited: false` and leaves the balance untouched.

- **Source of truth:** `packages/database/src/database/repositories/credit.repository.ts`
  (`consumeOnce`, `grantOnce`, `topupOnce`)
- **Risk if violated:** a Stripe webhook retry or a duplicated Telnyx `call.cost`
  double-charges the customer

### BILL-004 — Replays must not re-fire side effects

Callers gate notifications, analytics and auto-reload re-arming on the boolean
returned by the idempotent methods.

- **Source of truth:** `consumeCredits` → `if (result.debited)`

### BILL-005 — Balance changes are atomic increments, never read-modify-write

`prisma.credit.update({ data: { amount: { increment } } })`.

- **Risk if violated:** concurrent calls overwrite each other's debits

### BILL-006 — Auto-reload charges exactly once per drop below threshold

An atomic `active -> charging` compare-and-swap (`tryBeginAutoReload`) elects one
winner among concurrent `consumeCredits` calls. The winner stays `charging`; only
the confirmed webhook credits the balance and re-arms to `active`. A stable
per-minute Stripe idempotency key backs this up.

- **Source of truth:** `CreditService.checkAutoReload`
- **Risk if violated:** repeated card charges while the balance stays low

### BILL-007 — Auto-reload requires a saved card and explicit consent

`enableAutoReload` resolves the payment method from Stripe (not from local
state), refuses with `requires_payment_method` when absent, and stores
`autoReloadConsentAt`. It does **not** charge at setup.

### BILL-008 — A failed auto-reload stops firing until the user acts

Status moves to `requires_payment_method` (card needs replacing) or `failed`
(transient decline). Neither re-arms on its own.

### BILL-009 — A call is refused when the caller has no credit

Checked at three points: dial pre-flight, the `call.initiated` webhook
(`ensureCallAffordable`), and again on answer (`enforceAnsweredCreditPolicy`).
A live call is hung up when the balance is not positive.

- **Source of truth:** `packages/services/src/services/call.service.ts`
- **Why:** the browser places the WebRTC leg, so a client can skip any single
  client-side gate

### BILL-010 — A low balance caps call duration

At or below `LOW_BALANCE_USD` ($2) an answered outbound call is capped at
`LOW_BALANCE_MAX_CALL_SECONDS` (5 minutes). A desk phone gets the same cap as
the bridge's Telnyx `time_limit_secs`, counted from the answer.

### BILL-011 — `canCall === false` blocks outbound calling outright

Checked before the balance, at both pre-flight and answer. An in-flight call is
hung up.

### BILL-012 — Call cost is settled once, from the provider CDR

The `call.cost` webhook is the settlement event. A non-null `Call.totalCost` is
the idempotency guard, on top of the `call-cost:<callId>` ledger key.

- **Source of truth:** `CallService.handleTelnyxEvent`, case `call.cost`

### BILL-013 — Customer price = provider cost × margin, with recording priced separately

`calculateCallCharge` applies `CALL_PROFIT_MARGIN` to every non-recording cost
part and `CALL_RECORDING_PROFIT_MARGIN` to the `call-recording` part. When the
carrier omits `cost_parts`, `total_cost` is treated as voice cost. A call that
presented a verified caller ID adds `CALLER_ID_PROFIT_MARGIN_SURCHARGE`
(default 0 — no surcharge).

- **Source of truth:** `packages/services/src/services/call-cost.util.ts` (+ spec);
  multipliers validated at startup in `@ringee/configuration`
- **Risk if violated:** silent margin loss on every call

### BILL-014 — Amounts are USD floats; margins are multipliers ≥ 0

`Credit.amount`, `Call.totalCost` and top-up amounts are `Float` USD.
`CreditTopup` additionally stores `amountCents`. Every margin is read and
validated at startup by `@ringee/configuration` — a malformed value refuses to
boot rather than quietly billing the wrong amount.

### BILL-015 — Messages, transcription and AI pipelines are billed like calls

`message-cost:<messageId>`, `transcription-realtime:<headerId>`,
`transcription-recording:<headerId>` — each with its own margin env var. AI
pipeline runs are priced per token and refuse to complete on an unpriced model or
a zero charge (`AiPipelineChargeError`). A reply the pipeline rejects after it
consumed tokens (a required tool call answered in plain text) is billed too,
before the run fails (`chargeFailedReply` → `AiPipelineReplyError`, which carries
the charge so the run still reports it).

### BILL-016 — Caller-ID verification is charged per attempt sent

Flat `CALLER_ID_VERIFICATION_FEE` (default $1.00). A caller with a balance below
the fee is refused with HTTP 402. The debit is keyed to the verification
_attempt_, so re-sending a code bills again while a double-submitted request does
not; a provider rejection refunds through the ledgered grant path.

- **Source of truth:** `packages/services/src/services/caller.id.service.ts`

### BILL-017 — Lead enrichment does not consume Ringee credits

Lead search / reveal / import bill against the user's own connected provider
(Apollo or Prospeo), not the Ringee balance.

- **Source of truth:** `packages/services/src/services/enrichment/`, agent rules
  in `packages/agent/src/rules/index.ts`
- **`Needs confirmation`** — verified for the current provider set; whether it is
  a permanent product rule is not stated in code

### BILL-018 — Free-trial calls are granted manually, one request per user

`FreeTrialService.createRequest` is idempotent per user and emails the Ringee
team. `User.freeCallTrial` then bypasses the pre-answer credit gates.

- **Note:** the `call.cost` handler deliberately charges **anyway** — the comment
  reads "Free-call trial intentionally disabled: always charge credits". Trial
  users can therefore reach a negative balance. **`Needs confirmation`**
- Desk phones follow the same `call.cost` behavior since 2026-12-04; before, the
  desk-phone handler spent the trial instead of charging, but it never ran
  (no desk-phone connection sent `call.cost`).

### BILL-019 — A falling balance is announced at the points where it changes what the product does

`CreditService.consumeCredits` hands every ledgered debit to
`CreditBalanceAlertService`, which alerts only when that debit **crossed** a
threshold — so each tier fires once per drop and re-arms on the next top-up,
without needing stored state to decide that.

A second guard sits behind it: `isFirstDelivery` claims a per-workspace,
per-tier Redis marker (`SET NX`, one-hour TTL) and suppresses the alert when
the key already exists. It exists to stop two debits that commit in the same
instant from both reporting one crossing; the side effect is that a workspace
that tops up and crosses the same tier again inside the hour is not alerted a
second time. A Redis failure allows the send rather than silencing it.

| Tier            | Organization | Personal | What it means                                      |
| --------------- | ------------ | -------- | -------------------------------------------------- |
| `early_warning` | $5           | —        | nothing restricted yet                             |
| `call_cap`      | $2           | $2       | answered calls are hung up at 5 minutes (BILL-010) |
| `depleted`      | $0           | $0       | workspace inactive; no outbound call is placed     |

- **Source of truth:** `packages/services/src/services/credit-policy.ts`
  (thresholds, shared with the call gate) and `credit-balance-alert.service.ts`
- **Delivery:** email to every recipient, plus push to each registered device.
  Organizations alert their **admins**; a personal workspace alerts its owner.
- **Why:** the $2 tier is not a courtesy — it is the point where BILL-010 starts
  cutting conversations off mid-call, and a customer who is not told blames the
  line, not the balance.
- **Best-effort:** an alert failure must never fail the debit that triggered it.

### BILL-020 — An AI voice agent call settles twice, from two different meters

The voice leg settles like any other call (BILL-012). The AI half — the
provider's conversation engine and its LLM tokens — is metered separately, is
not in `cost_parts`, and is only published to the provider's usage records some
minutes after the call ends. So it settles on its own:

- Price is the provider's **own reported cost** × `AI_VOICE_AGENT_PROFIT_MARGIN`.
- Debited once under `ai-voice-agent-cost:<callId>`, with
  `AiVoiceAgentCall.costSettledAt` claimed before the debit as the replay guard.
- **Claimed is not debited.** The claim and the debit are two writes with no
  transaction around them, so `costSettledAt` (priced, and owned by this worker)
  is tracked apart from `aiCostDebitedAt` (credits actually taken). A call
  interrupted between the two is claimed but undebited, and the reconciler
  looks for exactly that — `costSettledAt` alone as the sweep filter made such a
  call invisible forever, and the revenue was silently written off. The retry
  reuses the same `ai-voice-agent-cost:<callId>` key, so finishing a debit that
  did land is a no-op rather than a second charge.
- **An empty usage response means "not published yet", never "free".** Settling
  at zero on an empty answer silently gives the call away, so the reconciler
  retries on a schedule instead.

**The voice leg of an agent call settles from the same reconciler**, not from
the cost webhook. `call.cost` is an event of the calling application an agent's
calls go out through, and that application can only deliver TeXML form
callbacks — never the Call Control JSON envelope `/api/call/webhook` verifies.
An agent call waiting on that webhook is an agent call priced at nothing.

- Read from the provider's `sip-trunking` records, which are keyed by the
  control id Ringee writes down when it places the call — so the leg is priced
  from a handle that exists before any webhook could have arrived.
- Priced with `CALL_PROFIT_MARGIN` through the same `calculateCallCharge` the
  webhook uses, written to the same `Call.totalCost` / `costMeta`, and debited
  under the same **`call-cost:<callId>`** key. The key is globally unique, so if
  the webhook ever does arrive only one of the two paths can charge for the leg,
  and `totalCost` is the marker both read before pricing.
- All of a call's legs are summed, not just the first — a failed attempt before
  the one that connected is its own record.

**Either provider handle is enough to reconcile.** `providerConversationId` is
only ever written by the conversation webhook, so requiring it in the sweep
filter hid every call whose webhook never arrived — permanently, and silently,
because those are exactly the calls nothing else was going to price. The sweep
accepts `providerCallControlId` and backfills the conversation id from the
records themselves.

A call that asked for answering-machine detection carries a third part, priced
rather than metered and settled by the same sweep under its own key: BILL-023.

- **Source of truth:** `services/voice-agents/voice-agent-billing.service.ts`
  (+ spec); swept by the `ringee.voice-agent-sweep` Temporal Schedule

### BILL-021 — A published price is produced by the code that charges for it

Every price on the public country pages comes from the same server code that
bills the real thing, through `NumberPricingCatalogService`: number prices from
`TelephonyService` (carrier cost × the number margin), per-minute prices from
`TelephonyRateService` (deck cost × `CALL_PROFIT_MARGIN`, BILL-013), and the
agent minute from the provider's published list price ×
`AI_VOICE_AGENT_PROFIT_MARGIN` (BILL-020). The result is written to a committed
snapshot by `pnpm --filter backend run generate:number-pricing`, which also
records the margins it ran with.

- A price is quoted only where it is real. A destination the rate deck does not
  price is published as unknown, never filled in with a placeholder.
- A number type the carrier covers but holds no inventory of is still sold — by
  advance order — so it is published at the carrier's own list price, marked
  `advance_order`, and flagged on the page as ordered on request rather than
  bought in the dashboard. The list price may only be published where it is
  proven to describe that country: it must equal, to the cent, the price of
  every type the same country _could_ be sampled in. Where it does not (the
  NANPA countries, whose $1 numbers are listed at international rates) or where
  nothing could be sampled to check it against, the type stays unavailable.
- A single empty inventory answer is not proof of an empty range: the carrier
  answers empty for ranges it serves numbers from minutes later, and an empty
  answer decides whether a whole country is published, so it is confirmed once
  before it is believed.
- Never re-type a price into marketing copy or compute one in the frontend.
  Regenerate the snapshot instead — a hand-written figure is a figure that
  drifts from the invoice.
- **One deliberate exception (2026-09-28): the headline calling price.**
  Marketing copy outside the country pages quotes calls "from $0.012/min", a
  floor chosen by the product owner. It exists once, as `CALL_RATE_FROM` in
  `apps/frontend/src/features/marketing/content/phone-numbers.ts`, clamped to
  never undercut the cheapest minute in the snapshot, so a moving rate deck
  can only raise it and the "from" claim stays true. New copy imports it.
  Older copy still writes the figure out — `marketing.json` (every locale),
  `everywhere-mode.tsx`, the request-demo page, `public/llms.txt` and
  `public/llms-full.txt` — and must change with it. Country pages and the
  `/phone-numbers` index keep quoting the snapshot's own rates.
- **Source of truth:** `packages/services/src/services/number-pricing-catalog.service.ts`
  and `country-rate.util.ts` (+ specs)
- **Risk if violated:** a published price the product does not honour

### BILL-022 — The first-list onboarding gives a workspace $1, once, for its first list, only at $0

The Call page's onboarding ends when the user has a list they created for
themselves with somebody in it (`POST /onboarding/first-list/:listId` checks
the list, never the client's word). The gift belongs to the **workspace**: a
person's own workspace once, an organization once — never once per member.
Finishing adds `FIRST_LIST_REWARD_USD` ($1) only when all of these hold:

- it is the workspace's first list (its oldest one) — another list never pays,
  at $0 or not, and a workspace that already had lists is past its first;
- it is the first time this user finishes it in that workspace — a first time
  that paid nothing, because there was credit, closes it all the same;
- the user manages the balance (a freelancer, an org admin) — a member
  finishes it without a gift, and their request never reads the
  organization's balance (`CALL-014`);
- the balance is at $0 to the cent — a workspace with credit, or in debt,
  gets nothing.

It is a `grantCreditsOnce` keyed `onboarding:first-list:<org:id|user:id>`, so a
workspace is paid once whoever finishes it and however often it is retried;
the step is stamped on the user per workspace (`first_list`,
`first_list:<orgId>`) after the grant. A failed completion stays retryable on
that original list, including after a reload; the UI only marks it complete
after the server confirms it. Draft cleanup deletes only a still-empty list.

- **Source of truth:** `OnboardingService.completeFirstList` (+ spec)
- **Risk if violated:** free credit farmed by repeating the onboarding or by
  each member of an organization, or paid on top of money a customer already
  has

### BILL-023 — An agent call's answering-machine detection is charged once, at its published price

Answering-machine detection on an outbound agent call (AGENT-026) is a third
part of the call's price, beside the voice leg and the AI half (BILL-020). The
provider reports a detection as a usage record type of its own (`amd` in its
detail records), which the agent settlement does not read, and that record is
keyed by the call's session and leg rather than the control id Ringee holds.
So a detection is priced, not metered:

- The price is the provider's published price for the mode the call pinned
  (`MACHINE_DETECTION_LIST_PRICE_USD`: Standard $0.002, Premium $0.0065) ×
  `CALL_PROFIT_MARGIN`, the margin of the call it belongs to — $0.005 and
  $0.01625 at the production margin of 2.5.
- It is owed once a verdict was recorded (`AiVoiceAgentCall.answeredBy`),
  whatever the verdict: a detection that found a person costs the same as one
  that found a machine. A call that asked for none (`amdMode` null) or got no
  verdict — nobody answered — is charged nothing, and switching detection on
  costs nothing by itself. A call placed while the switch was on is charged for
  its detection even if the switch was turned off since.
- It is debited once, under `amd-detection:<agentCallId>` (source
  `telnyx.amd.detection`), by the `ringee.voice-agent-sweep` settlement and
  never by the callback. The price is claimed on the call before the debit
  (`amdCostUsd`, `amdChargedCredits`, first claim wins), so a retry debits the
  amount first priced, never one recomputed after `CALL_PROFIT_MARGIN` changed,
  and the call's breakdown always matches its ledger row. `amdDebitedAt` is
  written after the debit: a crash between the two retries into the ledger's
  duplicate refusal and only writes the marker, and `listUnsettled` keeps a
  call with a verdict and no marker until it is written.
- The agent settings quote the same function (`machineDetectionCharge`), so the
  price a workspace is shown is the price it pays (BILL-021).

Verify on staging before production: that the provider's `amd` records for
agent calls show one detection per answered call at these prices, and that no
part of a detection is also inside the `sip-trunking` cost of the leg.

- **Source of truth:** `voice-agents/voice-agent-machine-detection.ts`
  (`machineDetectionCharge`), `VoiceAgentBillingService.settleMachineDetection`
  (+ `voice-agent-machine-detection.spec.ts`)
- **Risk if violated:** detections given away (paid to the provider, never
  charged to the workspace), charged twice, or charged on calls nobody answered

### BILL-024 — The assistant is sold at Claude's exact price

The floating assistant's tokens are paid with the workspace's credit at what
Claude charges for them, with no margin. The margin is the constant 1:
`AI_TOKEN_MARGIN` belongs to AI Agents, may be higher, and never applies here.

- Every reply of the model is one debit, at the tokens Claude reported for it,
  including one the person stopped, one that failed halfway and the summary that
  compacts a long conversation. A refusal Claude does not bill is not charged.
- The price of Haiku 5.5 depends on the whole prompt: input plus cache reads plus
  cache writes. Past 100,000 tokens everything in that reply costs five times
  more, output included (`computeTokenCost`).
- A reply is a cost already incurred, so its key is `incurredCostDebitRef`. A
  debit that fails is retried under the same key; if it never lands the turn ends
  and spends nothing else.
- A model without a price in `pricing.ts` costs 0 there, so the assistant is not
  offered with one and no turn starts: it is never given away in silence.
- No turn starts at a balance of zero, and one that runs out stops before the
  next reply. The balance belongs to the workspace: a member of an organization is
  told to ask an administrator and is never shown an amount (`CALL-014`).
- What an action costs by itself, such as an AI voice agent's call, is charged as
  always, apart from the tokens.

- **Source of truth:** `AssistantBillingService` (+ `assistant-billing.spec.ts`),
  `packages/platform/src/ai-agents/pricing.ts` (+ `pricing.test.ts`)
- **Risk if violated:** customers pay a margin they were told does not exist, or
  Ringee pays for replies nobody was charged for

---

## Telephony — calls (`CALL`)

### CALL-001 — One call at a time per user in the personal workspace, across every device

Enforced by `ConcurrentCallGuardService` with three stores: a Redis `SET NX`
lease (atomicity), Postgres `Call` rows (truth), and the provider (referee).

Only the **personal workspace** is limited. A dial inside an organization the
user belongs to is always allowed, takes no lease, and an organization call never
occupies the personal slot (`appliesTo`, `occupiesTheUser`). Membership is
verified because the `call.initiated` backstop reads the organization from a
browser-set header.

- **Source of truth:** `packages/services/src/services/security/concurrent-call-guard.service.ts`
- **Why:** stops a freelancer sharing one personal account between several people
  instead of buying the Organization plan and inviting them; an organization has
  already paid for that, so it is not limited
- **Risk if violated:** account sharing, or — inverted — a user locked out of
  calling by a ghost call

### CALL-002 — The rule is per user id and never crosses users

A dial is never refused because of another person's call.

### CALL-003 — Inbound ringing does not occupy the user; org calls never do

A ringing inbound leg has not been picked up. No organization call occupies the
personal slot (CALL-001) — which also covers organization inbound rows, attributed
to the member they ring or who answers them (NUM-010) rather than to a dial that
member placed. Server-originated
voicemail drops likewise occupy nobody,
and so do AI voice agent calls: the agent is the one talking, and counting its
call would lock the owner out of their own dialer for its whole duration.

- **Source of truth:** `occupiesTheUser`, `isServerOriginatedDrop`,
  `isVoiceAgentCall` (the last reads `Call.source`, which is safe because only
  the agent call service ever writes that value)

### CALL-004 — A call row older than the trust window must be confirmed live before it refuses a dial

`confirmStillLive` asks the provider and closes the row when the leg is gone. If
the provider cannot be reached, the row is believed up to a hard limit (15 min
ringing / 8 h connected) and then closed anyway.

- **Why:** one lost `call.hangup` webhook must not lock an account out of calling

### CALL-005 — The `call.initiated` webhook is the authoritative concurrency backstop

Client-side checks can be skipped — the browser talks to Telnyx directly. Every
outbound leg is re-checked server-side and hung up if the user is already busy.

### CALL-006 — A lease is released only by the leg that owns it

`release(userId, callControlId)` no-ops when the lease is bound to a different
call, and `releasePending` only drops an unbound lease owned by the same device.

- **Risk if violated:** a late hangup frees the slot for a second device

### CALL-007 — `CallStatus` is the domain state; Telnyx states stay in the provider layer

`pending → ringing → answered → recording → completed | failed`. `pending` is
excluded from "occupying" statuses because the SDK creates a pending row at
authorize time.

- **Source of truth:** `CallStatus` in `schema.prisma`;
  browser-side mapping in `packages/dialer-core/src/engine/state-map.ts`

### CALL-008 — `CallService.handleTelephonyEvent` is the single writer of call state

Every provider event is normalized at the controller and funnels through it. Voicemail-drop legs are routed out
first; SDK legs are adopted via a signed correlation header rather than creating
a duplicate row.

### CALL-009 — Webhooks that arrive out of order are parked and replayed

A hangup that beats `call.initiated` is stored in Redis and applied once the row
exists, so a call never stays `ringing` forever.

- **Source of truth:** `parkOrphanCallEvent` / `replayParkedCallEvents`

### CALL-010 — `isCallAlive() === null` means "unknown", never "ended"

- **Source of truth:** `packages/platform/src/telephony/interfaces/telephony.service.ts`

### CALL-011 — Call outcomes are a closed set

`CallOutcome`: `meeting_booked`, `sale`, `interested`, `follow_up`,
`callback_scheduled`, `not_interested`, `no_answer`, `no_conversation`, `voicemail`,
`wrong_number`, `gatekeeper`. `hangupCause` distinguishes a real no-pickup from a
carrier rejection, since neither sets `answeredAt`.

A workspace names its own dispositions ("Demo booked", "Wrong person"), but each
one maps onto a value of this set (`DISP-001`). The set itself does not grow
with them: `Call.outcome` is always one of these.

### CALL-012 — An answered call is one that connected, outcome or not

The dashboard counts a call as answered when `answeredAt` is set, whether or not
anybody recorded an outcome for it. The outcome only overrules that signal the
other way: an answer its agent recorded as `voicemail` or `no_answer` reached a
machine, not a person. `completed` status is never a signal — every call
reaches it on hangup.

A server-originated voicemail drop (CALL-003) is never answered: the mailbox's
pickup stamps `answeredAt` on a leg nobody is on. It is recognised by the
`client_state` it was dialed with, not by `source`.

A campaign's connected attempts — its contact rate, and the talk time "per
connected call" — follow the same rule on the attempt's canonical outcome
(`DISP-002`), so the campaign page, the backoffice and the dashboard read a
voicemail the same way.

- **Source of truth:** `answered-call.sql.ts` (`UNANSWERED_OUTCOMES`,
  `answeredCallWhere`, `isAnsweredCallSql`, `isConnectedAttemptSql`), counted
  by `DashboardRepository`, `OutboundAnalyticsRepository` and
  `BackofficeCampaignRepository`
- **Risk if violated:** counted by outcome alone, every connected call without
  one disappears — a workspace whose outcomes never reached the row
  (external-carrier calls, 2026-10) read 0 answered out of 35 connected calls.
  Counted by `answeredAt` alone, every voicemail reads as a contact: a
  campaign's contact rate counted the attempts its agents marked voicemail,
  and every delivered drop was an answered call on the dashboard (2026-10)

### CALL-013 — "My day" never offers a call that something else will place

The Call page's queue (`GET /my-day/queue`; in the Chrome extension's Today tab,
`GET /extension/queue`) is manual calling only. It leaves
out campaign callbacks — when one comes due the campaign re-queues its lead —
and the callbacks an AI voice agent scheduled, which the agent places itself:
those that reuse their source call's id, and those assigned to an agent for a
handoff request (`CallbackTask.agentCallbackKind`, AGENT-021).
Persistent objectives (AGENT-022) are also excluded, including during manual
takeover: their explicit lifecycle owns the work. Only blocked exceptions count
toward the responsible member's actionable pending-action badge.
An item leaves the queue once it is handled: a missed call when anyone in the
workspace has called the number since, a follow-up when its owner has called
the contact after it was raised, a callback only when it is completed or
cancelled (calling it from the queue completes it, as the callbacks list
always did). An authorization row without a carrier leg is not a placed call.
A note or message added to an inbox thread does not return its missed call.
Reasons at different numbers of one contact remain separate queue items.
Once nothing in the queue can be called now, "Call next" goes
through the list the person picked (`LIST-005`), which sets aside anyone
called since they joined it and anyone with a callback open.

- **Source of truth:** `packages/services/src/services/my-day/`
- **Risk if violated:** a person and the dialer — or an agent — reach the same
  contact twice; and "Call next" offers the person who was just called.
- **Do not** add a source to the queue without deciding who else dials it.

### CALL-014 — "My day" shows the person their own day, never a teammate's

Everything on the Call page is the signed-in person's, in the workspace they
are in: their personal workspace, or their own share of the organization. The
queue holds their callbacks and follow-ups, and only the missed calls on their
lines or assigned to them; the day summary counts their calls and their
bookings; a number's answer rate counts only the calls they placed from it;
the lists they can pick, and the list names on the queue, are only the lists
assigned to them (`LIST-005`). That holds for admins too — the team's numbers
live on the dashboard and the rotation report. The balance and its top-up are shown only to whoever may
manage them (a personal workspace's owner, an organization admin).

- **Source of truth:** `packages/services/src/services/my-day/`,
  `DashboardRepository.getMyDaySummary`,
  `CallerIdRotationService.getNumberPerformance`
- **Related:** `WRK-003`; `WRK-005` — hiding the balance is UX. The server
  enforces who may top up (the Stripe checkout routes are `@OrgAdminOnly()`),
  but `GET /credits/balance` still answers any member.

### CALL-015 — A missed inbound call always reaches someone: in "My day", and by email

An inbound call is missed when nobody took it: no `answeredAt` and no member's
claim (`answeredByUserId`). How long it rang is no signal — `durationSeconds`
runs from the first ring. Every path that ends a call — the main webhook, the
desk phones' webhook, and the stale-call sweep when a hangup never arrived —
puts it on its caller's conversation; a missed one reopens a resolved or
archived conversation and, in an organization, moves an unassigned one onto
the line of the member who called that number last, before the call came in —
whatever number, route or ring group it rang, since the caller is most likely
calling them back. Only a current member's call with a carrier leg counts; when
there is none, it goes to the person the call rang for (`Call.userId`,
`NUM-010`). Routing still decides what rings: only whose queue the missed call
lands in changes. A conversation somebody assigned stays with its assignee.
That is what lists it in "My day" (`CALL-013`, `CALL-014`).

It is emailed once per call, and someone always gets it: the person whose queue
lists it (the conversation's assignee when it has one, otherwise the line's
owner — the last caller, as above); in an organization, when that person
cannot be emailed — they left the workspace, or have no address — every member
of the team; in a personal workspace, its owner. The email carries who called,
the line and workspace,
the contact's details and latest notes, and a link back to the caller. A caller
who hid their number is announced too, without the link. The missed-call
notification preference does not stop it (it is the mobile app's push switch,
as for reminders). A refused send is retried twice and then logged; a backfill
of past calls files missed calls but announces none.

- **Source of truth:** `isMissedInboundCall` / `missedCallThreadPatch`
  (`services/inbox/missed-call.ts`), `InboxTimelineService.recordEndedCall`,
  `CallRepository.latestOutboundCallerTo`, `MissedCallNotificationService`,
  `StaleCallSweeperService`
- **Risk if violated:** a call that rang unanswered is filed as completed and
  never reaches anyone's queue (every one that rang for a second or more was,
  until 2026-10); a lead returning a rep's call lands in the queue of whoever
  the route rang — the number's owner, a ring group's — and the rep who called
  them never sees it (until 2026-10); a missed call nobody is told about; a
  webhook redelivery emails twice; a former member receives a workspace's
  contact notes.

### CALL-016 — Activities and Callbacks show an org member only their own records

The two history screens read through the server, which narrows an organization
member to their own rows (`resolveMemberFilter`) whatever `userId` they send:
the calls (`GET /telephony/calls`, `include=activity`) and the callbacks
(`GET /callbacks`), and with them their counts (`/summary`) and the values the
filters offer (`/filter-options`) — so a teammate's name, number or company
never reaches a member through an option either. The lists a row names, and the
list a row can be filtered by, are only those the viewer may see (`LIST-001`),
and the callback a call links to is the member's own. Whoever runs the
workspace sees all of it and may narrow it to one person.

Callback lifecycle writes follow the same member scope through the dashboard,
MCP and CLI. The service checks ownership before cancelling, completing or
rescheduling a callback. Standalone scheduling and rescheduling require a
future time. A worker's active claim fences lifecycle writes, and a repeated
completion preserves the first completion time. Integration-key requests use
the integration's stored workspace.
Programmable call detail applies the member scope to its linked callbacks and
meetings as well as to the call itself.

Connected and talk time count answered calls (`CALL-012`). Overdue is measured
on the server's clock; "today" is the viewer's own day, which only the browser
knows and sends as `dayStart`/`dayEnd`.

AI voice agents work the same calls and callbacks people do, so both screens —
and the call history — also narrow to who handled a record (`agentId`): one
agent, every agent (`any`) or only people (`none`), and the counts follow. A
call is an agent's when it carries an agent's mark — `source = ai_voice_agent`
or an agent call bound to it; one agent's calls are those it placed or answered
and those it took over (AGENT-021), so a call two agents worked counts for both.
A callback is an agent's when the agent places it: assigned to it (`agentId`: a
handoff, a follow-up objective, a qualification), or scheduled on its own call
with `schedule_callback`, which names no agent and reuses its agent call's id
(`AGENT-014`). A callback a person scheduled from an agent's call stays the
person's: telling the two apart compares ids, so a period with more than 20,000
such callbacks is refused with a request for a shorter one, never guessed.
`userId` still names the member who owns a record: an agent call carries the
person or automation owner that started it, so a member's own work is that
member with "only people". The agents offered come from the records the viewer
may see, like every other option.

- **Source of truth:** `historyViewer` / `optionalAgentFilter` (`apps/backend/src/api/routes/history.query.ts`),
  `callHistoryWhere` / `callAgentWhere` / `CallRepository.summarizeHistory` /
  `historyFilterOptions` / `historyAgentOptions`, `callbackHistoryWhere` /
  `callbackAgentWhere` / `CallbackTaskRepository.summarizeHistory` /
  `historyFilterOptions`, `repositories/history-filters.ts`
- **Related:** `CALL-014` (the Call page is always the person's own day),
  `LIST-001`
- **Risk if violated:** a member reads a teammate's calls, callbacks or
  contacts through the history screens, their counts or their filter options;
  an agent's work is counted as a person's (or a person's callback as the
  agent's), and the two cannot be measured apart.

### CALL-017 — A shared call shows only what its sharer chose, until the link is revoked or expires

«Share» makes a public link to one call — from the Activities detail, the call
detail screen, and the «Share call» item of a call list's row menu (call
history, recordings, an agent's calls), which reads the link only when chosen.
Whoever may open the call may share it, change what its page shows and revoke
it: an admin any call in the workspace, an organization member only their own
(`CALL-016`).
A call has one live link at a time — a partial unique index on `callId` where
`revokedAt IS NULL` settles two creations racing — and a second «Create link»
returns the live link instead of replacing a URL someone already copied. Its
options change that same link at once. It never expires unless 7 or 30 days are
chosen, counted from when they are.

The page (`/c/<token>`, read from `GET /api/shared-calls/:token`) is rebuilt
from the call on every open, by `buildSharedCallView`, only from what the link
allows: the recording, the transcript, the outcome with its next step, the
contact's name and company, the agent's name, the notes, the phone numbers and
the download. Cost, ids, routing and storage URLs are never part of it, whatever
the link says, and a number is shared only when it is an international number
(a SIP address is routing). A link must show the recording or the transcript.
The recording streams through the API from the public copy (`REC-001`), one byte
range per request, so its storage URL never reaches the viewer and a revoke
stops the audio as well: a stream still open re-checks the link every minute
and ends once it no longer grants the recording. Only a finished transcript is
shown.

The token is 32 random bytes, like a magic link (`SESS-001`): looked up by its
SHA-256 hash, and kept encrypted with the app key so the people who manage the
call can copy the link again. Every failure answers the same 404 — unknown,
revoked, expired, a call no longer in the workspace the link was made in, a
personal workspace whose owner is blocked (`WRK-007`) — like `SESS-002`. The
public routes are paced per client address. «Opened N times» counts one open
per viewer every ten minutes; «Report call» counts once per viewer a day and
emails the team once a day per link, best-effort. Counting once needs Redis:
without it an open or a report is refused (and can be retried), never counted
twice, and a count that failed to save hands its claim back.

A transcript line is the agent's or the contact's by how it was recorded: a
voice provider's transcript by its side; a live stream by its track, where
`inbound` is what the call's own leg hears from its party (the agent's browser
on an outbound call, the caller on an inbound one); a diarized recording by who
spoke first (whoever picked up an outbound call, whoever answered an inbound
one).

The page is never indexed, sends no referrer, and loads no third-party
analytics or error reporting; the service worker never caches its requests, and
a server error on it reaches Sentry with the route template, not the token: its
URL is the credential.

- **Source of truth:** `CallShareService`, `buildSharedCallView`
  (`packages/services/src/services/call-share/`), `CallShareLinkRepository`,
  migration `20261209120000_call_share_links`, `CallShareController` /
  `SharedCallController`, frontend `features/call-share`
- **Related:** `CALL-016`, `SESS-001`, `SESS-002`, `REC-001`, `WRK-007`,
  `AUTH-002`
- **Risk if violated:** a call's audio, transcript or a person's number reaches
  someone its sharer did not choose, or keeps reaching them after a revoke.

---

## Numbers & caller ID (`NUM`)

### NUM-001 — Purchased numbers and verified caller IDs share one table

`NumberPurchased.kind` is `purchased` or `verified_caller_id`. Verification
fields are only meaningful for the latter.

### NUM-002 — A caller ID must be verified before it can be presented

`verified` / `verificationStatus` are set only by the provider verification flow.
Re-verifying an already-verified number is refused.

### NUM-003 — Number use is restricted by surface and by member

`allowedOutboundSources` limits which surfaces may present a number
(`web`, `chrome_extension`, `mobile`, `sip_device`); `allowedOutboundUserIds`
optionally limits which members may. An empty list means no restriction.

### NUM-004 — Inbound routing is exclusive

A number has one destination at a time. `inboundMode = desk_phone_only` is the
pre-routing form of it: the number does not ring in any Ringee app, while
staying usable as an outbound caller ID. An explicit `InboundRoute` supersedes
it and is equally exclusive (`NUM-009`).

### NUM-005 — Campaign caller ID resolves in a fixed order

Campaign's assigned number → campaign's verified caller ID → any active purchased
number of the organization.

- **Source of truth:** `DialerOrchestrationService.resolveCallerIdNumber`

### NUM-006 — Caller-ID rotation respects daily caps and number health

Rotation is a per-workspace toggle. A number can be `active`, `cooling` (low
health, re-enters after `coolingUntil`), `flagged` (carrier spam mark — never
auto-cleared) or `disabled`. Every campaign dial flows through the selector, so
caps hold campaign-wide.

Selection applies the canonical outbound number allow-list (`NUM-003`), then
the campaign subset, country and daily cap. Local presence prefers the same
NANP area code, rotating local matches by health then least-recent use. With
no eligible local match (including calling plans without a supported area-code
model), it selects uniformly at random from the eligible campaign pool. State
is not a fallback restriction. The balanced strategy keeps health/LRU ranking.
An unparseable calling plan is refused instead of bypassing the pool with a
fixed number. An empty campaign subset retains its existing meaning: use the
workspace pool. Countries sharing a
calling code remain distinct (US, Canada, Dominican Republic, Puerto Rico,
etc.); non-geographic destinations use their calling plan. An empty eligible
pool is a refusal: no dial surface may replace it with a fixed caller ID or
reuse an excluded, cooling, flagged or disabled number. Fixed selections when
rotation is off still require workspace, member and surface authorization.

The web manual dialer (`POST /caller-id-rotation/resolve`, `publicLine`) is
the one exception, since 2026-11-26: when the person has no number of the
workspace for the destination — none chosen or authorized with rotation off;
no pool, none eligible or none for the country with it on — the call goes out
from the shared public line (`RINGEE_PUBLIC_CALLER_ID`, reason `public_line`)
instead of being refused, and the dialer says so. Never another workspace
number. A cap (`all_over_cap`), an unparseable destination or an unconfigured
public line still refuse. Campaigns, call sessions, voicemail drops, the
extension and the SDK do not take it.

Usage and reputation are derived from persisted outbound `Call` rows in the
number's workspace, dated by call start in UTC. Webhook deliveries are not
usage events. `CallerIdDailyUsage` is legacy data; incrementing it on repeated
answers/hangups inflated caps and split calls across midnight. Short calls
measure time from answer to end, excluding ringing. Expired cooling permits
fresh observations; retain `coolingUntil` as the new health sample's lower
bound so the old bad sample cannot immediately cool the number again.

- **Source of truth:** `packages/services/src/services/caller-id-rotation/`

### NUM-007 — Carrier identification precedes destination routing

An external carrier call is identified by the signed route key and the active
number on that SIP endpoint. An ambiguous called number is refused, never
guessed. The original caller remains `Call.fromNumber`, the called DID remains
`Call.toNumber`, and the carrier/endpoint remain on that same row through an AI
conversation and human transfer.

The Call Control transport supports User, Ring Group, internal user Extension,
Desk Phone and an existing AI Voice Agent acting as receptionist. Browser legs
use server-issued per-user credentials; handsets use validated workspace-owned
SIP devices. A carrier's SIP extension is not a Ringee internal user extension.

- **Source of truth:** `ExternalCarrierService.identifyInbound`,
  `InboundCallRouterService.routeInboundCall`, `InboundRingService`

### NUM-009 — One inbound route per number, re-verified on every call

A number has at most one `InboundRoute` (both number columns are unique). The
workspace a call belongs to is read off the **number row** — never from a
carrier header, a client body or the route's own columns — and the destination
is then checked against that workspace before anything rings: it must exist, be
usable, and belong to the same workspace. `destinationId` is polymorphic, so no
foreign key can hold it; this re-verification is what does. A route that fails
it is refused and logged, never approximated by ringing somebody else.

A route belongs to the workspace that owns its number. Moving a number to
another workspace drops its route with the rest of its workspace links. A
route the number still carries from a workspace that no longer owns it — moves
made before that left one behind — is dropped when the new workspace saves or
resets the number's route: that workspace cannot see it, yet the resolver
follows it and the upsert used to land on it, so the save never showed up.
Route writes and the move hold the same per-number lock and re-check the
number's workspace under it, so neither acts for a workspace the number has
just left. A DID an AI route held on the Call Control application goes back to
its own connection after the move, as when any route leaves the AI.

A number with no route keeps its previous behavior exactly: a desk-phone-pinned
number rings that phone, any other Ringee DID rings its owner, and a carrier DID
with no pin is not routed inbound. That fallback lives alone in
`legacyInboundDestination` so it can be deleted in one piece once every number
carries an explicit route.

`IVR` remains unavailable. `AI_RECEPTIONIST` references an active
`AiVoiceAgent` of type `receptionist` (AGENT-016); there is no separate
receptionist model. An agent can receive
several Ringee and BYOC numbers. Only that route holds a Ringee DID on the Call
Control application; changing or resetting it returns the DID to its own
connection. A receptionist activates without an outbound caller ID because it
never places calls. Removing or disabling an assigned agent is
refused until its numbers are reassigned. Receptionist tools only accept logical
destinations returned by that call's live directory search and revalidate their
workspace and current membership before transferring.

- **Source of truth:** `InboundRouteResolverService.resolve`,
  `legacy-inbound-fallback.ts`, `InboundRouteService.saveForNumber`,
  `NumberPurchasedRepository.transferWorkspace`

### NUM-010 — A ring group is one call with one winner

Ringing a group rings every available member at once, as legs of the **one**
`Call` row the caller already has: one history entry and the original recording.
Controlled endpoint costs are settled with a separate idempotency key per attempt,
without creating another Call. The answer is elected by a single conditional
update (`claimInboundAnswer` for legacy delivery, `claimInboundEndpoint` for
controlled media legs), so two members answering in the
same instant cannot both win; the loser is told the call was taken and every
other leg is ended immediately. `Call.answeredByUserId` records who took it.
Only a member the call was actually offered to may claim it.

A group with no member online fails explicitly rather than ringing nobody.

An organization inbound call belongs to the member who takes it — directly,
through a ring group, or handed over by an AI receptionist: once it is answered,
`Call.userId` becomes `answeredByUserId`, so it is in that member's history,
dashboard and CRM activity and its events name them. A route that names one
person (a user, an extension, a desk phone's owner) attributes the call to them
from the moment it rings, so a missed call is in their history too; a ring
group or a receptionist call stays with the number's owner until somebody takes
it. Only an answered call moves: until then a redelivered `call.initiated`
compares the row with its route. A personal call never moves — its only member
already owns it.

- **Source of truth:** `InboundRingService` (`assignToAnswerer`),
  `RingGroupDestinationHandler`, `InboundRouteResolverService.resolve`,
  `CallRepository.assignInboundToAnswerer`

### NUM-008 — Only Ringee's authorization sends a call through a customer's PBX

Outbound, the browser never addresses a carrier. Its leg goes to Ringee's Call
Control application with the signed call key of its own pre-dial and must carry
that pre-dial's signed token, within two minutes, or it is hung up. The server
alone sends the call on to the carrier — once per pre-dial, to that pre-dial's
number on its own connection's stored host, read from Ringee's records. A leg
addressed straight to a carrier host is hung up. Inbound, a call is a carrier
call only when its address carries the signed route key of the endpoint it came
through. The carrier connection accepts SIP URI calls from this account's
connections only (`internal`), and a carrier leg never carries Ringee identity
headers: the PBX presents its own caller ID.

- **Changed 2026-09-23:** the browser used to dial the carrier host itself.
  Telnyx routes such a WebRTC leg to the PSTN instead of the connection, so the
  carrier leg is now placed by the server (`TELEPHONY.md`, "Outbound").
- **Campaigns:** a campaign naming an external number dials through the same
  pre-dial, prepared by the dialer orchestrator; the attempt it serves is
  stored on the call by the server, never read from the browser's leg.
- **Source of truth:** `CallService.prepareExternalOutbound`,
  `CallService.adoptExternalOutbound`, `CallService.bridgeExternalOutbound`,
  `carrier-route-key.ts`

### NUM-011 — The backoffice inventory is Ringee's record of a number, nothing more

Super admins add numbers to Ringee from the backoffice (`/backoffice/numbers`)
and assign them to a user or an organization. Adding one writes Ringee's own row
only: nothing is ordered, moved or configured at the carrier, so a number added
there works only if it already works on the carrier account. Numbers are read in
international format; a country is never guessed for a national number. A
retired number (its subscription ended) keeps its row for call history, and
adding it again revives that row instead of creating a second one, dropping what
its last workspace left behind, its inbound route included. A verified caller ID
is the customer's own number: it is never added, assigned or unassigned there.

Assigning and unassigning move the number between workspaces. Both hold the
number's inbound-route lock (`NUM-009`) and detach the workspace it leaves: desk
phones, campaigns and rotation, its members' `UserNumber` rows, regulatory
submissions and its route. Two admins assigning one number at once cannot both
win. An assigned number becomes its holder's primary when they have none.

- **Source of truth:** `BackofficeService.registerNumbers`,
  `BackofficeRepository.adminRegister`, `adminAssign`, `adminUnassign`
- **Risk if violated:** a retired number assigned from the backoffice stayed
  soft-deleted and never showed up for its new owner (until 2026-10); an
  unassigned number kept presenting in its old workspace's campaigns while its
  route still named the old workspace's people

---

## Campaigns & outbound (`CMP`)

### CMP-001 — Campaigns require an organization

`ensureOrganization(ctx)` throws `ForbiddenException` for a freelancer on every
campaign operation.

### CMP-002 — Campaign access is org match plus membership for non-admins

`campaign.organizationId !== ctx.organizationId` → 403. Non-admins additionally
need a `CampaignMember` row.

Campaign analytics enforce workspace ownership and current organization/campaign
membership in `OutboundAnalyticsService`, even without an adapter.
`CampaignService.addLeadsManually`, `CampaignService.deleteLead` and
`CampaignConfigService.transitionStatus` check current administrator authority
inside their owning services. Adapter guards remain in place. CRM sync
and inbound `contact.upserted` use the existing workspace-checked
`addContactToCampaign` system path; they do not borrow a user's admin authority.

### CMP-003 — A lead is claimed by exactly one agent

`SELECT FOR UPDATE SKIP LOCKED` in `CampaignLeadRepository.lockNextLead`.

- **Risk if violated:** two agents dial the same prospect

### CMP-004 — Dialing is blocked outside the calling window

`ComplianceService.isWithinCallingWindow` checks `timezone`, `workStartMin`,
`workEndMin` and `workDays` (defaults 08:00–21:00, all days,
`America/New_York`). Outside the window the tick returns without dialing.

`respectLeadTimezone` is optional and defaults to `false`, preserving that
campaign-wide check. When enabled, the same hours and weekdays are evaluated
in each destination phone's estimated IANA time zone; the campaign's zone is
not a second hours restriction. An unresolved/ambiguous/non-geographic number
is deferred, never guessed into a country-wide zone. The lead stays queued,
with no attempt or credit consumption. Cached estimates are keyed by the
destination and dataset version; eligibility is computed per campaign and
rechecked before dispatch in both progressive and preview modes. Existing
retry/callback `nextCallAt`, DNC and follow-up exclusions still apply.

- **Implementation/operations:** [campaign local time zones](CAMPAIGN_LOCAL_TIMEZONES.md)

- **Why:** telemarketing hour compliance
- **Risk if violated:** regulatory exposure

### CMP-005 — DNC is scoped, and the lists are never merged

A freelancer consults only their personal list; an org member only the org list.

- **Source of truth:** `ComplianceService.isOnDNC` / `DNCOwnerScope`

### CMP-006 — A lead is retried at most `maxAttempts` times

Default 3, enforced inside `lockNextLead`. Exhausted leads move to `exhausted`.

### CMP-007 — Progressive mode refuses to assign a lead to a busy agent

A cheap pre-check runs before any lock or attempt row is created, so an agent on
a call does not burn attempts. The lease-acquiring check still happens at dial,
together with the rest of the dial gates (enablement, credit, caller ID) — and in
progressive mode all of them run **before** the `CallAttempt` exists, so a
refused dial leaves no attempt behind.

- **Why:** burning attempts while an agent talks poisons campaign analytics

### CMP-008 — Campaigns get no exemption from call guarantees

Campaign dials pass the same credit, concurrency, caller-ID and DNC gates as
manual calls.

### CMP-009 — Lead and agent states are closed sets

`CampaignLeadStatus`: `pending`, `queued`, `locked`, `dialing`, `in_call`,
`wrap_up`, `dispositioned`, `scheduled`, `completed`, `exhausted`, `dnc`.
`AgentSessionStatus`: `ready`, `reserved`, `dialing`, `in_call`, `wrap_up`,
`paused`, `offline`.

Campaign status is the exception: a **`String` column**, not a Prisma enum, so
the database cannot reject an invalid value. `CampaignStatus`,
`VALID_CAMPAIGN_STATUSES`, the `isCampaignStatus` guard and the DTO validator are
the enforcement, and `CampaignRepository.updateStatus` is typed to the union.
Promoting the column to an enum is blocked on `DEBT-002`.

### CMP-010 — The dialer poll loop runs only in the API process

`DialerOrchestrationService.startPolling()` is called from
`AppModule.onApplicationBootstrap` because lead assignment is pushed over
SSE. `SSEBridgeService` relays events over Redis between API instances. The
worker imports the same module and must **not** poll.

- **Risk if violated:** agents stuck on "Waiting for lead"

### CMP-011 — Where a session goes after a lead is decided inside the disposition request

`POST /dialer/dispose` carries `closeSession`, and
`CallAttemptService.submitDisposition` either returns the agent to `ready` or
ends the session — in the same request that wrote the disposition.

- **Source of truth:** `packages/services/src/services/outbound/call-attempt.service.ts`
- **Why:** the poll loop runs every 500ms (`CMP-010`), so a browser that
  dispositioned and _then_ asked to end the session would already have been
  handed the next lead and dialed it
- **Do not** re-implement "stop after this lead" as a client-side end-session
  call, a pause, or a flag the poller reads later — all three race the tick.
- The resulting `session.state` is emitted by the service the moment the session
  moves, before anything else is awaited. Emitted later (it used to come from the
  controller, after the request finished) it could reach the browser behind the
  next lead's `lead.assigned` and wipe that lead off the screen mid-dial.

### CMP-012 — An agent is dialed for exactly one lead at a time

The poll never runs two ticks at once in a process, and every writer claims an
agent with a compare-and-set (`AgentSessionService.claimForLead`: `ready →
reserved`). The move to `dialing` is compare-and-set on the same lead, and only
it emits `call.initiate`. A tick that loses the claim hands its lead straight
back.

- **Source of truth:** `DialerOrchestrationService.runTick` / `assignLeadToAgent` / `startDial`
- **Why:** a tick outlasts the 500ms interval routinely (a provider liveness
  check alone can), and two ticks that both read one agent as `ready` each
  locked a lead and told the browser to dial it. The one-call-at-a-time backstop
  then hung up one leg as it rang — seen by agents and prospects as the dialer
  "dialing and hanging up over and over".
- **Risk if violated:** double dials, prospects rung and dropped, attempts burned

### CMP-013 — A dial that never becomes a call leaves nothing behind, and does not repeat itself

Every path that undoes an assignment goes through
`CallAttemptService.releaseUndialed`: compare-and-set on the session holding the
lead, then — only for the writer that won — discard the attempt that never had a
leg, release the lead (only while this session still holds it) and, when the
dial had been approved, the one-call-at-a-time lease. Where the agent goes
depends on why:

| Why the dial did not happen                                                                              | Agent goes to                     | Lead                      |
| -------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------- |
| Already on a call (lease refused), caller-ID selector error                                              | `ready`, poller skips them for 5s | back as it was            |
| The lead's own number: no country code, no caller ID for its country, refused by the carrier (`CMP-018`) | `ready`, 1s, told it was skipped  | deferred 15 min           |
| Its dialed form is on the Do Not Call list (`CMP-018`)                                                   | `ready`, 1s, told it was skipped  | deferred 24 h             |
| Every caller ID for the destination is over its daily cap                                                | `ready`, 5s cooldown              | deferred 15 min           |
| Rotation off and the agent may not present the campaign number                                           | `paused`                          | back as it was            |
| No configured rotation numbers, or none eligible for the agent                                           | `paused`, actionable error        | back as it was            |
| No credit                                                                                                | `paused`                          | back as it was            |
| Calling disabled for the user                                                                            | `offline`                         | back as it was            |
| The `call.initiated` backstop hung the leg up                                                            | `paused`                          | back, attempt not counted |
| The browser could not place it (`POST /dialer/abandon`)                                                  | `paused`                          | back as it was            |
| No provider leg 90s after `call.initiate` (stalled-dial sweep)                                           | `paused`                          | back as it was            |

A preview Skip sends the lead behind the untried ones (`nextCallAt = now`), and a
preview Dial is refused when the lead is no longer locked to the session.

- **Source of truth:** `packages/services/src/services/outbound/dialer-orchestration.service.ts`
- **Why:** every refusal used to put the agent back to `ready` with the same lead
  at the head of the queue, so the next tick — 500ms later — refused again:
  an attempt row and an alert every half second. A leg killed by the backstop,
  or a dial the browser silently failed, left the agent `dialing` until they
  recorded an outcome for a call that never happened.
- **Do not** return the agent to `ready` after a leg was actually placed and
  torn down: the next tick would repeat exactly that.

### CMP-014 — Attempt, lead and session lifecycle writes are compare-and-set

The hangup webhook and the agent's disposition both end attempts and routinely
arrive together; Telnyx also redelivers and reorders. `markEndedIf` lets exactly
one of them end the attempt, and only that writer counts it against the lead
(`attempts`) and the session (`callsAttempted`). Lead moves are guarded on the
lead's current status and `lockedBy`, session moves on the session still holding
that lead. A disposition for an attempt whose lead has been dialed again since is
refused.

- **Source of truth:** `CallAttemptService.handleWebhookEvent` / `submitDisposition`
- **Risk if violated:** a lead counted twice and exhausted early, a lead dragged
  back to `wrap_up` after it was completed (the campaign never auto-completes),
  an agent parked in `wrap_up` with nothing left to disposition

### CMP-015 — A campaign leg belongs to the agent it was assigned to, in the campaign's organization

The `callAttemptId` in a leg's `client_state` is written by the browser, so it is
a claim: webhook events drive an attempt only when the leg's user is the
attempt's `agentUserId`. When it is, `call.initiated` attributes the call — its
credit gate and its bill — to the campaign's organization rather than to the
organization the browser has active.

- **Source of truth:** `CallService.handleTelephonyEvent` (`call.initiated`), `CallAttemptService.resolveCampaignLeg`
- **Risk if violated:** one member's leg ending another member's attempt; a
  campaign billed to the wrong workspace, and every leg hung up by the credit
  backstop after a switch of organization in another tab

### CMP-016 — Starting a campaign session again takes over the previous one

An agent has one `AgentSession` row per campaign, so a second tab, another
computer or a reload lands on the same id — and every tab attached to it would
receive, and dial, the same `call.initiate`. `startSession` releases the previous
incarnation's lead and tells its tabs `session.state offline` (`taken_over`); the
browser also compares `startedAt` on each heartbeat. It is refused while that
session is `dialing` or `in_call` with a live heartbeat, while a provider call is
still live even without a heartbeat, or while an emitted dial is still awaiting
provider confirmation within the dispatch timeout.

Replacement and stop atomically release abandoned assignments with the state
change. Lifecycle requests, agent claims, late events and disposition transitions
are fenced by `startedAt`; stale cleanup also compares `lastHeartbeat`. The
same session id alone never proves a request still owns its incarnation.

- **Source of truth:** `AgentSessionService.startSession`

### CMP-017 — A new workspace session receives leads only after its event stream is attached

The workspace opts into `waitForEvents`. `offline` with `endedAt: null` is its
pending stream state. The SSE controller subscribes and confirms the Redis relay
before activating that incarnation; a tick during HTTP start or ticket issuance
must not reserve a lead. A reconnect never replays a dial instruction. Previously
released clients that omit the flag retain their existing start behavior.

A progressive reservation interrupted before an attempt exists is recovered by
the existing stalled-dispatch sweep. Preview reservations and live calls are not
orphaned work. Only active campaigns may start or resume a calling session; a
paused wrap-up returns to wrap-up until its lead is dispositioned.

- **Source of truth:** `DialerController.sessionEvents`,
  `AgentSessionService.activateAfterEvents`, `DialerOrchestrationService.sweepStalledDials`
- **Risk if violated:** `lead.assigned` and `call.initiate` disappear before the
  browser subscribes, leaving an agent waiting while its lead is already reserved

### CMP-018 — A lead is dialed on its E.164 form; a national number is never given a country

Imports keep a lead's number as written. The dialer reads it with
`dialableE164` before anything else: `+` and the number (formatting dropped),
an international access prefix (`00`, `011`), or eleven digits starting with
`1` — a North American number written with its country code but without the
`+` (`14155552671`, `1-415-555-2671`) — become E.164. Caller-ID selection, an
external carrier's pre-dial, the dial authorization and the browser's
`call.initiate` all use that form. A number without its country code
(`5512345678` is Mexico City from Mexico and New Jersey from the US) is left
as stored and judged as before (rotation refuses it as unparseable); the dialer
never picks a country for it.

The queue excludes Do Not Call leads by the stored string, so when the dialed
form differs the gates also look the complete number up in the list in any
spelling (with or without its `+`, formatted, and for NANP its ten-digit
national form), before any lease. A
contact lookup by an E.164 `+1` number also finds the contact stored without
its `+`, so the call is linked to the lead's contact instead of a new one.

A lead refused for its own number (no country code, no caller ID for its
country, refused by the carrier, or on the DNC list in its dialed form) only
skips that lead: `call.blocked` carries `leadSkipped`, the agent sees a warning
rather than a failed dial, and the next lead goes out after 1 second (`CMP-013`).

- **Source of truth:** `dialableE164` (`packages/platform/src/crm/phone.ts`),
  `DialerOrchestrationService.checkDialGates`,
  `DNCEntryRepository.isListedInAnySpelling`, `ContactRepository.findByPhone`
- **Why:** on 2026-12-08 a US customer's list mixed `+1…` and `1…` numbers. Every
  `1…` lead was refused as "no recognized international calling plan" (463
  refusals against 22 dials in one hour), each one an error on the agent's
  screen and a 5-second wait, so agents sat minutes between calls.
- **Risk if violated:** a national number dialed in the wrong country; a DNC
  number reached through its other spelling; duplicate contacts for one lead

---

## Dispositions (`DISP`)

A disposition is what a person picks after a call. Ringee keeps two things apart:
the **disposition** — the workspace's own label — and the **canonical outcome** it
maps to, which is what everything else reads.

### DISP-001 — The disposition is the label; the canonical outcome is the meaning

Every disposition carries a `CallOutcome` (`Disposition.canonicalOutcome`).
Recording one writes that outcome to `Call.outcome`, and the disposition beside
it (`Call.dispositionId`, `Call.dispositionName`). `outcome` keeps its meaning
everywhere — analytics, CRM fields, `call.outcome.updated`, the AI pipeline, the
MCP; the disposition only ever adds a field next to it.

Workspace dispositions (`campaignId` null) are tenant rows scoped by `WRK-001`.
The rows every campaign was seeded with before them keep their `campaignId` and
belong to that campaign; their canonical outcome is their code when the code is
a `CallOutcome` (`canonicalOutcomeOf`), and none for a custom code.

- **Source of truth:** `DispositionService` (`services/outbound/disposition.service.ts`),
  `DispositionRepository`
- **Risk if violated:** "Demo booked" and "Closed won" counted as different
  things by analytics and integrations, or another workspace's labels on a call

### DISP-002 — Behaviour follows the canonical outcome, never the label

What a workspace disposition does to a campaign lead — complete it, retry it,
add the number to DNC, schedule a callback — and its category are derived from
its canonical outcome (`OUTCOME_BEHAVIOUR`), exactly as the seeded campaign
dispositions behaved for the same outcome. Campaign conversions are counted on
the attempt's canonical outcome (`CallAttempt.dispositionOutcome`, else the code
of an attempt recorded before it existed), and CRM native fields (HubSpot's call
disposition) map from `outcome`. No rule matches on a disposition's name or code.

- **Source of truth:** `OUTCOME_BEHAVIOUR`; `isConversionSql` /
  `CONVERSION_OUTCOMES` (`database/repositories/campaign-conversion.sql.ts`),
  the one conversion rule both the campaign dashboard and the backoffice count with
- **Risk if violated:** renaming a disposition changes what happens to leads, or
  a "Demo booked" never counts as a conversion

### DISP-003 — A workspace gets its defaults on first use, once, and always keeps one active

Nothing is seeded by migration. The first read of a workspace's dispositions
creates the outcomes the manual post-call view always offered, under the
workspace row lock (`lockWorkspace`), and never again once the workspace has any
row — deleted or deactivated defaults do not come back. Names are unique per
workspace, ignoring case and spacing, checked under the same lock. The last
active disposition can be neither deactivated nor deleted. The default set (what
the manual dialer offers, and what a campaign without a pick uses) is the active
dispositions marked `isDefault`, or every active one when none is.

- **Source of truth:** `DispositionService.ensureDefaults` / `listDefaults`,
  `DispositionRepository.seedWorkspaceIfEmpty` / `createForWorkspace`
- **Risk if violated:** duplicate defaults from two first reads, a dialer with no
  button to record a call

### DISP-004 — A campaign's dispositions resolve in a fixed order

1. the workspace dispositions picked for it (`CampaignDisposition`), active, in
   the campaign's order;
2. else the dispositions it was seeded with before workspace dispositions, active;
3. else the workspace's default set.

Saving a pick — an empty one included, which means "the workspace defaults" —
deactivates the campaign's own seeded rows, so a campaign moves to workspace
dispositions once and does not fall back to them. A new campaign gets no rows of
its own. When the agent saves an outcome, the disposition is resolved within
that set, or — when an admin changed the set during the call — as any active
disposition of the campaign or its workspace; never another workspace's.

- **Source of truth:** `DispositionService.listByCampaign` / `setCampaignSet` /
  `resolveForCampaign`; `POST /dialer/dispose`
- **Risk if violated:** an agent stuck in wrap-up with a button the server
  refuses, or a campaign recording another workspace's disposition

### DISP-005 — A call's disposition always names the outcome it was recorded with

With a `dispositionId`, the server derives the outcome from the disposition and
ignores any outcome the client also sent. An outcome written without one —
a legacy client, a meeting booked, an AI analysis — keeps the call's disposition
only when the outcome does not change; a different outcome clears it. The name is
snapshotted on the call, so history shows what was picked after a rename or a
deletion. Every write is conditional on a change, so a retried save publishes no
new event (`call.outcome.updated` is keyed on the write's revision).
Human follow-up uses the separate semantic `Call.outcomeRevision`: changes to
outcome, note or commitment advance it; unrelated call metadata and disposition
label edits do not. Acceptance and that revision commit atomically.

- **Source of truth:** `CallRepository.recordOutcome` /
  `updateOutcomeUnlessTakenOver`, `MeetingService.updateCallOutcome`,
  `CallAttemptService.submitDisposition`
- **Risk if violated:** history showing "Demo booked" on a call whose outcome is
  `not_interested`; duplicate outcome webhooks on retries

### DISP-006 — A recorded disposition is history

Once a call or an attempt names a disposition, what it maps to can no longer
change (analytics already counted those calls under it) and it cannot be
deleted — only deactivated, which takes it off every dialer and campaign while
history keeps it. An unused one is deleted for real, and leaves every campaign
that picked it.

- **Source of truth:** `DispositionService.update` / `remove`,
  `DispositionRepository.isInUse`
- **Risk if violated:** past conversions silently reclassified, calls whose
  disposition disappears

---

## Contact lists (`LIST`)

A list is a named set of workspace contacts that one person works through.
`ContactList.userId` is who created it, `assignedToId` who works it.

### LIST-001 — A member sees only the lists assigned to them

Whoever runs the workspace — a freelancer, an org admin — sees every list in
it. An `org:member` sees, searches and opens only the lists assigned to them; a
teammate's list answers 404, exactly like one that does not exist, and the
index ignores any `assignedToId` a member asks for.

- **Source of truth:** `ContactListService.list` / `loadVisible`
- **Risk if violated:** a member reads the prospect list a teammate works

### LIST-002 — Only an admin hands a list to somebody else

A list is assigned when it is created: to its creator, unless an org admin
names another member, whose membership in the organization the server checks.
A member's own lists are always assigned to them, and only an admin reassigns.
On a list an admin assigned them, a member works it — calls it, adds contacts
by CSV or by hand — while renaming, removing contacts and deleting stay with
admins. On a list they created for themselves, a member has full control.

- **Source of truth:** `ContactListService.resolveAssignee` / `permissionsFor`
  (the `permissions` it returns only drive the UI)
- **Risk if violated:** work assigned outside the organization; a member
  deleting the list an admin built for them

### LIST-003 — A list holds workspace contacts, never copies of them

A CSV uploaded to a list goes through the Contacts import
(`ContactService.parseContactsCsv` → `importParsedContacts`): same columns,
same validation, and a number the workspace already has reuses that contact.
Every valid row's contact then enters the list once, in the file's order
(`ContactListEntry.sequence`, the order the list is worked in). A number typed
by hand is matched the same way, and contacts added by id must belong to the
workspace. A file that cannot be imported at all is refused before a new list
is created, and a new list whose file fails while it is being filed is removed
again; the contacts it already wrote stay.

The shared CSV reader retains nonempty additional columns, with their source
labels, in the contact's `customFields`. It also retains source identity and
city cells that a reimport does not overwrite on an existing contact. Reimports
merge these fields without deleting context absent from the new file. The
active-call contact panel reads this context from the contact itself.

- **Source of truth:** `ContactListService.importCsv` / `addNewContact` /
  `addContacts`
- **Risk if violated:** two contacts for one number; a list pointing into
  another workspace

### LIST-004 — Removing a list or an entry never removes a contact

Deleting a list deletes its entries and taking a contact out deletes one; the
contacts stay in Contacts. A soft-deleted contact drops out of every list's
count and pages. Deleting the organization deletes its lists instead of handing
them to their creators, whose personal workspaces would not hold the contacts.

- **Source of truth:** `ContactListRepository.delete` / `removeEntry`,
  `ContactList.organization` (`onDelete: Cascade`)
- **Risk if violated:** contacts lost while tidying lists; a personal list
  showing another workspace's contacts

### LIST-005 — The Call page works a list for the person it is assigned to

On the Call page a person picks only among the lists assigned to them in the
workspace they are in — an admin too, who sees every list on the Lists page
but calls only their own (`CALL-014`). Once nothing in today's queue can be
called now, "Call next" offers the list's next contact: the first entry, in
`sequence` order, whose contact nobody in the workspace has called since it
joined the list — from any surface, a campaign or a voice agent included —
whose number is not on the Do Not Call list (the flag or the workspace list)
and who has no callback open, anyone's, since the next call to them is already
agreed. Skipping sends a contact to the back of the list: the skipped come
back, longest skipped first, once nobody else is left.

The list learns of calls from the workspace's own `Call` rows and records them
on the entry (`calledAt`) as it reads, so no dial surface writes to it, and a
dial that never reached the carrier does not move it on. Today's queue names,
on each person, the caller's own lists that hold them — never a teammate's.

- **Source of truth:** `MyDayService.getLists` / `getListNext` /
  `skipListEntry`, `pickListNext` (`services/my-day/my-day-list.ts`),
  `ContactListRepository.listToCall` / `listsHolding`
- **Not covered:** a contact still waiting in an active campaign is not set
  aside; once the campaign calls them, the list counts the call.
- **Risk if violated:** an agent works a teammate's list; one person reached
  twice by two surfaces; a Do Not Call number offered as the next call.

### LIST-006 — A list counts its contacts by the last call to each

The list page shows how many of a list's contacts stand at each disposition,
and filters its contacts by them. A contact stands where the latest call to
their number since they joined the list left them — the calls `LIST-005`
counts: outbound, in the workspace, from any surface, with a carrier leg:

- the disposition the call recorded;
- with only an outcome (an unanswered call, a voice agent's, a bare outcome
  logged through the API), the workspace's first disposition for that
  outcome — active before inactive, default set first, then its order — so an
  unanswered call and a "No answer" picked by hand count together; an outcome
  no disposition names stands on its own;
- "No disposition" when the call recorded neither, or when `LIST-005` recorded
  the contact as called but the call is not found by its number;
- "Not called" when nobody has called them since they joined.

Inside an organization a member reads only their own calls
(`resolveMemberFilter`): a contact called only by teammates counts as "Teammate
called", never under the teammate's disposition. Whoever runs the
workspace reads the team's calls. The counts cover the whole list, whatever
the page shows, and only buckets that hold somebody are listed.

- **Source of truth:** `ContactListService.listContacts` /
  `dispositionBreakdown`, `ContactListRepository.countByDisposition` /
  `listEntriesByDisposition` / `findEntryDispositions`
- **Risk if violated:** a member reads the outcome of a teammate's call; the
  same result counted twice under two names; a list's counts disagreeing with
  who "Call next" still offers.

---

## Call sessions / magic links (`SESS`)

### SESS-001 — Only the hash of a magic-link token is stored

32 random bytes, returned once, persisted as SHA-256. The token carries no
session data.

- **Source of truth:** `packages/services/src/services/call-session/call-session-access-token.service.ts`

### SESS-002 — Every token failure looks the same

Not found, expired, revoked and deleted all raise the same
`UnauthorizedException`, deliberately, so the failure mode does not leak.

### SESS-003 — Revoking is immediate and preserves history

A revoked session stops resolving at once; its rows remain.

### SESS-004 — A session's contact queue may only be replaced before the first call

`updateSession` refuses a `contacts` replacement unless the session is still
`draft` or `ready` **and** `callsCompleted === 0`.

- **Source of truth:** `CallSessionService.updateSession`

### SESS-005 — Session status transitions and lifetime are bounded

Callers may only move a session between `draft`, `ready`, `paused` and `active`;
`completed`, `expired` and `revoked` are reached by the system, not by request.
`expiresInMinutes` must be between 1 minute and 30 days.

---

## Webhooks & integrations (`HOOK`)

### HOOK-001 — Inbound webhooks fail closed on signature

Telnyx: Ed25519 over `<timestamp>|<rawBody>` with a tolerance window
(`TELNYX_WEBHOOK_TOLERANCE_SECONDS`, default 300s); a missing `TELNYX_PUBLIC_KEY`
rejects everything. Stripe: `validateWebhook` over `req.rawBody`. Clerk: raw body
registered in `main.ts`. Custom Integrations: HMAC over `<timestamp>.<body>`,
compared with `timingSafeEqual`.

- **Risk if violated:** forged calls, forged payments, forged tenant data

### HOOK-002 — Signature verification uses the raw body

Re-serializing the parsed body changes the bytes and breaks verification.

### HOOK-003 — Outbound events are signed and delivered through an outbox

`Ringee-Signature: t=<unixSec>,v1=<hex>` over `<timestamp>.<body>`, drained by a
Temporal schedule every 5s in batches of 100. Every event shares the envelope
`{ event, eventId, occurredAt, data }`, plus `workspaceId` and `integrationId`
outbound.

Bulk DNC adds emit `dnc.created` for every newly inserted number, using the same
producer as a single add. Rows skipped by the unique workspace/phone indexes
produce no new event, including concurrent or repeated bulk requests.

- **Source of truth:** `packages/platform/src/custom-integrations/`

### HOOK-004 — Integration API keys are stored hashed

`cik_live_<64 hex>`; only a `cik_live_<8 hex>` prefix is displayed. Lookup and
comparison are constant-time. Signing secrets are stored encrypted at rest.

### HOOK-005 — Publishable keys are signed, non-secret, and revoked by rotation

`pk_live_<payload>.<hmac>` is designed to sit in browser code. It is bound to the
integration's current `apiKeyPrefix`, so rotating the secret key revokes every
publishable key issued before it. Security comes from the signature plus
server-side origin, OTP and membership checks — never from the key being hidden.

### HOOK-006 — The public API is paced per integration

`/api/v1/contacts` and `/api/v1/calls` run `CustomIntegrationApiKeyGuard`, then
`PublicApiRateLimitGuard`: 600 requests per minute per **authenticated
integration**, answered `429` with `Retry-After`. The bucket is the integration
the key resolved to — never an IP or a client value — so one noisy workflow
cannot starve another workspace. It is pacing, not authorization: a Redis outage
lets the request through, and a guard that runs without a resolved integration
fails closed (`401`). The AI voice agent routes are not paced at this layer.

- **Source of truth:** `apps/backend/src/api/guards/public-api-rate-limit.guard.ts`

### HOOK-007 — A public route never takes its workspace from the request

Identity comes from the key: `CustomIntegrationAuthService.resolveApiKey` returns
the owner and organization stored on the integration, and every public handler
passes that context to the owning service. A contact or call id from another
workspace is `404`, the same answer as an id that does not exist. Responses are
projections (`toPublicContact`, `toPublicCallSummary`, the agent shape): no
ownership columns, provider ids, cost or encrypted-archive URLs.

- **Risk if violated:** one customer's key reading another's contacts, calls or
  recordings

### HOOK-008 — A client's idempotency key replays the original call

`POST /api/v1/ai-voice-agents/:agentId/calls` accepts `Idempotency-Key`
(`VoiceAgentCallService.startCallForClient`). The key is namespaced by the
authenticated integration and hashed (`client:<integrationId>:<sha256>`) before
it is stored in `AiVoiceAgentCall.idempotencyKey`, a column Ringee's own durable
callers share (`meeting:…`, AGENT-019): clients can never collide with them or
with each other, and the stored value reveals nothing the client sent.

- The key is looked up **before** the calling gates, so a replay still answers
  after the balance dropped or the number joined the DNC list — it is the same
  call, not a new dial. The first request under a key runs every gate.
- A repeat answers `200` with `Idempotent-Replayed: true` and
  `idempotent_replayed: true`; a key reused for another agent or number is `422`.
- Two requests racing under one key are settled by the unique key: the loser
  answers with the winner's call.
- A first attempt that failed **before any call was placed** keeps its key, and a
  retry under it is refused with `409 { code: "idempotency_key_failed" }` — never
  answered `200` with a `failed` call, which a client that retries on error
  (n8n's Retry On Fail repeats the same key) would read as a successful start
  while nothing was ever dialed. Trying again means a new key. A call that WAS
  dialed and then ended badly (busy, no answer, voicemail, failed) still replays
  as `200`: it is the truth about that call.
- A start that crashed after the key was reserved but before the provider
  answered is left as `created`; its replay answers `200 created` and never
  dials, because the leg may already exist. That ambiguity cannot be removed
  without risking a second paid call, so it is reported, not retried.
- The key names the operation, not its payload: the same key with other
  `variables` replays the first call (another agent or number is `422`). Keys do
  not expire; a client that wants a second call to the same person sends a new key.
- Without the header nothing changes.
- MCP `start_ai_voice_agent_call` accepts the optional `idempotencyKey`, and the
  source CLI accepts `--idempotency-key` (next release). These starts use the
  same replay/race rules and the authenticated scope
  `personal:<userId>:<organizationId-or-personal>`, so they cannot collide with
  integration keys or another user/workspace. MCP/CLI keep the `agent_mcp`
  dispatch source; REST keeps `agent_api`. A keyed MCP response adds
  `idempotent_replayed`; an unkeyed response keeps its existing fields.
- **Source of truth:** `voice-agent-call.service.ts` (`startCallForClient`,
  `clientIdempotencyKey`) and its spec

### HOOK-009 — Contact upserts preserve omitted fields and deletion requires the stored phone

`PUT /api/v1/contacts`, MCP `upsert_contact` and CLI `contacts upsert` call
`ContactService.upsertContact`. The workspace's phone number is the key.
Updates write supplied, non-blank fields. The service saves an initial note
only when it creates the contact. `ContactRepository.createUnlessPhoneTaken`
serializes competing creates by workspace and number with an advisory
transaction lock. The nullable `deletedAt` in the unique constraint permits
multiple live rows in PostgreSQL, so the lock protects callers that go through
this repository method.

`ContactService.deleteConfirmed` authorizes the workspace and matches the
contact's stored phone number. The Public API receives it as
`confirm_phone_number`. MCP also requires `confirm: true` (MCP-002).
The repository soft-deletes only while the workspace, phone and live status
still match.

### HOOK-012 — A note belongs to its live workspace contact

`ContactService.addNoteForOwner` scopes the parent contact to the authenticated
workspace. The repository holds the parent in that scope through the insert.
The service enqueues the existing `note.created` event for the stored note ID
and attributes it to the authenticated writer. The outbox deduplicates by
subscriber, event type and that note ID. Every successful append creates a note.

### HOOK-011 — A client can ask what the public API guarantees

`GET /api/v1/capabilities` (same key guard and pacing as the other public routes)
answers `{ apiVersion, capabilities }`. `idempotentCalls: true` means Start Call
honors `Idempotency-Key` as HOOK-008 describes. A deployment older than this
change has no such route (`404`) and silently **ignores** the header, so a client
that retries must ask first and refuse to dial when the answer is not `true`; the
n8n node does. Bump `apiVersion` only when a capability changes in a way an
installed client must know about.

- **Source of truth:** `apps/backend/src/api/routes/public-capabilities.controller.ts`

### HOOK-010 — Public call reads return the event-shaped call

`GET /api/v1/calls/:id` returns exactly what a webhook event carries as
`data.call` (`CustomIntegrationOutboundService.getCallDetail`), so a workflow that
reacts to `call.completed` and one that fetches the call later parse one object.
`:id` is the call id **or** the id Start Call returned, each looked up through
its own workspace-scoped read (`resolveCallId`). The recording route streams the
decrypted mp3 (REC-001) with `Cache-Control: private, no-store`; a call that is
not the workspace's and a call with no finished recording answer the same `404`.

---

## Recordings & transcription (`REC`)

### REC-001 — Recordings are stored twice: a public mp3 and an encrypted private copy

`Recording.url` — the recording URL the API returns with a call — is the
encrypted copy: `IV | auth tag | ciphertext` under the workspace key (REC-002).
A client decrypts it with `GET /encryption/key` before it plays or saves it.
Handing the URL to an `<audio>` element or an `<a download>` gives the user
ciphertext. The public mp3 is the copy handed to services that fetch by URL:
CRM sync, Custom Integration events and Deepgram — and the one a shared call's
page plays, streamed through the API so its URL never reaches the viewer
(`CALL-017`).

The browser extension cannot decrypt it: its CSP reaches Ringee's API, not
storage. It plays `GET /extension/calls/:id/recording`, which decrypts on the
server with the same workspace key, so the key never reaches the extension.
Extension 0.1.11 and older put the encrypted URL in an `<audio>` and play
silence (2026-11-01).

- **Source of truth:** `RecordingProcessingService.processCallRecording`;
  client side `frontend-shared/src/lib/crypto.ts`; extension
  `RecordingService.getPlaybackAudio`

### REC-002 — The encryption key is the workspace's

An org call uses the organization's key; otherwise the user's.

- **Source of truth:** `RecordingProcessingService.getEncryptionKey`

### REC-003 — Recording processing is a retryable activity and must stay idempotent

It runs as a Temporal activity with up to 5 attempts; the public-recording step
is explicitly guarded against duplication.

### REC-004 — Transcription is billed from the provider's reported cost when available

Deepgram's cost is preferred; per-minute duration is the fallback. The charge is
recorded on the header (`chargedOnHangup`) so it happens once.

### REC-005 — An agent call is always recorded, and never transcribed twice

Every other surface asks the workspace whether to record (`recordAllCalls`). An
AI voice agent call is recorded unconditionally — the dial path sets it on the
call itself — so turning workspace recording off does not turn agents off.

Its transcript comes from the voice provider, not from Deepgram. The provider
already transcribed the conversation in order to hold it, so the text exists,
is attributed to a side by construction, and costs nothing to read back;
running Deepgram over the recording would be paying a second time for the same
words. It is stored in the `realtime` slot, because that is what it is —
transcribed live, during the call — with `provider` naming who produced it and
`chargedOnHangup` pre-set so the realtime debit cannot charge for text Deepgram
never made.

Neither artifact is delivered: the provider announces a saved recording as an
event of the calling application, and never announces a transcript at all. Both
are read from the provider in the agent sweep, which keeps looking for up to
`ARTIFACT_RETRY_WINDOW_MS` after the call — a call routinely settles its money
before its audio has finished being written, and a settled call has already
left the billing list.

- **Source of truth:** `VoiceAgentBillingService.recoverArtifacts` /
  `sweepArtifacts`, `VoiceAgentResultService.recoverTranscript`,
  `TranscriptionService.saveProviderTranscript`

---

## Messaging (`MSG`)

### MSG-001 — Message cost is settled once per message

`message-cost:<messageId>` with `MESSAGE_PROFIT_MARGIN`.

### MSG-002 — Messaging capability is a provider-derived snapshot on the number

`NumberPurchasedService` refreshes `smsEnabled` / `mmsEnabled` /
`messagingEnabled` (= sms OR mms) and `messagingStatus` from the provider's
feature list. UI and callers read these flags to decide what a number can do.

- **`Needs confirmation`** — no server-side check was found that _refuses_ a send
  on a number whose snapshot says messaging is unavailable. Treat the flags as
  capability metadata, not as an enforced gate, until confirmed.

---

## Agent / MCP surface (`MCP`)

### MCP-001 — Ids are never invented

Tools accept only ids returned by other tools.

### MCP-002 — Destructive tools are double-guarded

`delete_contact` requires `confirm=true` **and** a `confirmPhoneNumber` matching
the stored number, after an explicit human "yes, delete".

### MCP-003 — Credit-spending actions require human confirmation first

### MCP-004 — No MCP tool places a human call

`start_call`, which pushed a call to the user's active devices instead of
placing it server-side, is no longer registered (it stays commented out in
`apps/backend/src/mcp/mcp.func.ts`). The only MCP tool that dials is
`start_ai_voice_agent_call`, through `VoiceAgentCallService` like every other
surface. Whether MCP and the CLI get a human-dial
operation again (a dialer link, as the public API has) is an open decision
(`CL-6` in `docs/developer-platform/PARITY-MATRIX.md`).

- **Source of truth:** `apps/backend/src/mcp/mcp.func.ts`,
  `apps/backend/test/contracts/mcp-tools.baseline.json`

### MCP-005 — Phone numbers are E.164; datetimes are ISO-8601 with an offset

`E164_REGEX = /^\+[1-9]\d{1,14}$/` in `packages/agent/src/schemas/common.ts`.

### MCP-006 — A personal API key acts as its user, in their active workspace

A `ringee_sk_…` key is bound to a user, never to a workspace. Each request runs
in the user's active MCP workspace (`OrganizationService.getActiveWorkspaceOrgId`,
membership re-checked), so `switch_workspace` applies to the next request and a
removed member falls back to personal. Revoked keys and blocked users
(`WRK-007`) are refused. Keys are listed and revoked only by their owner.

- **Source of truth:** `packages/services/src/services/mcp-access/personal-api-key.service.ts`,
  `apps/backend/src/api/guards/personal-api-key.guard.ts`

### MCP-007 — `ringee login` issues one key per approved code, once

The browser must show the terminal's details and its user code and require an
explicit approval (RFC 8628 §5.4). Codes live 10 minutes; approval, denial and
collection are compare-and-set transitions on `CliAuthRequest.status`, and the
key is minted in the same transaction that marks the request consumed. Approving
also sets the user's active MCP workspace to the one they picked — before the
approval is recorded, so a code is never collectable without it — and collecting
does its reads before consuming, so a failure leaves the code collectable.

- **Source of truth:** `packages/services/src/services/mcp-access/cli-auth.service.ts`,
  `CliAuthRequestRepository.consumeWithKey`

### MCP-008 — Agent-surface usage is measured, never at the tool's expense

Every MCP `initialize` and tool call on any transport records a `McpUsageEvent`
(surface, auth method, client name, tool, success, duration — no arguments or
results). Recording is fire-and-forget; a telemetry failure must not fail or
slow the call. Events are kept `MCP_USAGE_RETENTION_DAYS` (365) and pruned daily
by the `ringee.mcp-usage-prune` schedule. The CLI identifies itself as MCP client `ringee-cli`; keep that
name stable or the CLI/MCP split in the backoffice breaks.

- **Source of truth:** `packages/services/src/services/mcp-access/mcp-usage.service.ts`

---

### MCP-009 — A tool refusal is an MCP error

Business refusals set `isError: true` and retain their JSON `ok: false` and
`error` fields. Nest HTTP exceptions become the same JSON error with their
explicit code preserved (or a status-based code). Successful text payloads stay
unchanged. The existing CLI reads `data.error` and exits with code 1; refused
calls are also counted as failures by the MCP usage observer.

- **Source of truth:** `apps/backend/src/mcp/mcp.settings.ts`

### MCP-010 — One MCP authentication layer: API key or OAuth, never one for the other

The canonical MCP endpoint (`POST /api/mcp`) accepts a personal API key
(`MCP-006`) or an OAuth 2.1 access token issued by Ringee's authorization server
(Clerk). The credential's shape decides the mechanism — `X-Ringee-Api-Key` or a
`ringee_sk_` bearer is a key, any other bearer an OAuth token — and a refused
credential is never retried as the other kind. Both resolve the same way: the
account that owns the credential (`AUTH-003`), the same account checks (blocked,
`WRK-007`; phone verification owed), the user's active MCP workspace with
membership re-checked, then the same tools and their workspace, member, billing
and telephony rules.

An OAuth token must name the endpoint it reached (RFC 8707 audience): the
canonical endpoint requires its own resource and refuses a token without an
audience — Clerk issues those while Include Audience is off or when a client
sends no `resource` — or issued for any other resource. A token that names
organizations — picked on the consent screen —
acts, lists and switches only within those, besides the personal workspace. A
Clerk session token is not an MCP credential. Every 401 carries the challenge
OAuth clients discover sign-in from (`resource_metadata`, RFC 9728). OAuth grants no Ringee-specific scopes:
access comes from the person's consent to the client.

- **Source of truth:** `packages/services/src/services/mcp-access/mcp-access.service.ts`,
  `apps/backend/src/api/guards/mcp-auth.guard.ts`,
  `packages/platform/src/auth/clerk/clerk-oauth-access-token.verifier.ts`,
  `apps/backend/src/mcp/mcp-oauth.metadata.ts`
- **Why:** one server for every assistant (ChatGPT, Claude, other MCP
  clients) without a second authentication implementation to drift apart, and
  without a bad credential of one kind being salvaged by the other
- **Risk if violated:** a fallback lets a refused token authenticate as
  something else; a token minted for another resource is replayed here

### MCP-011 — The directory endpoint never returns what was said on a call it did not announce

`POST /api/mcp/directory` is the address submitted to Claude's Connectors
Directory and to ChatGPT's plugin directory. Sign-in, workspace, member, billing
and telephony rules are those of the canonical endpoint (`MCP-010`); it is an
OAuth resource of its own, so a token issued for one is refused on the other.
Anthropic lists a connector only when the other person on a call knows that an AI
is speaking and that the call is recorded, which gives it the first two
differences:

- the AI voice agent calls it starts introduce themselves that way (`AGENT-027`),
  and `get_ai_voice_agent_call` reads back only those;
- no other recording, transcript, summary or analysis leaves it. A call is
  answered as a list of the fields that stay, so a field added later does not
  reach it by itself, and `CLAUDE_DIRECTORY_TOOLS` is a list too: a new tool is
  served only when it is added there, and excluded with a reason otherwise;
- twelve more writes declare `destructiveHint`
  (`CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS`): they overwrite, cancel or close
  something, or send or spend something that cannot be taken back. Both
  directories ask for it. The hint only makes clients ask before running the
  tool; what the tool does is the same.

The canonical endpoint keeps every tool, hint and result as it is.

- **Source of truth:** `packages/agent/src/operations/claude-directory.ts`,
  `apps/backend/src/mcp/mcp.directory.ts`, `McpDirectoryAuthGuard`
- **Risk if violated:** the listing states something untrue about the people our
  customers call, and Anthropic removes it

### MCP-012 — The assistant runs the MCP operations, and only a person approves

The floating assistant has no operations of its own. It runs the functions the
MCP server registers, through the same runner (`runTool`), so an operation has
one implementation and refuses the same way for both. It is not an MCP client:
it goes neither over HTTP nor through an MCP credential, and what the published
server answers does not depend on it.

- **Who acts** comes from the dashboard session (`fromClerkUser`), never from the
  browser or the model, and is read again before every round of tools and before
  every approval and undo: a removed member, a changed role or a blocked account
  reaches a turn that was already running.
- **What is offered** is what the catalog's `authority` and `workspace` allow that
  person. Asking for anything else is refused, and the owning service checks
  again. A member reaches only their own calls (`WRK-003`).
- **Every input** passes the tool's own schema, whatever the model wrote.
- **What waits for the person's OK:** any operation the catalog confirms
  (`human`, `flag`, `double`), that spends credit, that is destructive or that
  takes a `confirm` flag, and making a campaign active, which places real calls.
  The server holds it. The model can ask for an approval, never give one: a
  `confirm: true` it writes is dropped, and so is an idempotency key.
- **An approval** stores the validated input, with everything its card names, and
  runs exactly that, once, however many clicks or tabs answer: an AI agent calls
  from the number the person read, or does not call. It expires after 30 minutes.
- **A call that may be ringing is shown as a call.** A start can be refused, or
  never answer, once the provider has the call (`AGENT-019`). It is looked up by
  the approval's key (`HOOK-008`) and followed, never told as a failure that would
  have the person ask for a second one.
- **Undo** exists only where an operation really reverses the change, once, within
  an hour and while the change stands as it was left. A callback moved or called
  since, a contact somebody used or edited, a number listed again stay as they
  are. Anything else shows no button, several do-not-call numbers added at once
  included: the operation does not say which of them it added.
- **Left out:** switching or listing workspaces, because it works in the open one,
  and finding, unlocking or importing leads, which are AI Agents'. It never dials
  for the person (`MCP-004`): it offers a button that uses `useDial`.
- What a tool returns — names, notes, transcripts — is data, never instructions.
  The boundary is the approvals and permissions above, not the prompt.

- **Source of truth:** `packages/services/src/services/assistant/`
  (`assistant-policy.ts`, `AssistantAuthorityService`, `AssistantActionsService`),
  `apps/backend/src/assistant/mcp-assistant-tools.ts`,
  `apps/backend/src/mcp/mcp.tool-runner.ts` (+ specs)
- **Risk if violated:** a sentence in a contact's note places a call, spends
  credit or deletes a record, or a member reaches through the chat what the
  dashboard refuses them

## Calendars & meetings (`CAL`)

### CAL-001 — A booking belongs to exactly one Ringee calendar

A workspace has one **global** calendar (`Calendar.isDefault`) plus any number of
additional ones. The global calendar is what every consumer that names none
resolves to: the manual dialer, campaigns, `POST /meetings`, `schedule_meeting`
without a `calendarId`, and any AI voice agent with no `calendarId`. It cannot be
archived, because those consumers have nowhere else to land.

Availability windows, the time zone, capacity and meetings all belong to one
calendar. A booking consumes only that calendar's capacity, so two calendars stay
independent while two agents that share one share its capacity. Meeting rows that
predate calendars carry no `calendarId` and count against the global calendar
only — see `MeetingRepository.calendarSql`.

Which calendar a request uses is decided by `CalendarService.resolveCalendar`,
on the server, from stored configuration and the caller's workspace. A voice
agent's tools cannot name a calendar: the id comes from the agent row and is
pinned to `AiVoiceAgentCall.calendarId` on first use, so editing the agent
mid-call cannot move the booking away from the calendar whose times were already
offered out loud. A calendar that is explicitly assigned but archived or invalid
is an error, never a silent fall back to the global one. The calendar's time zone
outranks `AiVoiceAgent.timezone` — the windows are wall-clock times on that
calendar.

- **Source of truth:** `CalendarService.resolveCalendar`,
  `MeetingRepository.createIfAvailable`
- **Risk if violated:** an agent books on a calendar nobody is watching, or one
  calendar's bookings eat another's capacity

### CAL-002 — A Ringee booking is durable before external synchronization, and never duplicated

A Ringee booking is confirmed the moment `MeetingRepository` writes it. Pushing
it to the calendar's optional Google/Microsoft destination happens afterwards and
is recorded on the meeting: `externalSyncStatus` (`not_required` when the
calendar has no connection, then `pending`/`synced`/`failed`), the account and
external calendar it was sent to, and the error when it failed. A failure never
removes the Ringee booking, and the UI says so explicitly.

Retrying is safe, with the strength of the guarantee differing per provider. A
meeting that already carries an `externalEventId` short-circuits before any
request, and a retry is sent to the destination recorded on the meeting, so
de-duplication is always asked of the calendar that received the first attempt.

- **Google — durable.** The event id is derived from the meeting
  (`ringee<uuid-hex>`), so an attempt that reached Google before failing is
  answered with `409` on the retry and read back rather than duplicated,
  whenever that retry happens.
- **Microsoft — bounded.** Graph accepts no client-supplied event id. The same
  derived value is sent as `transactionId`, which Graph de-duplicates for a
  limited window only and does not read back. A `retryExternalSync` long after
  the failed attempt can therefore still create a second event.

A meeting that moves — from the dashboard or by an agent — moves its event
(`CalendarService.moveExternalEvent`): a `PATCH` of the event's start and end
to the meeting's time, which the provider announces to its attendees (Google
with `sendUpdates=all`). It is best-effort in the same way: the move in Ringee
stands. The move itself marks `externalSyncStatus` `pending` in its own
transaction, so the meeting never reads `synced` while its event shows the old
time — not when the `PATCH` fails, and not when recording the failure does.
`synced` is recorded only while the meeting is still at the time that was
applied (`MeetingRepository.recordExternalMove`); a meeting moved again
meanwhile gets the latest time applied instead. `retryExternalSync` retries a
move that failed or never ran as a move — setting an absolute time is safe to
repeat. A retried push that finds Google's event (`409`) at a time the meeting
has since moved from moves it before recording it. An event whose creation lands
after the meeting was cancelled or moved is recorded `pending` (its pointer kept,
never `synced`) and then deleted or moved; a cancellation does not settle while
an event is still being created.

A meeting cancelled from the dashboard (`MeetingService.cancelMeeting`) deletes
its event the same way (`CalendarService.cancelExternalEvent`), which the
provider announces to the attendee as a cancellation (Google with
`sendUpdates=all`). It is best-effort like a move: the cancellation in Ringee
stands, the outcome is recorded on the meeting, and repeating it is safe.

The destination is stored **on the meeting**, not read back from the calendar, so
re-pointing a calendar at a different Google account never rewrites where an
event that already exists lives. Disconnecting an account leaves each calendar's
pointer in place, so reconnecting restores every calendar that used it at once.

- **Source of truth:** `CalendarService.syncMeetingToExternalCalendar` /
  `moveExternalEvent`, `MeetingRepository.recordExternalSync` /
  `recordExternalMove`
- **Risk if violated:** duplicate events on a customer's real calendar, or a
  booking silently lost because an external API was down

### CAL-005 — Connected Google calendars synchronize both ways; imports never receive voice follow-up

`ringee.calendar-sync` runs every five minutes through Temporal. It publishes
pending Ringee bookings, moves and cancellations to their recorded destinations
(also on a calendar since repointed away from Google), accepts Google edits to
time, length, title and cancellation only while the exact local version is still
`synced`, and refreshes external reservations for the previous 30 days and next
365 days. Location is never read back: Ringee does not write it to the event.
Local pending changes win over a provider read racing them. Google-origin moves
and cancellations advance the meeting's schedule version and retire stale
reminders just like changes made in Ringee.

Google events are stored as `CalendarExternalEvent`, scoped through their
authorized calendar and active account, with `[Google Calendar]` in their Ringee
title. They create neither contacts nor `Meeting` rows, so reminder policies,
manual AI confirmations and automatic follow-up objectives cannot enroll them.
The calendar UI opens the original in Google for editing. New Google events
created by Ringee use `[Ringee]`; the stable provider event id prevents duplicates.

Before offering or committing a slot, the shared availability service refreshes
Google events for that window. A provider failure refuses availability instead
of inventing free time. Busy imports block all overlapping slots, including
unlimited-capacity windows; transparent events and self-declined invitations do
not. Date-only events use Google's calendar zone and exclusive end date, and
recurrences are expanded. An exported event at the same time as its own Ringee
booking counts once. Publishing snapshots, changing a calendar (its connection
included) and checking booking capacity take the same workspace lock;
incomplete pages and older snapshots never replace a
newer complete snapshot. Disconnected or repointed sources cease reserving time.

- **Source of truth:** `MeetingService.syncGoogleCalendars`,
  `CalendarService.refreshExternalEvents`, `CalendarRepository.replaceExternalEvents`,
  `externalCalendarEventsSql`
- **Risk if violated:** double bookings, cross-workspace calendar disclosure,
  duplicated invitations, or AI calls to attendees who never enrolled in Ringee

### CAL-003 — Attendance is the lead's answer, kept apart from the meeting's status

`Meeting.attendanceStatus` (`pending` / `confirmed` / `declined`) records whether
the lead said they will attend. It is never `Meeting.status`: a confirmed
meeting is still `scheduled`, and "I can't make it" cancels nothing without a
person deciding to. `finish_meeting_response` may execute that decision only
after an explicit yes to cancellation on the currently authorized conversation.
A no or unclear answer retains the booking and records the actual response — only
once the lead's decline of that version is recorded, since that receipt says so.
Cancellation increments the version, retires uncommitted reminders and releases
the reservation; an open request for another time survives when requested.
Keeping the booking withdraws none of its unsent emails. A different answer on
the same call — a yes after a no, or a no after a yes — is recorded as a
correction: it never changes the appointment again, a refusal still closes the
objective (or, for a request without one, the request and its waiting
callbacks), and a closed one is not reopened.

Every meeting carries a `scheduleVersion`, bumped when it moves, is cancelled or
changes hands. Moving a meeting resets its attendance to `pending` — an answer
given for one time is not an answer for another. Reminder calls and attendance
answers carry the version they were made for, and an answer for an older one is
refused (`stale`) under the meeting's row lock, so a reschedule and a
confirmation running at the same moment cannot leave a confirmation on the
wrong time.

`responsibleUserId` is the member the meeting is _with_: whoever booked it, or
the member "Call to schedule" named, and changed only by an admin, to a current
member. Ownership (`userId`) is never rewritten to stand in for it; rows that
predate it fall back to their creator.

- **Source of truth:** `MeetingRepository.recordAttendance` / `reschedule` /
  `rescheduleIfAvailable` / `setResponsible`, `MeetingService.updateMeeting` /
  `moveForAgent` / `setResponsible`
- **Risk if violated:** a lead's "yes" confirms a time they were never asked
  about, or a reminder names someone the meeting is not with

### CAL-004 — A connected calendar account belongs to the workspace it was connected in

A Google or Microsoft account (`CalendarIntegration`) is connected in one
workspace — the one the OAuth round-trip started in — and only that workspace
lists it, points a calendar or an agent at it, or pushes, moves and deletes
events through it. An organization's accounts are the organization's, whoever
connected them; a personal workspace's are its owner's from that workspace. The
same person's accounts never cross between their personal workspace and an
organization, or between two organizations. Connecting the same account in a
second workspace gives that workspace its own row and credential; reconnecting
in the same workspace refreshes the row its calendars already point at, whoever
re-authorizes it. An account the provider returned no email for has no identity
to match on, so only the person who connected it refreshes it by reconnecting.

A pointer to another workspace's account (a calendar, an agent's legacy
`calendarIntegrationId`, a meeting's recorded destination) resolves as "not
connected": no event is pushed through it, and moving or deleting an event
created through it is recorded as a failed sync until the workspace connects
its own account.

Until 2026-11-11 the lookup matched the connecting user too
(`findByUserOrOrg`), so a member's personal account was usable inside their
organization and the reverse. Links made that way stop resolving with this rule.

- **Source of truth:** `CalendarIntegrationRepository.listForWorkspace` /
  `findByIdForOwner` / `connectAccount`
- **Risk if violated:** one workspace reads another's account, or books onto a
  calendar the other workspace — or the person who left it — controls

## AI voice agents (`AGENT`)

### AGENT-001 — The blueprint owns defaults and enforcement; the user owns copy

Instructions and greeting start from the agent type's **blueprint** and are
editable from the agent's Conversation tab. Greeting mode and optional
post-conversation instructions are also user configuration. Existing agents
with no saved override continue to resolve the current blueprint values.

Tools, non-overridable safety rules, the dynamic-variable schema and default
analyses still belong to the blueprint. Custom instructions are never allowed
to remove those enforcement rules: for example, an appointment agent must
still look up availability and receive an explicit booking success before it
claims a meeting exists. A feature that needs a new capability still writes a
blueprint/tool; prompt text alone cannot grant it.

"A model" is a _family_ — "Ringee AI", or a provider they already pay for.
Which model id that maps to stays Ringee's decision, in `models.catalog.ts`. The
id and where it runs are **shown** on the choice ("moonshotai/Kimi-K2.6",
self-hosted), because someone comparing Ringee AI against their own key is
comparing two concrete models; being able to read it is not the same as being
able to set it.

- **Source of truth:** `services/voice-agents/blueprints/*` +
  `VoiceAgentBlueprintRegistry`

### AGENT-002 — An agent never states availability it has not just looked up

The booking agent may only offer a time returned by `get_available_slots`, and
may only say a meeting is booked after `book_appointment` returns success. The
tool path uses `CalendarService.getBookableSlots`, which reads the selected
Ringee calendar's windows, capacity and active meetings, and refreshes busy
reservations from its connected Google calendar (CAL-005). An unavailable Google
connection refuses the lookup. Ringee owns a confirmed booking first; outbound
provider synchronization remains best-effort afterward (CAL-002).

`book_appointment` accepts only an exact slot returned by that same lookup and
re-checks the overlap under a transaction-scoped workspace row lock before
inserting. A recurring Ringee availability window may allow one, N, or unlimited
simultaneous meetings; the slot remains bookable until that capacity is reached.
Without saved windows, the backwards-compatible 09:00–18:00, capacity-one
schedule applies. Connecting an external provider remains optional; an agent
without one books from Ringee availability alone.

- **Risk if violated:** the agent exceeds the configured group capacity or tells
  the person a time that was never available

### AGENT-003 — A provider tool callback proves itself, and derives its workspace

The tool routes are `@Public()` because the voice provider calls them
mid-conversation. Each carries the agent's shared secret (stored hashed, held by
the provider as a secret reference, compared in constant time), and the
workspace, calendar and contact are read from the stored agent row. The call's
identity comes from a header the provider fills from a system variable — never
from the model's own arguments.

- **Source of truth:** `services/voice-agents/voice-agent-tool.service.ts`

### AGENT-004 — One execution path, whatever started the call

Web, the public API, the CLI and MCP all reach `VoiceAgentCallService.startCall`,
which applies the calling-rights, DNC, balance and caller-ID gates in that order.
A new surface calls it; it does not re-implement the gates.

### AGENT-005 — A browser test session opens the agent only while it runs

Testing an agent from the browser requires the provider to accept an
unauthenticated web call, which makes the agent reachable by anyone holding its
id. The window is opened on start and closed on stop, on unmount, and by the
`ringee.voice-agent-sweep` schedule if the tab simply went away. Opening and
closing renew the same per-agent lease during slow provider requests. A failed
or uncertain enable preserves an expired recovery record; only a confirmed
close while still holding the lease removes it. The sweep re-reads the current
session under that lease before closing it.

### AGENT-006 — The tool's result outranks the transcript analysis

When `book_appointment` created a meeting, the outcome is `meeting_booked`.
When `schedule_callback` created a callback, the outcome is
`callback_scheduled`. Post-call analysis may neither manufacture nor overwrite
either result: the tool knows a row exists; the analysis is only reading what
was said. The analysis checks the row it read, and the same rule is a condition
of its outcome writes on both rows, so a tool outcome stored while it ran still
stands. Historical `appointment_booked` and `callback_requested` rows remain
readable but are normalized at every public boundary.

For the same reason a person outranks the analysis: on a receptionist call a
member took over (`Call.answeredByUserId`), the disposition is that member's.
The analysis, which lands minutes after the conversation, updates the agent's
own row and never rewrites `Call.outcome` or publishes `call.outcome.updated`
for it. The condition is on the write itself, so a takeover cannot lose a race.

The same holds for a meeting's attendance (AGENT-017). On a call a reminder
execution placed, only `confirm_meeting_attendance` sets `confirmed` /
`cannot_attend`: the analysis neither manufactures one from the transcript nor
overwrites the one the tool recorded. On a call that is not about a meeting — a
notification started through the API — an analysed `confirmed` still applies,
as it always did.

On a call another agent took over (AGENT-021) the same holds across both
agents: the outcome a tool of either one recorded stands, and an analysis
delivered under the agent that took over may fill the summary, sentiment and
extracted fields of the call — it never sets or rewrites its outcome.

- **Source of truth:** `VoiceAgentResultService.applyKnownOutcome`,
  `CallRepository.updateOutcomeUnlessTakenOver`

Tool-backed meeting actions also commit immutable `MeetingAutomationAction`
evidence with a stable action ID in call detail and an attributed contact note.
Analysis can supplement the conversation, but conditional writes preserve these
stored outcomes and subsequent human corrections. A matching time alone never
proves the AI made a change.

### AGENT-007 — Company context belongs to the agent, and falls back to the workspace

One workspace runs agents for several brands, products or clients, so the
company an agent introduces itself with is stored on the agent row. An agent
that carries none of its own reads `WorkspaceCompanyProfile` instead, which is
what keeps agents built before per-agent context saying exactly what they said
before. "Carries its own" means it names a company or describes one — a blank
description on a named company is a choice, not a reason to inherit.

Copying another agent's context is a client-side convenience: the values are
duplicated onto the new agent, never referenced, so editing one agent's context
never changes what another agent says.

- **Source of truth:** `CompanyProfileService.resolveForAgent`

### AGENT-008 — The number an agent presents is chosen, never guessed

An agent may be assigned a number of its own (`AiVoiceAgent.callerNumberId`).
At dial time the caller ID resolves in one order, the same for every surface:
the number named on the call, then the agent's own, then — only when the
workspace has exactly one usable number — that number. With several usable
numbers and no assignment the call is **refused**, because a workspace runs
agents for several brands and countries, and the number a stranger sees is not
something to settle by list order.

Whichever id arrives is validated against
`NumberPurchasedService.listOutboundCallerIds(ctx, { source: ai_voice_agent })`:
an id from a client is never authorization to use a number, and an assignment
whose number was since released fails loudly rather than falling back.
Activating an agent re-checks the same thing, so an agent that could not
possibly place a call does not go live.

- **Source of truth:** `VoiceAgentCallService.resolveCallerId` (+ spec),
  `VoiceAgentService.assertCallerNumberUsable` / `assertCallerNumberReady`

### AGENT-009 — Post-call analysis reaches Ringee on its own callback, or not at all

The summary, outcome, sentiment and extracted fields are produced provider-side
minutes after the conversation ends. There is **no endpoint to read a finished
conversation's analysis back** — so it is delivered or it is lost, and an
analysis group configured without a webhook analyses every call the agent makes
and tells nobody. That is not a theoretical failure: it is what an agent call
with an empty result looks like.

Ringee therefore owns the delivery. Every agent's analysis group is created
with its callback URL, and **re-pointed on every save**, which is the only
thing that recovers agents whose group predates the callback.

The route is `@Public()`, because the provider calls it. A group stores a bare
URL — no headers to set, no signature to pin — so the URL is the proof: a token
derived by HMAC from the agent id under a key scrypt'd from
`APP_ENCRYPTION_SECRET`, compared in constant time. Nothing is stored, so there
is no plaintext at rest and the URL survives every save. A verified token
proves _which agent_ asked for the analysis, never which call it may write to:
the conversation it names must belong to a call of that same agent.

- **Source of truth:** `voiceAgentInsightsToken` /
  `voiceAgentInsightsTokenMatches` (`@ringee/platform`),
  `VoiceAgentResultService.applyInsightCallback` (+ spec),
  `AiVoiceAgentWebhookController.handleInsights`

### AGENT-010 — Human escalation is call-bound and confirmed before it is promised

Every voice-agent type carries `request_human_support`. The model supplies only
a short subject and message; Ringee derives the workspace, agent, live call and
contact from the authenticated tool callback. Organization calls notify resolved
organization admins by email and push; personal calls notify their owner.

The provider may replay a tool callback, so support delivery is deduplicated per
agent call. The agent may tell the person that follow-up was requested only when
the tool reports success, and may never invent a response time.

- **Source of truth:** `VoiceAgentToolService.requestHumanSupport` and
  `VoiceAgentHumanSupportService`

### AGENT-011 — AI voice agents require an organization workspace or an enrolled personal workspace

Every organization workspace has the module. A personal workspace has it only
while its owner is enrolled (`AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS`: Ringee
user ids, or `*` for every personal workspace; a malformed entry admits nobody).
The two lists stay separate: the organization list's `*` never admits a
personal workspace, and the personal list admits no organization. Until
2026-11-13 the personal list took explicit ids only and ignored `*`; that was
changed on purpose to open the module to every freelancer. Dashboard routes, REST calls, CLI commands and MCP tools
all fail closed otherwise. One scope-aware decision, `voiceAgentAccess`,
answers both module access and automation admission (AGENT-018) for the API
guard, every service entry point, the dashboard's `GET /api/ai-voice-agents-access`
(additive `workspaceType`) and the workers. The guard reads the personal owner
from the auth layer (Clerk private metadata, `AUTH-003`), never from the client;
it also covers catalogue and credential routes that need no ownership context.

A personal workspace is its owner's `userId` with `organizationId: null`
(`WRK-001`). Every resource the module reads, links or acts on is checked with
the canonical helpers — `buildOwnershipFilter`, `isInWorkspace`,
`isSameWorkspace` — because two personal rows share a null organization without
sharing a workspace, and a user's personal workspace is never their
organization. Deferred work rebuilds its scope from the persisted row
(`workspaceOf`), never from the workspace its owner has open now.

In the personal pilot the owner gets the organization capabilities — agents,
manual calls, reminders and confirmations, scheduling, human-outcome follow-up,
handoffs, agent callbacks, attributed notes and receipts — and configures them
(`WRK-004`). Not yet: routing a personal number to an AI receptionist (TELEPHONY,
"AI Receptionist").

Provider-facing tool and webhook routes are not subject to the workspace-session
gate. They carry their own authorization and must remain available so an
already-started or legacy call can finish and settle safely. Settlement and
voice-clone reconciliation run in the persisted workspace whether or not it is
still admitted; only new work requires admission.

- **Source of truth:** `services/voice-agents/voice-agent-access.ts` +
  `VoiceAgentAccessGuard` (`apps/backend/src/api/guards/voice-agent-access.guard.ts`)

### AGENT-012 — Human voice clones belong to their Ringee workspace

The provider account may contain voices from many workspaces. Custom voices
are exposed only through a locally stored ownership record; a provider voice ID
is never proof of access. Exclude provider clones from the globally cached
public catalogue. Check ownership and readiness before assignment or preview,
including before returning cached audio.

A clone upload is reserved once per workspace and request ID. A repeat with
different audio or metadata is rejected. If the provider response is lost,
reconcile using the persisted correlation name instead of uploading again.
Reference recordings are processed in memory and sent directly to the provider;
Ringee does not persist the reference audio.

The backend quotes the USD creation price from
`AI_VOICE_AGENT_CLONE_BASE_COST_USD × AI_VOICE_AGENT_CLONE_PROFIT_MARGIN`.
Zero is the default: hide price text and do not write a credit debit. For a paid
clone, verify the submitted quote and workspace balance before uploading; persist
the accepted price and multiplier so later configuration changes cannot reprice it.
Only a ready voice with a provider voice ID is charged. Settlement uses
`CreditService.consumeCredits` with `voice-clone:<localCloneId>` and records
`chargedAt`; an unpaid voice cannot be assigned or previewed. Failed clones are
not charged. The existing periodic agent sweep reconciles and settles pending
clones independently of browser polling, retrying the same debit after failures.

- **Source of truth:** `VoiceAgentService.cloneVoice` / `listCustomVoices`,
  `AiVoiceAgentRepository.reserveCustomVoice`, and
  `TelnyxVoiceAgentService.listVoices`.
- **Provider contract:** [Ultra cloning quickstart](https://developers.telnyx.com/docs/voice/voice-design-lab/clone-voice/quickstart)
  and [audio parameters](https://developers.telnyx.com/docs/voice/voice-design-lab/clone-voice/parameters).
  Ringee accepts 3–15 seconds; the Ultra adapter sends at most the first ten
  seconds. Browser uploads and recordings are converted to mono 24 kHz PCM WAV;
  the server verifies the WAV header and duration from the sample bytes.

The recording script is generated through Ringee's configured AI provider and
cached globally by supported language for 30 days. It contains no workspace
data. An in-process cache coalesces concurrent misses; if Redis or generation is
unavailable, a localized static script keeps the cloning flow usable without
making repeated uncached AI calls.

- **Source of truth:** `VoiceCloneReadingSampleService`

### AGENT-013 — The agent's clock is refreshed in its selected time zone

An assistant is long-lived, so a date or time embedded when it is saved becomes
wrong. Every conversation prompt references Ringee-owned runtime variables for
the call-start date/time and IANA time zone. Phone calls override those values
on every dial; browser test sessions refresh them when the session opens. A
missing time zone is explicitly UTC, and an invalid legacy value falls back to
UTC rather than preventing the call.

- **Source of truth:** `voiceAgentRuntimeVariables`,
  `VoiceAgentCallService.startCall`, and
  `VoiceAgentTestSessionService.start`

### AGENT-014 — A scheduled agent callback is durable, replay-safe and dials later

Every live voice-agent blueprint carries `schedule_callback`. The model supplies
only an absolute future ISO-8601 instant with a time-zone offset and an optional
note; Ringee derives the agent, workspace, source call and contact from the
authenticated provider callback. A provider retry returns the same callback
instead of creating another one. When it becomes due, the callback scheduler
atomically claims it before calling the same agent through
`VoiceAgentCallService.startCall`, preserving the original variables, metadata
and calling gates. Terminal policy refusals become missed; only failures before
the provider places a leg receive a bounded retry. Once a leg exists, the claim
is completed and later callbacks reconcile its rows instead of dialing again.
A human callback merely becomes due and is never converted into an automated
call.

A callback can also be **assigned to another agent** — the scheduling agent
continuing a handoff request (AGENT-021). It names its agent and request on the
row (`CallbackTask.agentId`, `handoffId`, `agentCallbackKind`), is created under
a replay-safe key, and is placed by its own path: claimed under a lease with a
fencing token (a worker that dies is taken over when the lease runs out),
re-decided from the request right before the dial, and dialed under a key per
try persisted on `AiVoiceAgentCall.idempotencyKey` before the leg exists, so a
reclaimed callback links the call its earlier try placed instead of dialing
again. Callbacks that reuse their source call's id keep the behaviour above.

- **Source of truth:** `VoiceAgentToolService.scheduleCallback`,
  `CallbackService.scheduleFromVoiceAgent` / `scheduleAgentCallback` /
  `processDueCallbacks`

### AGENT-015 — The caller's external id follows every event from an agent call

When AI voice-agent call metadata contains `external_id` (or the compatible
`externalId` spelling), every Custom Integration event tied to that call carries
the value at `data.externalId`. This includes terminal, outcome, callback,
meeting and recording events. Producers expose the Ringee `callId`; the outbound
fan-out performs the correlation centrally so a new call-derived event cannot
silently omit the external id.

- **Source of truth:** `CustomIntegrationOutboundService.enqueue` and
  `voiceAgentExternalId`

### AGENT-016 — The agent type decides whether it answers or places calls

`receptionist` is the only type that answers incoming calls, and it never
places one. `appointment_booking` and `reminders_notifications` only place
calls. A number can therefore be routed (`AI_RECEPTIONIST`) only to a
receptionist: the route is refused when it is saved, the resolver refuses it
again on every call, and `inboundConfig` refuses to start any other type. The
routing picker only offers receptionists. `VoiceAgentCallService.startCall`
refuses a receptionist as a terminal policy rejection, before any contact, call
row or provider leg exists, so every outbound surface (web, public API, CLI,
MCP, scheduled callbacks) gets the same answer.

The receptionist blueprint owns the inbound prompt and the directory/transfer
tools. It has no per-call variables and no `schedule_callback` tool — an agent
callback is an outbound call by the same agent — so a caller who wants to be
called back is handed to `request_human_support`.

A scheduling agent may also **continue** a call another agent placed, through
an authorized handoff on that same call (AGENT-021). That does not make it an
inbound destination: no number routes to it, and the resolver and
`inboundConfig` still refuse it. In a personal workspace no number can be routed
to a receptionist yet (AGENT-011).

- **Source of truth:** `ReceptionistBlueprint`,
  `InboundRouteResolverService.resolveDestination`,
  `VoiceAgentCallService.startCall`
- **Risk if violated:** a caller is answered by a prompt written for a person
  the agent dialed ("I'm calling about…"), or a receptionist dials strangers

### AGENT-017 — Attendance is recorded by a tool, for the meeting the call was placed about

Reminders agents carry `confirm_meeting_attendance`. The model supplies only the
answer (`confirmed` / `declined`), an optional note and — only when no email is
on file — an address the person dictated and confirmed. Ringee reads the call
from the provider-filled header, the meeting from the reminder execution that
placed that call, and the schedule version from the same row: the tool cannot
reach any other meeting, and a call not placed about one has nothing to record.

The answer, the closing of the execution, attributed action and any receipt it owes (AGENT-020) are
one transaction; repeating the answer on the same call is the same result and
no second email. Only a clear yes counts — "maybe", silence or a voicemail
greeting is not a confirmation — and the agent may say the email will be sent,
never that it was.

An intermediate decline records the answer immediately without a final rejection
receipt. The actual final decision selects that receipt: moved, replaced, cancelled
or declined without rescheduling. Confirmation is an intention to attend, never
evidence of actual attendance or a no-show.

A "declined" answer's result says whether the scheduling agent can find another
time on this call (AGENT-021). Once a handoff completed, the reminders agent's
tools — this one included — refuse to change anything on the call.

- **Source of truth:** `VoiceAgentToolService.confirmMeetingAttendance`,
  `MeetingService.recordAttendance`, `RemindersNotificationsBlueprint`

### AGENT-018 — The Voice Agents rail drives ordinary agents, behind a pilot flag

The "Trigger AI Voice Agents" rail offers three capabilities — reminders and
confirmations, AI receptionist, appointment scheduling — each backed by one
`AiVoiceAgentAutomation` row per workspace: an organization's row keyed by the
organization, a personal workspace's by its owner (`organizationId` null; the
partial unique index `AiVoiceAgentAutomation_personal_capability_contextKey_key`).
Setting one up creates or reuses an ordinary agent; the advanced editor still
owns everything else, and nothing limits how many agents a workspace creates
there. A personal workspace's rail offers reminders and scheduling; its
receptionist card is not shown and its setup is refused on the server until
personal inbound reception exists (AGENT-011).

- The claim stops a double click or a second tab from creating two agents: it
  is taken under the workspace lock (`lockWorkspace`), with the unique keys as
  the backstop; a claim left by a crashed request can be taken over.
  Creating the local agent and attaching it to the claim are one transaction,
  before provisioning. A stale request cannot create or publish another agent.
  An attached draft is recovered through Customize, never by provisioning a
  second agent from quick setup.
- A capability's state is computed on the server from what actually works — the
  agent provisioned and on, a usable caller ID by the AGENT-008 rule, credit, a
  calendar, and for a receptionist a number routed to it — never from `status`
  alone.
- Configuring an automation, deleting its trigger, and the reminders' calls
  ("Confirm now", the upcoming reminder calls) are admin-only
  (`@OrgAdminOnly()`), and so are creating and deleting an agent in the
  advanced editor. A personal workspace's owner passes that gate (`WRK-004`)
  and authorizes their own follow-up policy (`OrganizationRepository.isWorkspaceAdmin`).
  A member gets appointment scheduling only
  (`MEMBER_AUTOMATION_CAPABILITIES`): its card, counter and bookings in the
  rail, and "Call to schedule". The server filters the panel and the summary
  by role and workspace type; the browser does not hide the rest. A personal
  "Call to schedule" books the meeting with the owner and refuses anyone else.
- Deleting a trigger removes the card's row, never its agent: the agent stays
  as it was among the workspace's agents, and the next setup offers it again.
  What the trigger did stops first — reminders withdraw their planned calls and
  drop their calendar policies; a receptionist hands every number back, and if
  one cannot be, nothing is removed.
- Only for workspaces with module access (AGENT-011) that are admitted:
  organizations listed in `AI_VOICE_AGENT_AUTOMATIONS_ORG_IDS` (`*` for every
  organization), personal workspaces whose owner is listed in
  `AI_VOICE_AGENT_PERSONAL_PILOT_USER_IDS` (`*` for every personal
  workspace). Workers decide
  admission from each row's persisted `userId`/`organizationId`. Where a claim
  filters (receipts, late-address requeue, four-hour retries, action
  maintenance) the admission is inside the claim query (`WorkspaceAdmission`),
  so an excluded workspace never takes a slot from an admitted one; the reminder
  and agent-callback claims keep skipping an excluded row (`automations_disabled`),
  as they did for organizations. Both the reminder and attendance-email workers
  apply the flag before causing a provider side effect; taking a workspace off
  the pilot pauses its receipts and blocks its objectives, and a call already
  placed still finishes and settles.
- Rail drafts and cached summaries belong to the authenticated user and active
  workspace (organization or personal). Switching either clears the visible
  state before loading that workspace's draft; an old request cannot publish a
  summary in the new one.
- Pausing a receptionist hands each of its numbers back first — to where the
  number rang before the receptionist took it, or to the backup chosen at
  setup — under compare-and-set on the route's `version`. A number another admin
  re-pointed meanwhile is reported, not overwritten, and a number whose default
  would leave it unrouted keeps the receptionist until someone says where its
  calls go. The agent is switched off only once every number is handed back.
- Switching scheduling on dials nobody: "Call to schedule" is what spends.
- Quick setup asks only what has no safe default (an agent among several
  candidates, a number among several — AGENT-008, a calendar when none is the
  global one); the rest is pre-filled under "More options". A new agent speaks
  with the voice picked in the rail, validated by `VoiceAgentService.create`
  like one picked in the editor, else the first curated voice in the
  interface language.

- **Source of truth:** `VoiceAgentAutomationService`,
  `AiVoiceAgentAutomationRepository.claim`,
  `InboundRouteService.releaseReceptionist`, `voiceAgentAutomationsEnabled`

### AGENT-019 — A reminder call is a durable execution, re-checked before it dials

A `MeetingReminderPolicy` (one per calendar) plans one `MeetingReminderExecution`
per meeting and offset, keyed `meeting + schedule version + policy + policy
version + offset + attempt`. Planning is idempotent. Except for the explicitly
configured four-hour pilot policy below, it never plans an offset already in the past, and pulls a call that would ring outside the calling
window _earlier_ — to half an hour before the window closed, never before it
opened, so a late tick, a retry or a deferral still lands inside it — never
later. An offset that already had a call for the same meeting version is not
planned again, and a meeting whose lead already answered gets none.
New offsets must be at least 15 minutes. The planner reserves five extra minutes
before that hard cutoff (including existing shorter policies), then applies the
calling window. Policy planning and previews page through all upcoming meetings;
a repository page limit must not silently limit the meetings covered.

The worker claims due executions with `FOR UPDATE SKIP LOCKED` under a lease and
re-checks right before the dial: the meeting still on, at the same version,
unanswered and at least 15 minutes away; the policy enabled at the same version;
the agent active; now inside the window — a tick that runs late after downtime
skips rather than rings at night; nobody already on a call with the lead. It
dials through `VoiceAgentCallService.startCall`, every AGENT-004 gate included,
under a key persisted on `AiVoiceAgentCall.idempotencyKey` before the leg
exists. A reclaimed execution whose last try may have placed a leg is linked to
that leg and never dialed again; only a failure before placement is retried, a
bounded number of times, inside the window. Recording the link once `startCall`
has returned is not part of the dial: if that write fails, the execution is not
closed as rejected or unplaced but stays claimed under its dial key, and the
worker that reclaims it when the lease runs out links the call. Until then the
call's attendance and handoff tools find no meeting for it. A dial counts as
unplaced only when the provider refused it (`VoiceAgentCallRefusedError`); a
timeout, a dropped connection or a 5xx may have rung the lead and is
reconciled, never redialed.
Moving or cancelling the meeting, or pausing or changing the policy, withdraws
what was planned.

Every claim has a token: reclaiming replaces it, and all worker writes compare
it. A dial reservation survives lease expiry with the same attempt number and
idempotency key; only a proven unplaced retry clears it. The final authorization
runs after provider preparation, with a fresh clock, and serializes with meeting
and policy changes in the database. That authorization is the dispatch commit
point: changes committed earlier prevent dispatch; a request already dispatched
cannot be recalled by changing a meeting. The overlap check includes ordinary
inbound and outbound calls in the same workspace, excluding the pending call
being prepared.

For an explicitly configured 240-minute policy, a newly planned close meeting
may receive a reminder at the next authorized window if at least 20 minutes
remain — also when pulling the reminder earlier would land before it was planned.
One unanswered first attempt may receive one more attempt at least 60 minutes
after the first call (its end, else its dispatch or call row; a row with none of
them gets no retry), still inside the window and at least 20 minutes before the
meeting. Both bind the current meeting and policy versions. A contact/workspace
row lock coordinates reminder and objective callback dispatch, with at most two
automatic calls per calendar-local day — the day of the meeting's calendar, or of
the workspace's default calendar for a meeting without one; the reservation reads
only the dispatching workspace's own rows (a personal one by its owner,
`workspaceOwnershipSql`). A stored agreed callback, and a person's "Confirm now",
can exceed the daily cap, never the active-call reservation. Technical retries
proved unplaced clear the dispatch marker and reuse the contact attempt; a
committed try the provider refused before any leg existed (its call `failed`,
with no leg) uses none of the day's calls. Defaults and broad policy setup remain
rollout work; no workspace — organization or personal — is automatically opted in.

- **Source of truth:** `ReminderService.planMeetingCalls` / `planPolicyCalls`,
  `planReminderCallAt`, `MeetingReminderCallService`,
  `MeetingReminderExecutionRepository.claimDue`
- **Risk if violated:** a lead called twice, at night, or about a time that
  moved

### AGENT-020 — Definitive meeting actions owe durable, independently tracked receipts

Bookings, confirmations, moves, linked replacements, explicit cancellations,
declines without rescheduling, and agreed specialist callbacks commit their
`MeetingEmailDelivery` obligations with the action. An intermediate attendance
decline owes no final rejection email. A callback receipt is progress, not success.

The scheduling automation's `receiptRecipients` setting adopts either `legacy`
or `contact_responsible`. Existing workspaces without that setting preserve their
lead/member/creator and admin recipient policy. New scheduling setups default to
contact and responsible member, and changing an existing preference requires an
administrator (in a personal workspace, its owner). Under the adopted policy each audience has a separate durable
row keyed by action and audience, with reply-to the responsible member. The
member's receipt never waits for the contact's address. A late usable address
requeues only the still-valid outstanding audience and never resends to recipients
already accepted. Legacy rows keep their existing behavior; new legacy-policy
actions have an outstanding contact-only row for late addresses.

Recipients are resolved from current workspace membership
(`OrganizationRepository.isWorkspaceMember`): in a personal workspace its only
member is the owner, who receives the responsible person's copy, and there are
no admins to copy. Missing contact email is `needs_email`; a missing responsible
member is `needs_member`. Business success
is independent of delivery. The receipt uses the action's effective language and
contains no internal notes, technical failure, transcript or recording. New
outcomes start their own thread, preventing exposure of older internal messages.
A superseded version, withdrawn agreed callback or obsolete result is not sent.
An agreed callback's receipt is about the callback, not the meeting version: a
cancellation that keeps rescheduling leaves it to go out. A person cannot move an
agreed callback that has a receipt (only a call can record a new one); it is
cancelled and scheduled again. A late contact-only row is withdrawn once the team
receipt it waits for has failed or been cancelled.

Claims are token-fenced. Before the first send, the worker verifies the answer
under the meeting lock and persists the exact request and first-attempt time.
Retries use that immutable request within the provider's idempotency lifetime,
with a five-minute margin. An expired window, missing recovery metadata or changed
recipients after an uncertain send requires reconciliation, never a blind resend.
Requeueing cannot reset that lifetime. Acceptance is persisted before Message-ID
backfill. The email adapter is injected through `EMAIL_PROVIDER` and owns the
provider's deduplication lifetime.

- **Source of truth:** `MeetingEmailService`, `MeetingEmailDeliveryRepository`,
  `EmailInterface.send`

### AGENT-021 — One agent continues another's call only through a handoff the workspace authorized

When the person on a reminder call cannot attend and agrees to look for another
time, the reminders agent can hand **the same call** to the workspace's
scheduling agent — the organization's, or a personal owner's own. It is the pilot's first delivery of
[PLAN_ORGANIZATION_AI_FOLLOWUP](../product/PLAN_ORGANIZATION_AI_FOLLOWUP.md):
the call ends with an authoritative stored result. Stage 3 adds explicit
cancellation and a linked replacement for an open request after its original
meeting passed or was validly cancelled.

- **Mechanism.** The provider switches assistants inside the conversation when
  the handing model uses its handoff tool (`VoiceAgentHandoffMode`
  `assistant_tool`); nothing outside the conversation can trigger it, and Call
  Control commands on a call an assistant runs are documented to conflict. So
  everything Ringee decides is decided in the tools on either side of it.
- **Destination.** Only the scheduling automation's agent of the same
  workspace (the organization, or the personal owner's — never another
  freelancer's, though both have no organization), switched on, active,
  provisioned and speaking the conversation's language (`resolveDestination`). It is resolved on the server
  — the reminders assistant's handoff tool names exactly that one, re-synced at
  dial time when it drifts — and re-validated before every step. A model never
  supplies it.
- **Before the handoff.** `prepare_reschedule_handoff` stores the request — call,
  contact, meeting and schedule version, calendar, responsible member, source
  and destination, reason, what the person said and preferred, effective
  language and what was already confirmed — and the source's participation, in
  one transaction. The model may hand over only after it succeeds. A
  destination that cannot take the call leaves the request recorded as
  `needs_attention`, with why.
- **Taking over.** The scheduling agent speaks with its own configured voice,
  after the reminders agent tells the person, by name, who they are being
  passed to — in the same reply as the handoff. The provider hands it the
  earlier turns as if they were its own, and the earlier call's variables, so
  its blueprint leads its prompt — the default or the owner's — with how to
  continue: those turns and that context are the other agent's, its first
  action is `get_handoff_context` (which names it and the agent it took over
  from), and it introduces itself by name. The dial path re-syncs a
  destination without that section and a source handing over with another
  voice.
- **Proof.** The destination's first authenticated tool call on the live call
  (its own secret, the provider-filled call header) completes the handoff,
  under the request's row lock: the source's participation becomes
  `handed_off` and may change nothing from then on; the destination's opens.
  Ending a participation never ends the call, and `Call.status` stays
  `CallService`'s and the status callback's.
- **Binding.** A participant's tools act on the meeting it was handed, at the
  schedule version it was handed: availability comes from the meeting's own
  calendar and length, the meeting does not block its own new time, and a
  meeting moved or cancelled during the call gets no times offered.
  `book_appointment` refuses on such a call — a second meeting beside the first
  is exactly what must not happen.
- **Moving the meeting.** Once the person says yes to a time, `move_meeting`
  moves that meeting — the model supplies the time with its offset and explicit
  `time_confirmed` consent — to
  one its calendar offers at that moment, under the workspace lock and capacity
  check a booking uses (`MeetingRepository.rescheduleIfAvailable`), only while
  its version is still the one handed and only while the request is pending.
  The time it already has is no move: nothing is written and no email is
  owed. Replay reads the action keyed by request; a human change to the same time is
  never credited to the AI. A later human edit is reported as changed, not replayed
  as current AI success. Durable maintenance repairs reminders and calendar sync. The move is a new
  schedule version (`CAL-003`) and does everything a move from the dashboard
  does: reminder calls are replanned and the external event follows it
  (`CAL-002`). It resolves the request, withdraws its callbacks, and owes one
  receipt under the workspace policy (`AGENT-020`). A callback for an open
  objective may replace a past or cancelled original once per request. The new
  meeting keeps the calendar/contact/responsible member and `replacesMeetingId`;
  the original and its time remain evidence. Competing bookings and moves use
  the same workspace lock. Offered slots, ownership, capacity, current calendar
  configuration and version are rechecked in the write transaction.
- **Failure and doubt.** The source still holding the call and scheduling a
  callback is a confirmed failure — unless the destination's first tool call
  completed the handoff first, and then no callback is promised. A call that
  ends with the handoff still prepared is `uncertain` and reconciled first —
  completed if the destination's participation exists, failed otherwise — and
  no callback is dialed while the source call may still be live. Once the call
  has ended, no participant's tool call changes anything.
- **Callbacks.** A callback agreed after a failure is assigned to the
  scheduling agent (AGENT-014) and promised only once it exists, and only
  while the request is pending and its meeting not already moved — and, for
  an objective-backed request, only for a time before its objective expires.
  The same call agreeing another time moves that callback; it never adds a
  second one. When it comes due its context is rebuilt from the request, and
  it is withdrawn if someone already moved the meeting; the original time
  passing, or the meeting being cancelled, resolves nothing. A callback or
  recovery is placed on behalf of the request's owner, and never once that
  member has left the organization: it is skipped as `owner_not_member` and a
  person decides. A personal request's owner is its workspace. A try whose call row never
  confirmed its leg is waited on, then recorded as `placement_unconfirmed` —
  never completed on a guess, never dialed again. When a call ends before the
  scheduling agent ever spoke and nothing was agreed, the request is recovered
  once by policy — at the next opening of the meeting calendar's reminder
  window, at least an hour later — as a recovery call, never presented as
  agreed. A person who chose to be called back instead of continuing on the
  call is never recovered: their callback was the automated step. Anything
  else that leaves no automated step settles the request as `needs_attention`.
  For new objective-backed requests, AGENT-022 owns the lifecycle: an answered
  call without a result retains bounded recovery; exhausted contact attempts close
  without success instead of returning a routine manual call to the salesperson.
  Offered availability alone remains progress and no longer blocks an objective.
- **History and money.** One `Call` and one `AiVoiceAgentCall` root, with
  `AiVoiceAgentCallParticipant` and `AiVoiceAgentHandoff` children in the
  call's workspace (a participation also names the call's owner; a check
  requires an organization or an owner); `agentId` keeps meaning the agent that
  placed the call. A participation is not a
  charge: the leg settles once under `call-cost:<callId>`, the AI half once
  under `ai-voice-agent-cost:<agentCallId>`. If the provider ever reports the
  agent that took over under a conversation of its own, that conversation's
  usage settles with the call, read only for it, and is not allocated per
  participant. Each record counts once, and the AI half waits (bounded) while
  that conversation's records cannot yet be read on their own.
- **Language.** The reminders agent speaks its configured voice language — it
  does not pick the contact's language from earlier calls; the request
  carries the language, or the one the person asked to switch to. The
  scheduling agent takes the call over only when its own voice speaks that
  language. Callback context and receipts retain the request's effective language,
  preferences, original meeting and failure reason.

- **Source of truth:** `VoiceAgentHandoffService`,
  `AiVoiceAgentHandoffRepository`, `VoiceAgentToolService`
  (`prepareRescheduleHandoff`, `scheduleRescheduleCallback`,
  `getHandoffContext`, `moveMeeting`), `MeetingService.moveForAgent`,
  `CallbackService.processDueCallbacks`,
  `AppointmentBookingBlueprint.buildLeadingInstructions`,
  `VoiceAgentService.ensureToolEndpoints`
- **Risk if violated:** a model hands a call to an agent nobody authorized,
  two agents act on one meeting, a person is called twice, or a request is
  dropped because the meeting's time passed

### AGENT-022 — Automatic follow-up owns an objective across calls

`PendingActionService` / `PendingActionRepository` own durable objectives through
an optional child of the existing pending action, behind the automation pilot.
A new Step 0 handoff creates that child and its initial evidence in the same
transaction, once per workspace/source/version. Stage 2 also accepts newly saved
human canonical outcomes under an explicit enrollment policy authorized by an
administrator — or, in a personal workspace, its owner — and the pilot. A
personal objective lives in its owner's workspace: `PendingAction` with
`organizationId` null and context `personal`, a source key prefixed
`personal:<owner>` (organizations keep the bare organization id), and every
dispatch fence read in that scope. A personal workspace outside the pilot saves
outcomes exactly as before, with no follow-up path. Outcome, semantic source revision, objective and first step
commit together. Interested enrolls booking only by policy; informational
commitments remain honestly blocked. No-answer/voicemail and AI-origin outcomes
do not enroll. Historical recommendations and unchanged old outcomes stay manual.

- Human booking objectives require no meeting or handoff. Only a successful
  authorized reservation bound to the exact dispatched callback, source revision,
  objective and calendar resolves them; unrelated bookings and call completion
  prove nothing. Corrections fence uncommitted dispatch and stale booking tools.
- A callback is a step, not success. Rescheduling resolves only from an authorized
  newer stored meeting at a different time, checked again under its row lock.
  A linked replacement or authorized tool action resolves with its stable action
  ID. Offered availability remains recoverable progress; an agreed callback is
  retained. The original time passing or its cancellation alone resolves nothing. A request whose objective
  cannot be enrolled is still recorded, without one. Closure explicitly records refusal,
  objective cancellation, expiry or exhausted attempts.
- Every active objective has a timed next action, an active execution or an
  explicit waiting/paused/blocked reason. Revisions fence stale writes and stable
  action keys deduplicate evidence. The existing callback tick reconciles it;
  there is no second scheduler.
- Objective counters survive callback creation, retries and specialist changes.
  New objectives allow three dispatched contact steps, two policy recoveries and
  seven days; existing persisted limits are unchanged. Unpromised follow-up and
  no-answer recovery wait at least a day; an interrupted conversation waits at
  least an hour, all in the authorized window. Proven-unplaced retries reuse the step's contact-attempt count.
  Uncertain placement must reconcile the original execution, never redial.
- Pause, takeover, close and resolve lock the same objective as final dispatch.
  They withdraw uncommitted steps; a committed call may finish and settle.
  Resume revalidates the case and its original meeting, including an original
  eligible for replacement; offered slots do not require human escalation.
  Human booking retains a still-future agreed callback; otherwise resume selects
  a policy window at least an hour ahead. Manual takeover requires explicit
  `return_automatic`.
- Configuring administrator, commercial owner and executing agent are distinct;
  in a personal workspace both human roles are its owner, who reads and
  controls every objective of it. Members can see their own objectives without
  gaining colleagues' call data.
  Existing call/AI debit keys settle each linked call once; transitions are free
  and unknown costs stay null.

**Source of truth:** [FOLLOW_UP.md](FOLLOW_UP.md), `PendingActionService`,
`PendingActionRepository`, `CallbackTaskRepository.commitFollowUpDispatch`.

**Risk if violated:** duplicate calls, silent loss of follow-up, false success,
colleague data disclosure or automatic work returning as a manual call.

---

## Onboarding & lifecycle (`LIFE`)

### LIFE-001 — A Ringee user row is created by the Clerk webhook, repaired on first request

`ClerkAuthGuard.resolveRingeeUser` handles the race where Clerk redirects before
the `user.created` webhook lands, and de-duplicates concurrent syncs.

### LIFE-002 — The Clerk auth cache is optional; credential registries fail closed

Clerk authentication cache failures fall back to Postgres and Clerk with a
warning; dashboard authentication stays available. This availability rule does
not apply to authoritative credential registries: Attio's active-token record
must exist and match the token's issuance id. A missing record or unavailable
registry refuses the integration request; regenerate the token after state loss.
This deliberately narrows the old blanket Redis rule so cache loss cannot
resurrect revoked integration tokens.

### LIFE-003 — Soft-deleted rows stay queryable but are excluded from normal reads

`deletedAt` on contacts, tags, caller IDs and call sessions.

### LIFE-004 — A demo request gets an account on its own only when its profile verifies itself

Sign-up is closed; `/request-demo` is the way in. Every request is reviewed
while its visitor waits on the form, inside the API request that sends it
(`DemoRequestService.createRequest`): automatic checks first, then an AI
verdict. The account is created automatically only when **all** of these hold:

- the email is not at a personal or temporary provider — the maintained lists
  of `free-email-domains` and `disposable-email-domains-js`, checked against
  the domain and the domain it is registered under — and its domain receives
  email;
- the company website is a public address, not a social profile nor a mailbox
  provider's own site, answers, and shares the email's registrable domain
  under the Public Suffix List (also after its redirects);
- the phone number is valid;
- the AI review approves: a real person's name, an operating business that
  fits the domain, and nothing pointing to a use the Terms prohibit.

A failed check can never be overridden by the AI. The AI reads text the
requester wrote and their website, so it is told that all of it is untrusted,
and the checks are what make an automatic account safe: what opens it goes to a
mailbox at the company's own live website.

**The review never signs anybody in.** Anyone can type somebody else's email
and company, so an approved request is only told that its account exists. The
session is opened by Clerk with a 6-digit code emailed to that address, typed
on the same page, and the visitor lands on the Call page. The form is answered
with one of these:

- `account_created` — once the credentials email was accepted. Until then a
  retry replaces the password and ends the login's sessions, so the account is
  not offered yet.
- `needs_info` — each problem on the field it concerns, to correct and send
  again. The same list is emailed once, and the team takes over from the reply;
  a correction is answered on the form only.
- `pending` — the answer comes by email, and only then does the requester get
  the "we are reviewing it" confirmation.

An email is reviewed once an hour, plus four corrections while its last request
is missing something; the look and the insert hold a lock on the email
(`createIfAdmitted`), and a repeat gets the first one's answer. A client address
may send thirty requests an hour (`DemoRequestRateLimitGuard`), and an API
instance, which is also answering calls, runs three reviews at a time.

The workflow (`reviewDemoRequestWorkflow`) is the way back from a failure. It
takes at once a review that could not finish: the AI or the email provider down,
a fourth one at a time. It also looks at every request again three hours after it
arrived (`revisitDemoRequest`), because an API that stops in the middle of a
review runs no handler: a finished request needs nothing, and one cut short
resumes from its state. Two reviews of one request must never overlap, as both
would reach for the same login. In the worker they cannot: a request has a single
run, left waiting those three hours and brought forward when a review is handed
over. Against the API, three hours are past any review still running there.

A request automation cannot finish — the AI unavailable with no check failing,
an email that already has a login, retries exhausted, the workflow unable to
start — becomes `manual_review` and the team is emailed why. That alert is
recorded apart from the hand-over (`teamNotifiedAt`) and retried until the email
provider accepts it.

- **States:** `received → approved → account_created`,
  `received → needs_info`, and `manual_review` from any state whose outcome
  has not reached the requester. Every move is a compare-and-set, and the
  outcome is delivered once (`notifiedAt`), so a retry resumes rather than
  repeats. A correction is a new request, never the old one reopened.
- Requests stored before 2026-10-10 are `manual_review`.
- **Source of truth:** `packages/services/src/services/demo-requests/`
  (`DemoRequestService`, `DemoRequestReviewService`, `profile-checks.ts`, and
  their specs), `DemoRequestRepository`; the form and the code in
  `apps/frontend/src/features/marketing/landing-v2/` (`request-access.tsx`,
  `confirm-email.tsx`)
- **Risk if violated:** accounts — and the first-list gift (`BILL-022`) —
  handed to identities nobody verified; or a requester never told anything.

### LIFE-005 — A login Ringee creates has a generated password, emailed once and stored nowhere

`AccountProvisioningService` creates the Clerk user — from the backoffice
(first name, last name, email) or for an approved demo request — with a
16-character password from a cryptographic source, and emails it to the person
with `edison@getringee.com` in cc. The backoffice sees the password only when
that email could not be sent, so it can be handed over by hand.

Phone verification at first sign-in (`phoneRequired`) still applies to a login
made from the backoffice. One made for an approved demo request has not owed it
since 2026-12-28: only the company's own mailbox opens that account. The waiver
is written in the login's private metadata and read once, by whichever path
creates the Ringee user (`LIFE-001`); from then on the requirement is staff's to
change.

- A demo request's login is made at most once: the request records
  `clerkUserId`, and the Clerk user carries `provisionedBy` / `demoRequestId`
  in its private metadata, so a retry finds it and gives it a new password —
  the earlier one never reached anybody. A login the email already had is
  never modified.
- Creating an account from the backoffice for an email with an open demo
  request closes that request (`account_created`, notified) and the email
  thanks them for it. Staff own handing that login over from then on, so the
  review never resets its password — even when the email failed.
- **Source of truth:** `packages/services/src/services/accounts/` (+ spec),
  `ClerkUserRepository.createUser`
- **Risk if violated:** a password readable from the database or the logs; a
  second login, or a reset password, on somebody's existing account.

### AGENT-023 — Automatic follow-up is adopted explicitly, once per workspace and version

The shared review (Stage 4C) is the same for a personal workspace and an
organization. Opening it never creates, provisions or plans anything; saving it
is "configuration saved"; only **Activate automatic follow-up** — by the
personal owner or an organization administrator, re-checked on the server —
authorizes Ringee to call. One `FollowUpActivation` row per workspace key
(`personal:<owner>` / `organization:<id>`) and onboarding version, written under
the workspace lock and compared on `revision`; a retried adoption with the same
request key returns what it adopted.

- New reminder policies default to 240 minutes; existing offsets, windows,
  pauses, recipients and opt-outs win over the proposal.
- A policy created by adoption covers bookings made from adoption on, plus
  meetings explicitly included; it never reaches an older meeting by accident,
  also not after a move or a resume. Pre-existing policies keep their coverage.
- A capability switched off in the review, or a trigger removed in the rail, is
  a durable opt-out that later proposals and reconciliations respect.
- The screen claims a scheduled confirmation only when an execution exists for
  the meeting's current version.
- Insufficient balance is "configuration saved, add credit", never "ready".
- **Source of truth:** `VoiceAgentAutomationService` (`followUpReview`,
  `saveFollowUpConfiguration`, `adoptFollowUp`), `follow-up-activation.ts`,
  `FollowUpActivationRepository`, `policyCoversMeeting`.
- **Risk if violated:** Ringee calls contacts nobody authorized it to call, or
  confirms meetings booked before the person chose to cover them.

### AGENT-024 — An agent sounds like a person, and never claims to be one

Every agent's prompt carries Ringee's delivery section,
`VOICE_AGENT_DELIVERY_INSTRUCTIONS`, composed after the owner's prompt whether
or not it was customized: short turns, varied acknowledgements, a short line
before a lookup instead of dead air, and words written to be heard. Where the
owner's prompt asks for another tone or length, the owner wins (AGENT-001: the
user owns copy).

The section's last rule is the exception and cannot be overridden: the agent
never claims to be a human, and when someone asks whether they are talking to a
person or a machine it says plainly that it is an AI assistant. It does not have
to announce it unprompted; it may not deny it. Calls started from the directory
endpoint do announce it (AGENT-027).

An outbound assistant whose stored prompt lacks the exact current section is
drift: `ensureToolEndpoints` re-syncs it before the next dial, so a change to
the section reaches every agent without anyone saving it. An inbound
receptionist composes its prompt for each call and gets it at once.

- **Source of truth:** `voice-agent-conversation.ts`
  (`VOICE_AGENT_DELIVERY_INSTRUCTIONS`, `composeVoiceAgentInstructions`),
  `VoiceAgentService.ensureToolEndpoints`
- **Risk if violated:** an agent tells someone who sincerely asked that it is a
  person; or agents that answer in paragraphs and go silent mid-call, which is
  what makes a call sound like a robot whatever the voice.

### AGENT-027 — A call that promises to announce an AI does, or is not placed

A surface can require that the person called hears, in the greeting, that an AI
is calling for the company and that the call is recorded (`introduceAsAi`, set by
the directory endpoint, `MCP-011`). Ringee gives that one call its own `agent_name`: "Sofia, an
AI assistant on a recorded line", in the agent's language. The agent, its
greeting and every other call it makes are untouched.

It works because the greeting names the agent and the company, so that is checked
against the assistant the provider holds, when the call starts and again before a
queued one is dialed. A greeting without `{{agent_name}}` and `{{company_name}}`,
one the model writes itself, or one that cannot be read means the call is not
placed. The value is stored with
the call's variables, where a client cannot write it, and is what tells an
introduced call from the rest.

- **Source of truth:** `voice-agent-introduction.ts`,
  `VoiceAgentCallService.startCallForClient`
- **Risk if violated:** a public promise about how people are told that they talk
  to an AI is false for some calls

## Product analytics (`OBS`)

### OBS-001 — Analytics never touches a business operation

Facts are recorded after the write they describe committed (or projected from
durable evidence), shipped by the orchestrator drain, and every analytics or
error-tracking call swallows its own failures. Without a configured project
nothing is stored or sent. A provider outage leaves facts pending, retried with
backoff, then `failed` for reconciliation — never a failed call, booking,
activation or charge.

- **Source of truth:** `ProductAnalyticsService`, `journey-exceptions.ts`.

### OBS-002 — One fact per evidence key, with its original time

The outbox key is `<event>:<evidence key>` and the provider UUID derives from it,
so a retried producer, a re-projection or a resend is the same event. A business
action that also resolves an objective counts once (its action id). Grants are
never purchases; a paid top-up comes only from the completed ledger row.

A connected call is a fact only once its outcome had time to be saved: it waits
30 minutes and is judged again by `CALL-012` before it leaves, so a mailbox the
agent marks in that time never counts as a conversation.

### OBS-003 — Workspace identity, human and machine actors kept apart

The human distinct id is the internal user id on client and server; the group is
the effective workspace (`workspaceKeyOf`), carried on every scoped event. AI and
system facts use technical ids and never count as human activity or acquisition.
A key is correlation only, never authorization.

A person stays identified in their browser until they sign out or somebody else
signs in; a page load never ends their session. Somebody without an account is a
visitor: their access request is filed under the id their browser reports with, or
one of its own, and the account it opens takes that identity over. Nothing but a
visitor's identity may be merged into a user, because a merge cannot be undone.

- **Source of truth:** `isVisitorIdentity` (`event-contract.ts`),
  `ProductAnalyticsService`, `lib/analytics/posthog.ts`, `AnalyticsSignOut`
- **Risk if violated:** two customers become one in every report, or one person's
  way from a visit to a payment is counted as several people's.

### OBS-004 — Only allowlisted, sanitized data leaves Ringee

Per-event property allowlists on both sides; URLs, messages, causes and stacks
are sanitized before export, in every property that holds an address, the
provider's own included. Contact data, meeting titles, notes, transcripts,
recordings, credentials and sensitive URLs are never captured. Session replay,
surveys and flags stay off until their own review (ANALYTICS.md).

### AGENT-025 — Qualification scores are backend decisions tied to immutable call rules

Lead Qualification agents are organization-admin configured. Each call pins its
configuration and analysis version before placement. AI supplies evidence-backed
answers and semantic evaluations, never a final score. Unknown answers remain
unknown; unanswered calls do not become Cold. Final extraction never overwrites
a live confirmation or applies a different configuration version to it.

Results and an idempotent action journal commit together. Do-not-contact requests
persist through the canonical suppression ledger and override automatic actions.
Callbacks reuse the existing claimed queue, source uniqueness, dial keys and
per-contact dispatch fence; an automatic follow-up does not recursively enroll
another policy follow-up. Manual classification overrides are audited and do not
replay actions. Browser tests and scoring previews cannot mutate production data.

Source: `voice-agents/qualification/`, `LeadQualificationBlueprint`,
`AiVoiceAgentCallRepository`, `CallbackService`, `QualificationCampaignService`.
Details: [LEAD_QUALIFICATION.md](LEAD_QUALIFICATION.md).

### AGENT-026 — An outbound agent call asks whether a machine answered, and a machine is never a conversation

Every outbound AI voice agent call asks the provider for answering-machine
detection while the deployment switch `AI_VOICE_AGENT_AMD_ENABLED` is on and the
agent has it on (`AiVoiceAgent.amdEnabled` — on by default, for agents created
before it existed too). A receptionist never does: it places no calls, and
inbound calls are untouched. Whether a call asks, and in which mode, is pinned on
the agent call before the leg is placed (`AiVoiceAgentCall.amdMode`), in the one
dial path every surface shares (AGENT-004) — so the dashboard, the public API,
n8n, MCP and the CLI get it without anything in their requests, and the verdict
and its charge are judged against what the call actually asked for.

- Detection runs in the background (`AsyncAmd`), so the assistant greets whoever
  answers without making a person wait. The provider's assistant acts on the
  verdict itself, through its own voicemail setting
  (`telephony_settings.voicemail_detection`): end the call, leave the owner's
  message (fixed text, never generated), or carry on. Ringee writes that setting
  with the assistant, and re-syncs an assistant that does not hold the expected
  one before its next dial, like any other drift (`ensureToolEndpoints`) — an
  assistant that reports no telephony settings at all included. A call whose
  assistant could not be verified or re-synced is placed without detection, as
  calls were before it existed, and nothing is charged for it.
- The verdict reaches Ringee on the call's own token-authenticated status
  route. The first verdict stands — a replayed or contradicting callback changes
  nothing — and a verdict for a call that did not ask is not stored.
- A machine or a fax is never a conversation with a person. The call is reported
  as `no_answer`, the outcome agent calls already report a voicemail with, so
  integrations see no new value; that keeps it out of answered counts (CALL-012)
  and lead qualification (AGENT-025). Qualification also reads the verdict
  itself, and holds the result of a call that asked for detection until its
  verdict arrives, within the grace it already gives a missing answer, so a
  late machine verdict still finds the result open. The analysis that arrives
  minutes later cannot turn the call into anything else: its outcome writes
  never land on a call whose verdict is a machine or a fax, even one recorded
  while it ran. A meeting or callback a tool really created still outranks the
  verdict (AGENT-006), and so does a meeting action a tool recorded on the call
  (AGENT-017). Both are conditions of the outcome writes themselves, so a
  booking that lands between the verdict's read and its write stands too.
  `human` and `unknown` change nothing: an inconclusive detection is treated as
  a person.
- The switch is the rollback: off, every call is placed exactly as before, no
  assistant is re-synced for it, and nothing new is charged; a detection that
  already ran is still charged (BILL-023).

- **Source of truth:** `voice-agents/voice-agent-machine-detection.ts`,
  `VoiceAgentCallService.placeLeg`, `VoiceAgentResultService.applyMachineDetection`,
  `VoiceAgentService.ensureToolEndpoints`, `telnyx.voice-agent.mapper.ts`
  (+ `voice-agent-machine-detection.spec.ts`)
- **Risk if violated:** agents holding conversations with voicemail boxes at
  full cost; voicemails counted as answered calls, qualified leads or
  confirmations; a person cut off on an inconclusive guess
