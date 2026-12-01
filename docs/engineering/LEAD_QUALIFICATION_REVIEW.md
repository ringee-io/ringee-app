# Lead Qualification implementation review

Reviewed on 2026-11-30. Implementation details and rollout order are in
[LEAD_QUALIFICATION.md](LEAD_QUALIFICATION.md); public contracts are in the
[developer guide](../developer/LEAD_QUALIFICATION_API.md).

## Architecture and compatibility

The feature extends the existing blueprint registry and provider adapter.
Shared settings continue to own voice, language, knowledge sources, calendars,
caller numbers and meeting duration. Calls use the existing credit, concurrency,
dispatch and consent gates. Campaigns retain their lead queue and retry engine;
follow-ups retain the claimed callback queue. No runtime dependency was added.

Schema changes are additive. Existing agent types, call outcomes, result fields,
tool names and webhook envelopes retain their contracts. Qualification fields
are nullable on historical calls. The new type is outbound: inbound routing and
transfers remain subject to the existing receptionist-only infrastructure.

## Security and reliability checks

| Boundary                       | Implementation and verification                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Workspace isolation            | Authenticated ownership contexts scope configuration, calls, contacts, result lists, analytics and overrides. Member reads are restricted to their own calls. Linked resources and meeting recipients are reauthorized. Tests cover foreign-workspace tools, writes, reads, overrides and campaign call correlations.                                                          |
| Configuration authority        | Organization administrators configure agents and campaign automation. Production actions, meetings and callback placement recheck current administrator/member authority. Client identity fields are not authorization claims.                                                                                                                                                 |
| Prompt and tool safety         | The leading conversation protocol separates organization rules from untrusted prospect, contact, history and retrieved data. Provider tools use the existing agent-secret/control-header authorization, derive call identity, and accept stable question IDs. Typed extraction has bounded sizes and explicit evidence requirements; final scoring never comes from the model. |
| Version consistency            | Each call pins the rules, administrator and insight IDs before placement. Analysis carries a fixed version. Mismatched extraction cannot replace the call's answers. Confirmed live conversation answers survive final reconciliation.                                                                                                                                         |
| Unknown and technical outcomes | Unknown or ambiguous values remain unknown. Wrong-number, voicemail, failed and unanswered calls cannot become Cold from missing answers. Technical outcomes are applied before qualification.                                                                                                                                                                                 |
| DNC                            | Prospect suppression commits through the canonical DNC ledger with its qualification change. Suppression precedes enrollment/follow-up. Configured suppression requires current authority and a matching classification claim. Meeting booking, callback dispatch and campaign placement recheck suppression.                                                                  |
| Live and final writes          | A scoped row lock serializes live answers, finalization and overrides. Final result and unique action journal rows commit together. Concurrent PostgreSQL tests demonstrate one finalization and one journal entry per action.                                                                                                                                                 |
| Meetings                       | Existing protected booking prevents duplicate meetings. Qualification eligibility includes score, required answers, recipient membership and notice. A locked qualification version fence rejects a concurrent result/DNC change. A saved meeting ID is required before reporting a booking.                                                                                   |
| Follow-ups                     | A unique source-call key prevents duplicate callbacks. Existing leases, dial keys, uncertain-placement reconciliation and contact dispatch caps remain authoritative. Policy follow-ups cannot recursively create another automatic chain. Recovery accepts an overdue policy action; an agreed time must be in the future. Follow-up status comes from a saved callback.      |
| Campaign calls                 | Atomic lead claims and one pending qualification attempt per campaign precede placement. A stable attempt key is saved before provider I/O. Current campaign status, schedules, consent, contact number, DNC and administrator authority are rechecked at placement. Tests prove uncertain replies do not create a second call.                                                |
| Action retries                 | Classification-fenced journal claims precede side effects. Tags, lists, campaign enrollment and contact-field fills reuse idempotent owners. An uncertain sales notification becomes `review_required`. Completed action audit state survives later classification changes.                                                                                                    |
| Contact integrity              | Only confirmed conversation answers fill compatible empty custom fields. Atomic writes preserve existing values, including zero and false. Manual classification changes append actor, time, previous value and reason; they do not replay automation.                                                                                                                         |
| Webhooks                       | Result persistence precedes completed/qualified/disqualified event insertion. The signed subscription-filtered outbox owns delivery and deduplication. Queue failures remain visible to the durable producer. Overrides use revision-specific updated-event keys.                                                                                                              |
| Testing mode                   | Scoring and browser conversations without a stored telephony call cannot create meetings, callbacks or contact mutations. Browser verification used the actual builder and backend scorer, with every request restricted to the disposable scoring endpoint.                                                                                                                   |

The security review included configuration validation, request/model IDs,
authorization, SQL scope, JSON/text handling, field mapping, calendar booking,
callback/campaign commit boundaries, retry behavior and outbound event delivery.
There are no new customer-selected URL fetches or HTML rendering paths.

## Migration review

`20261130170000_lead_qualification.sql` adds the agent/event enum values,
qualification configuration/results, a unique durable action journal, campaign
attempt correlation and a unique callback source relation. It adds a database
score constraint of 0–100 and excludes external carrier numbers from
qualification campaigns. No existing enum value or column is removed.

The migration was applied to the pre-change schema in disposable local
PostgreSQL, then applied again successfully. A Prisma migration diff from that
database to the final schema was empty. Fourteen real PostgreSQL tests passed,
including concurrent updates/finalization, DNC rollback, preserved custom fields,
booking fences, campaign attempt settlement, batch pagination and callback uniqueness.

This migration must be applied manually before deploying the API and worker.
No application startup or deployment workflow applies it.

## Review tooling and validation

