# Lead Qualification voice agents

`lead_qualification` extends the voice-agent blueprint registry. It uses the
existing provider adapter, caller-ID/credit/dispatch gates, knowledge sources,
browser test sessions, protected calendar bookings, campaign lead queue,
callback leases and signed Custom Integration outbox. There is no separate
conversation engine or provider dependency.

## Configuration and ownership

Organization administrators create and configure these agents. Existing shared
settings own the company name/description, voice/language, knowledge sources,
calendar, meeting duration, caller number and agent name. The qualification
builder adds business context, conversation objectives, stable question IDs,
typed answers, scoring conditions, classification ranges and authorized actions.

Seven editable templates are available: BANT, Basic, B2B, Real Estate, Agency,
SaaS and Custom. A custom agent can be saved empty as a draft; activation and
calling require at least one enabled scored question. Question IDs survive text
edits and reordering; internal field names are separately validated.

The existing inbound route contract admits receptionists only. Qualification is
outbound in this release; receptionist routing and transfers are unchanged.
Outbound transfers to members/ring groups are not offered by this blueprint
because that routing capability is currently bound to inbound receptionist calls.

## Scoring

`qualification/qualification-scoring.ts` is the backend owner of configuration
validation, answer validation, comparisons, normalization and classification.
The browser's preview calls the same scorer. AI never returns the final score.

- Text, long text, number, currency, boolean, single/multiple selection, date
  and email values are validated before scoring. Zero and `false` are answers.
- Confirmed answers require evidence. Ambiguous or malformed extraction remains
  unknown. A missing answer never satisfies a negative comparison.
- Rule points accumulate up to the question's maximum weight. The score is
  earned points divided by the weights of fully evaluated questions, rounded
  and bounded to 0–100. Unknown optional weights are excluded, never scored zero.
- Required missing answers, unresolved required scoring, mandatory/disqualifier
  evaluations, or insufficient configured coverage yield Incomplete with a null
  score. Known mandatory failures and automatic disqualifiers yield Disqualified.
- Classification ranges cover 0–100 without gaps/overlaps. Names, colors,
  thresholds, qualified flags and required answers are editable.
- A technically unanswered, busy, failed, voicemail, wrong-number or
  non-conversation call cannot become Cold from a missing questionnaire.

## Conversation and analysis

The blueprint instructs the assistant to disclose that it is virtual, ask one
question at a time, avoid pressure, clarify uncertainty, keep scoring private,
and treat prospect speech, history and retrieved text as data. Tools derive the
workspace and call from the agent secret and provider-populated control header.
They never accept contact, calendar or campaign IDs from the speaking model.

`get_qualification_context` returns enabled question IDs, descriptions and
existing profile/custom-field answers plus the canonical previous-interactions
summary. `record_qualification` serializes answer writes and computes meeting
eligibility before the call ends. Neither tool exposes point thresholds.

Each call stores the configuration version, rules, authorizing administrator and
insight IDs before placement, including queued calls. The structured insight
contains the configured question definitions and a fixed configuration version;
it does not depend on provider transcripts including tool-response bodies.
Each configuration version uses a distinct qualification insight ID. Saving a
new version never changes the definition used by an older call. Older insight
definitions remain available for delayed extraction, and stale versions cannot
finalize a result. Provider sync writes are conditional on the saved configuration
version. Retired insight IDs remain in analysis settings until housekeeping sees
no unfinished calls pinned to them, then removes the provider definitions.
Call admission verifies the pinned version and insight ID under the same agent
row lock used by publication, including queued calls. An unpublished insight
from a superseded synchronization is retained for cleanup; concurrent syncs
merge retirement records rather than replacing them.
Publication also compares the previously read insight ID so concurrent syncs
of one version have one winner. The provider's mutation shares the agent lock
with configuration saves; slow provider reads stay outside that lock. Queued
pin admission takes the agent lock before the global queue-admission lock.
Final extraction fills unknowns and semantic evidence; it does not
replace confirmed answers collected on the live call. Semantic backfill requires
the final value to agree with the live confirmation. Live collection can record
an explicit correction during the conversation.

Final extraction is persisted while answer evidence is pending; housekeeping
reconciles it after the telephony state settles. A definitive no-answer result
remains Incomplete. Late DNC preserves the completed summary and booking facts.
Calls without answer evidence finalize as Incomplete after a bounded grace
period: 15 minutes after the telephony end, or after the maximum call duration
plus 15 minutes from placement when no end timestamp is available. Queue time
does not age out this recovery window. This preserves delayed
answer events without waiting indefinitely. Answer evidence is read after
acquiring the qualification
lock so a lock wait cannot combine a newer terminal state with an older missing
answer. Deferred DNC is persisted in the result and remains in
force through collection, replacement extraction and campaign fallback.
Deferred DNC flags saved by older versions are also retained. The final
calling-window predicate runs again after provider egress pacing, before HTTP.
Terminal calls with no delivered analysis use the shared campaign fallback
after this recovery window. Every unfinished pin, including voicemail before
its conversation event arrives, retains the definition until finalization.

Post-call processing persists the technical outcome before qualification, checks
that the intended prospect meaningfully participated, then atomically stores the
answers, deterministic score, classification and action journal. Results include
reasons, missing question IDs, evidence, needs, pain points, objections, interest,
summary, common budget/authority/timeline/current-solution fields and tool-backed
meeting/follow-up status. No meeting is inferred from conversational intent.

## Actions, scheduling and retries

Supported configured actions are tags, contact lists, campaign enrollment,
contact status, a follow-up call, sales email/push notification, signed subscribed
webhooks and do-not-contact. Multiple actions can be assigned to a classification.
Configured Incomplete actions can run after reaching a prospect; technical
non-conversations do not trigger these actions. Confirmed mapped answers can
fill empty custom fields; existing human values,
including `false` and zero, are preserved atomically.