| Check             | Result                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Services          | 1,969 tests passed                                                                                                           |
| Platform          | 753 tests passed; 40 existing opt-in tests skipped                                                                           |
| Database          | 64 repository/unit tests and the migration-source test passed; qualification PostgreSQL suite separately passed all 14 tests |
| API/backend       | 88 tests passed, including real HTTP routing and module wiring                                                               |
| Frontend          | 73 regression tests passed, plus the browser checks below                                                                    |
| Orchestrator      | 5 module-graph tests passed                                                                                                  |
| Agent SDK         | 35 tests passed                                                                                                              |
| n8n               | 501 tests passed; lint, type check, build, pack and scanner passed                                                           |
| Type checking     | Services, database, frontend, agent SDK and CLI passed                                                                       |
| Production builds | Database, API/backend, orchestrator and frontend passed                                                                      |
| ESLint            | Zero errors; the existing 146-warning backlog remains                                                                        |
| Formatting        | Repository-wide Prettier check passed                                                                                        |

CodeRabbit completed the main feature review with zero findings. A targeted
campaign review then returned fourteen findings. Ten confirmed issues were
corrected: changed follow-up rules, authority when clearing configuration,
paused attempts, human dialer exclusion, stale outbound numbers, temporary callback
deferral, unpersisted call-start rejections, completion goals, explicit prior-lead
filters and concurrent external-number configuration. New regression tests cover
each affected flow; the database constraint is exercised by concurrent writes.

Four questions were refuted against the existing owners: the production
housekeeping activity resolves and invokes qualification campaign execution;
ambiguous placement stays nonterminal in `VoiceAgentCallService`; verified caller
IDs are admitted by the canonical outbound-number resolver; and production module
graph tests prove all callback authorization dependencies are injected. No
provider, billing, suppression or retry constraint was weakened.

The subsequent targeted review was also checked against the final code. Its
confirmed cases are covered as follows:

| Review topic                              | Disposition                                                                                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Callback creation event replay            | Existing and newly created callbacks use strict outbox insertion; replay uses the same callback ID and delivery key.                                                         |
| Callback campaign-attempt attribution     | A new leg drops the original attempt and lead IDs. Campaign retry provenance comes from the stored attempt relation rather than client metadata.                             |
| Enum validation                           | Completion and status values must be strings; coercible arrays are rejected.                                                                                                 |
| Preview dispatch mode race                | The canonical database dispatch fence rejects qualification campaigns before a browser dial instruction can be emitted.                                                      |
| Initial campaign configuration            | Qualification settings are included in the initial campaign insert.                                                                                                          |
| Terminal rejection after call persistence | A known terminal refusal exhausts the attempt even if its failed call row exists; DNC takes precedence.                                                                      |
| Current configuration authority           | Both the saved attempt actor and the administrator recorded on current settings must remain authorized before an unplaced call is prepared.                                  |
| Agreed callback time                      | Qualification agreement sources receive the same rescheduling protection as handoff agreements.                                                                              |
| Pause during provider preparation         | A proven unsent operation is retired and unbound transactionally while retaining its original campaign attempt and key. A possible live leg cannot be retired.               |
| Lead-local schedules                      | Local mode uses the prospect's clock throughout campaign admission and placement. Nonlocal mode retains campaign-clock behavior.                                             |
| Retry enrollment filters                  | A campaign's own goal retries do not reapply its enrollment status filter. An incomplete call does not erase prior qualified history for exclusions.                         |
| Retry rule ownership                      | The new retry-planning entry point requires a workspace context before reading rules. Existing assignment-checked human retry execution shares the same private calculation. |
| Test observations                         | Tests assert actual placements, cleared configuration, unknown action rejection and wrapped placement refusals.                                                              |

The remaining questions were verified against existing owners: the human poller
query excludes qualification rows and returns their saved fields; production
`startCall` wraps all failures in the typed outcome contract; the legacy due
callback query excludes non-null agent kinds while the leased queue admits them;
and unique dial-key ownership plus nonterminal placement reconciliation prevents
a losing worker from redialing a possible live leg. Real PostgreSQL tests also
cover concurrent preparation retirement and leased callback routing.

Analytics conversion counts bookings among qualified results, keeping the rate
bounded when scheduling is also permitted for another class. Only finalized
results enter conversion cohorts. Protected bookings and callback dispatch
compare the locked result snapshot as well as its timestamp, including changes
within the same millisecond. Capacity and proven unsent preparation deferrals
retain the campaign attempt and key without consuming a prospect retry. Bounded
worker scans advance and wrap, avoiding starvation behind paused work; the
PostgreSQL suite verifies pages beyond both batch limits. Billing reconciliation
runs before optional qualification sweeps. Explicit Incomplete
actions and confirmed field mappings can run after a reached conversation; an
unanswered call does not execute them.

The separate n8n review found three test-fixture issues: missing result filters,
nonpersistent configuration versions and duplicate agent IDs. All were corrected,
covered by tests and re-reviewed with zero findings.

The n8n node passes lint, type checking, all 501 tests, build, package checks and
the official community-package local security scanner. A local scan intentionally
skips published-package provenance and attested-source checks. No package was
published. All nine changed n8n files in the adjacent repository match the
validated checkout; unrelated workflow changes were preserved.

The native builder passed desktop and 390-pixel mobile browser checks for
question creation/deletion/reordering, real backend scoring, missing answers,
meeting eligibility, action previews, post-call previews and editable
classifications. No page errors or horizontal overflow were observed, and no
production action was issued.

No real carrier call, production booking, campaign enrollment or production
database migration was performed during validation. Production rollout still
requires the manual migration and coordinated API/worker/frontend deployment;
the n8n package must be released after the server advertises its capability.