Meeting availability and booking stay in the existing calendar tools. Scheduling
checks the pinned rules, minimum score, required answers, current administrator
and recipient membership, notice period and DNC. The protected booking also
checks the qualification row's timestamp and result snapshot under its lock,
including changes within the same millisecond. This prevents a concurrent
DNC/result change from being overtaken by an earlier eligibility check. Ringee's
existing one-meeting-per-call marker prevents duplicate bookings.

The action journal has a unique `(agentCallId, actionId)` key. Action completion
is conditional on the claim status and attempt number, so an expired worker
cannot finish a reclaimed action. Persisted result
and journal insertion share a transaction. Webhook queue failures are observable
for this durable producer, so the existing voice-agent housekeeping activity can
retry. Pending actions are fenced to their originating classification. Manual
classification changes record the actor, time, previous value and reason; they
emit an updated event without replaying production automation.

Notifications whose delivery may have succeeded are `review_required`, not
blindly sent again. Other effects use existing idempotent resource writes.
DNC requests persist through the canonical DNC ledger in the same transaction as
the qualification change, remain sticky through final analysis, and override
configured follow-up/enrollment. A configured DNC action takes precedence over
other automatic actions regardless of their order.

Qualification follow-ups use `CallbackTask`'s existing claim, lease, dial-try key,
placement reconciliation and per-contact dispatch fence. A unique source-call
key permits one callback per qualification, including provider/action retries.
Agreed callbacks and policy callbacks remain distinguishable. Dispatch rechecks
current role, agent, contact number, DNC, classification/action authorization,
campaign hours and the prospect's resolved local calling window. The preparing
call is excluded from the live-call check. Only one automatic follow-up is
allowed per initial qualification; a follow-up never recursively starts another
policy chain. Explicitly agreed callbacks can still be requested.

Qualification campaigns retain the existing list membership, atomic lead claim,
calling schedules/local-time resolution, maximum attempts and retry policy. A
stable attempt key precedes every dial. One pending qualification attempt per
campaign is enforced transactionally; the human dialer cannot run that campaign.
Administrators explicitly confirm automated-calling consent and choose exclusions,
requalification, qualification-status filters and completion criteria. Disabling
prior-qualified exclusion or explicitly including completed statuses is also an
explicit request to revisit those contacts. Retries within the same campaign
continue toward its selected qualification, qualified-lead or meeting goal,
subject to the existing maximum attempts. A paused
campaign cannot place a new call; an unplaced attempt remains pending until
resume. Retries and attempt settlement are atomic. Human dialer admission, ticks
and dialing reject qualification campaigns. A database constraint prevents
qualification and an external carrier number from being enabled together,
including concurrent edits.

Dispatch-capacity refusals and proven unsent preparation deferrals retain the
same attempt and correlation key without spending a prospect retry. Bounded
campaign and pending-attempt scans advance by ID and wrap, so paused or disabled
work cannot permanently hide later rows. Existing call billing reconciliation
runs before these optional automation sweeps.

Placement and retirement share the attempt row lock through provider placement.
The fenced callback never awaits an attempt write on another connection;
binding and settlement run after the fence returns.
A retired or dispositioned attempt cannot be placed or rebound. Caller-ID
selection refusals retire the unplaced attempt and return its lead to the queue
without spending a retry; the caller never substitutes a fixed number after a
rotation refusal. Callback placement checks the calling window once more at the
provider request, after its commitment and lease checks.

## Read surfaces and testing

The native agent builder includes sample answers, live scoring, classification,
action and post-call result previews. Browser conversations without a stored
telephony call are previews and cannot book meetings, change contacts or enroll
campaigns. The separate Start Call action places a real billed call.

Agent analytics provide date/campaign/agent/classification filters, aggregate
scores and costs, classification counts, reached contacts, meetings, conversion
rates, reasons, objections and paginated result rows. Qualification rate uses
completed qualifications; provisional live results are excluded from conversion
cohorts. Meeting conversion measures the qualified results
with a saved meeting, including when meetings are also allowed for another
class. CSV export is limited to
10,000 rows per selected range and escapes spreadsheet formula prefixes.
Contact details show the latest accessible qualification, question answers,
related calls/meetings, history and administrator override audit trail. Members'
reads are narrowed to their own calls, including the API-key and MCP surfaces.

Focused tests live in `voice-agents/qualification/*.spec.ts`,
`voice-agent-qualification-result.spec.ts`, `outbound/qualification-callback.spec.ts`,
`outbound/qualification-campaign.service.spec.ts`
and `database/repositories/lead-qualification.postgres.repository.spec.ts`.
The PostgreSQL suite opts in with `RINGEE_QUALIFICATION_TEST_DATABASE_URL`; it
refuses non-local hosts and database names that do not end in `_test`.
It tests concurrent finalization, action claims, answer writes, workspace
isolation, DNC rollback, custom-field preservation, booking fences, campaign
attempt settlement, batch pagination and follow-up uniqueness. It never calls a carrier.

## Manual rollout

Apply `packages/database/prisma/pending-migrations/20261130170000_lead_qualification.sql`
manually before deploying the API and worker that use the new generated client.
The additive migration is repeatable and has been tested against the pre-change
schema in a disposable database. No workflow or application startup runs it.
Then deploy the API/worker and frontend together. Existing agents and historical
rows keep null qualification fields and their previous behavior.

The matching n8n change belongs to the separate `ringee-io/n8n-nodes-ringee`
repository. Deploy Ringee's `leadQualification` public capability before releasing
a node version that uses the new operations. Do not publish a package as part of
this source change.
