# Product analytics and error tracking (Stage 4B)

PostHog measures acquisition, first value, payment and retention, and tracks the
technical failures of the journeys that lead there. Ringee stays the source of
truth for calls, meetings, credits and authorizations: PostHog is for analysis,
never for a decision. Rules: `OBS-001`..`OBS-004` in
[BUSINESS_RULES.md](BUSINESS_RULES.md). Plan: `docs/product/PLAN_ORGANIZATION_STAGE_4_POSTHOG.md`.

## Owners

| Runtime                   | Owner                                                                                                                                                                    |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Provider adapter          | `PostHogProductAnalyticsProvider` behind `PRODUCT_ANALYTICS_PROVIDER` — `packages/platform/src/analytics/` (the only `posthog-node` import)                              |
| Backend facts             | `ProductAnalyticsService` — `packages/services/src/services/analytics/`: `record` after a commit, cursor projectors over durable evidence, `drain`                       |
| Delivery                  | Temporal schedule `ringee.product-analytics-drain` (60 s) → `ProductAnalyticsService.tick`                                                                               |
| Backend error tracking    | `ProductAnalyticsService.captureException`; services reach it through `captureJourneyException` (`analytics/journey-exceptions.ts`)                                      |
| Browser events            | `useAnalytics` (`packages/frontend-shared/src/hooks/use.analytics.ts`) → `lib/analytics/posthog.ts`; the only `posthog-js` import                                        |
| Browser identity          | `useAnalyticsIdentity`, mounted once in `AppMainSidebar`, from `GET /api/analytics/identity`; `AnalyticsSignOut`, in `ClerkAppProvider`, ends it                         |
| Pageviews (Web Analytics) | `PostHogPageviews` in the root layout — the only place `$pageview` is captured                                                                                           |
| Uncaught browser errors   | Sentry (`instrumentation-client.ts`, `global-error.tsx`) — unchanged. PostHog exception autocapture is off, so the same exception is never reported twice inside PostHog |

## Configuration

| Variable                                                       | Where       | Meaning                                                                                                                                                |
| -------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POSTHOG_PROJECT_TOKEN`                                        | API, worker | Project token (`phc_…`), an ingestion key. Unset → nothing is recorded or sent (the default).                                                          |
| `POSTHOG_HOST`                                                 | API, worker | Ingestion host of the project's region (`https://us.i.posthog.com` or `https://eu.i.posthog.com`). An invalid value disables analytics, never the API. |
| `POSTHOG_ENABLED`                                              | API, worker | `false` is the server kill switch, token or not.                                                                                                       |
| `POSTHOG_ERROR_TRACKING_ENABLED`                               | API, worker | `false` switches off exception capture alone.                                                                                                          |
| `RINGEE_ENVIRONMENT`, `RINGEE_RELEASE`                         | API, worker | Tags on every fact and exception (`production` / `staging`, the deployed commit).                                                                      |
| `NEXT_PUBLIC_POSTHOG_KEY`                                      | Frontend    | The same project token. Unset → the browser loads nothing.                                                                                             |
| `NEXT_PUBLIC_POSTHOG_HOST`                                     | Frontend    | Same region as the server.                                                                                                                             |
| `NEXT_PUBLIC_RINGEE_ENVIRONMENT`, `NEXT_PUBLIC_RINGEE_RELEASE` | Frontend    | Tags; fall back to Vercel's `VERCEL_ENV` / `VERCEL_GIT_COMMIT_SHA` when exposed.                                                                       |

No personal or management API key is used anywhere in the product. Dashboards,
cohorts and experiments are created in the PostHog UI (or with a personal key
kept outside the repository, never in a Ringee runtime).

**Project and region (to decide at provisioning):** one project per environment
(production, staging) so test data never mixes with real funnels; the US or EU
region must match the data-residency answer given to customers. Turn on Group
Analytics with group type `workspace` before the first event — events sent
before the group type exists are not re-grouped.

**Grant and usage:** the startup credit funds Ringee's own analytics; customer
billing is unchanged (Ringee credits, BILLING.md). Confirm the grant's start,
expiry and covered products in the PostHog billing page before budgeting, set
per-product billing limits and the usage alerts, and review the weekly
projection. Group Analytics bills on every identified event of the project.
Limits can stop ingestion: Ringee keeps working, and the outbox marks undelivered
facts `failed` after its retries, for reconciliation.

**Source maps and releases:** releases are tagged on every fact and exception
(`release_version`). Backend stacks are readable as compiled. Browser source maps
are uploaded to Sentry by the existing `withSentryConfig`; uploading them to
PostHog needs the PostHog CLI in the frontend build with a personal key held by
the build system — a provisioning step, not wired here.

## Identity and groups

- Human distinct id: the internal Ringee user UUID, on both client and server.
  The browser identifies with it after sign-in (`posthog.identify`), which links
  the anonymous acquisition visits of that browser.
- **The person outlives the page.** They stay identified in that browser until
  nobody is signed in (`AnalyticsSignOut`, mounted with every Clerk provider) or
  somebody else is. Never call `posthog.reset()` for any other reason: it also
  ends the session, and doing it on every load counted each reload as a visit.
- Group `workspace`: `personal:<ownerId>` or `organization:<organizationId>`
  (`workspaceKeyOf`, disjoint key spaces). Every scoped event carries
  `workspace_key` and `workspace_type`, also after a workspace switch. Anonymous
  visits have no group — none is invented.
- **The workspace is the page's.** A dashboard page asks the API for it, and
  what it captures until the answer waits: at most 10 s, and no longer than the
  page itself. Each event keeps the time it happened. The group PostHog kept
  from an earlier page or another tab is never sent.
- Before an account there is a visitor. An access request is filed under the
  anonymous id its browser sent with it (`visitorId`), or under one of its own
  (`access_request:<id>`) when the browser gave none, and the account it opens
  takes that identity over (`visitor_identified`, PostHog's `$create_alias`).
  Only a visitor's identity is ever merged: a merge cannot be undone.
- AI and system facts use technical distinct ids (`ai:<workspace>`,
  `system:<workspace>`): they count as workspace results, never as human activity
  or acquisition.
- Ringee's staff (the backoffice allowlist) carry `$internal_or_test_user`, which
  is what PostHog's own "Internal / Test users" cohort looks for. Switch on
  "Filter out internal and test users" in every insight.

## Backend facts (allowlisted in `event-contract.ts`)

| Event                                        | Source                                                                          | Key (dedup)                                                             |
| -------------------------------------------- | ------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `access_request_submitted`                   | `DemoRequestService.createRequest` (and its projector)                          | request id                                                              |
| `access_request_approved`                    | projector: the request's account creation                                       | request id                                                              |
| `visitor_identified`                         | projector: the account of a request has its user — a merge, not an event        | request id                                                              |
| `organization_subscription_paid`             | paid Organization invoice (Stripe webhook), whoever the payer is                | invoice id                                                              |
| `signup_completed`                           | projector: `User` rows                                                          | user id                                                                 |
| `workspace_created`                          | projector: `Organization` rows (creator known)                                  | organization id                                                         |
| `first_list_completed`                       | `OnboardingService.completeFirstList`                                           | user + workspace                                                        |
| `credit_grant_recorded`                      | projector: `CreditGrant` ledger (never a purchase)                              | grant id                                                                |
| `credit_checkout_started`                    | Stripe checkout/intent creation (`entry_point` bounded)                         | session / intent id                                                     |
| `credit_topup_confirmed`                     | projector: completed `CreditTopup` (`is_first_paid_topup`)                      | topup id                                                                |
| `human_call_connected`                       | hangup hook (`InboxTimelineService.recordEndedCall`), CALL-012 answered, not AI | call id                                                                 |
| `ai_call_connected`                          | same hangup hook, CALL-012 answered, AI source only; technical AI identity      | call id                                                                 |
| `call_outcome_recorded`                      | `PendingActionService.recordHumanOutcome` (manual + campaign)                   | call id + outcome revision                                              |
| `number_lookup_completed`                    | `NumberPurchasedService.lookupInventory`                                        | per lookup                                                              |
| `line_acquired`                              | projector: number bought / caller ID verified                                   | number id                                                               |
| `followup_configuration_saved`               | `VoiceAgentAutomationService.saveFollowUpConfiguration`                         | activation + revision                                                   |
| `followup_adoption_authorized`               | adoption (and its projector)                                                    | activation + adoption time                                              |
| `followup_control_applied`                   | pause / resume                                                                  | automation + control + time                                             |
| `followup_reminder_planned`                  | projector: `MeetingReminderExecution` rows                                      | execution id                                                            |
| `followup_objective_started/resolved/closed` | projector: objective event history                                              | event id                                                                |
| `followup_business_result_recorded`          | projector: definitive `MeetingAutomationAction` (AGENT-020)                     | action id — one business result even when it also resolves an objective |

Common envelope: `schema_version`, `event_id` (the outbox UUID, derived from the
key), `occurred_at`, `actor_type`, `environment`, `release_version`,
`workspace_key`, `workspace_type`, `organization_id` when it applies. Projectors
start at the time they first run. Acquisition projectors read the entire
tracked access-request cohort from its durable rows. For late commits a second
cursor per source (`<source>:late`) trails the first by 15 minutes and reads
every row again, page by page across ticks, so no window is cut at one page;
keys make every re-read a no-op. Retention prunes delivered and skipped facts
after 30 days; `failed` ones stay for reconciliation.

**A connected call is judged when its outcome is in.** A mailbox picks up like a
person does, and the agent marks the voicemail after hanging up. The fact is
stored at hangup, waits 30 minutes, and is read again from the call just before
it leaves (`ProductAnalyticsService.drain`): a voicemail or a no answer is
skipped, and `is_first_for_workspace` is decided then. An outcome saved later
than that does not take the event back.

Facts are sent with `$geoip_disable`: the request leaves from Ringee's servers,
and PostHog would otherwise place the person there. A person's country comes
from their browser alone.

## Browser events (allowlisted in `lib/analytics/events.ts`)

Exposure and interaction only: `followup_invitation_shown/dismissed`,
`followup_review_opened` (with `entry_source`), `followup_review_row_saved`,
`followup_capability_toggled`, `followup_activation_clicked/failed`,
`followup_value_summary_viewed/action`, `readiness_blocker_shown`,
`readiness_recovery_started`, `first_list_offer_shown`, `test_call_modal_shown`,
`test_call_intent`, `test_call_dial_attempted`, `number_search_recovery_clicked`,
`credit_topup_opened`, plus `$pageview`/`$pageleave`. Autocapture, heatmaps,
dead clicks, replay, surveys and flags are off.

`lib/analytics/pages.ts` says which pages are measured. Shared calls (`/c/`),
the backoffice, `/infra` and the `/zz-` previews send nothing at all.

Public integration pages use `integration_action_clicked` (`integration`,
`action`, `placement`, optional `template_id`) and
`integration_access_request_submitted` (`integration`, `intent`). These carry
only static codes, never destinations, form values, phone numbers or credentials.
The submitted event follows a successful access-request response; a CTA click
is only intent. A template download click records the browser's download action,
not proof that the file finished downloading.

### Acquisition funnel

One person, from their first visit to their payment. In PostHog, a funnel by
unique users with these steps:

| Step            | Event                                                                        |
| --------------- | ---------------------------------------------------------------------------- |
| Visits the site | `$pageview`, `$pathname` not under `/dashboard`, `/auth` or `/cli`           |
| Asks for access | `access_request_submitted` (`landing_path`, `acquisition_channel`)           |
| Is approved     | `access_request_approved`, automatic or by hand                              |
| Opens the app   | `$pageview`, `$pathname` under `/dashboard`                                  |
| Talks to people | `human_call_connected`                                                       |
| Pays            | an action with `credit_topup_confirmed` and `organization_subscription_paid` |

Filter `environment = production` and leave out internal and test users.
`signup_completed` is not "opens the app": the user of an approved request
exists from the moment its account does, whether or not anybody signs in.

The steps are one person's on any device. The browser that sends the request
says which visitor it is; the account takes that visitor over on the server,
and where it is opened in the same browser, `posthog.identify` says so too. What
does not join: the first requests, all recorded under `system:global`, and the
visit behind a request approved more than 30 days after it was sent, whose
submission has been pruned.

The visitor id is not stored with the request, and never refuses one: the API
ignores whatever is not a visitor's id. The web app and the API can be deployed
in either order.

The site remembers only the first public path and a coarse acquisition
channel for the current browser tab. When server analytics is enabled, the
access-request insert stores a canonical path and a bounded channel on the
same row. Bots and duplicate requests are filtered before the insert. The
submission and approval projectors both use rows with a stored channel, so
they recover approvals that precede the worker's first run and preserve the
original cohort during an outbox outage. A submission is also recorded at once,
because only the request itself knows its visitor: nothing waits for that write,
and if it is lost the projector records the submission under the request's own
identity. The review has no analytics write in its path. A correction sent from the form is a new request with its own ID, so
a visitor who corrects their details counts once per submission.

The accepted paths are generated from the marketing sitemap. If a sitemap
URL changes, run `pnpm --filter ./apps/frontend run analytics:sync-paths`.
Deploy the `20261219170000_demo_request_acquisition` migration before updating
the API and workers. Rows without a stored channel predate tracking or were
created while it was disabled.

`access_request_id` tells the requests of one person apart and measures each one:

1. `access_request_submitted` carries `landing_path` and
   `acquisition_channel`. Filter to `organic_search` for search acquisition.
2. `access_request_approved` is projected from the account creation timestamp
   on the request, for both automatic and backoffice approval.
3. `organization_subscription_paid` comes from a successful positive
   Organization subscription invoice, for every payer. One whose account Ringee
   created for a request carries that request; the rest carry none. Use the
   earliest qualifying payment in the reporting window. Renewals
   are separate invoices and provider retries reuse the original invoice key.
   A failed lookup or outbox insert returns HTTP 503 so Stripe retries the
   confirmed payment notification with its original timestamp.

Use the submission timestamp for the acquisition cohort and the difference
between submission and approval to measure approval time. GA4 can
report landing-page sessions separately; the PostHog facts supply the outcome
that GA4 cannot see from the browser alone.

### n8n acquisition

`/integrations/n8n` reuses the root pageview owner, registration and the existing
account request. Its account links retain `utm_*` and `ref` (bounded to 80 characters)
and add `integration=n8n`; the agency link adds `interest=agency`. The access
form preselects the editable referral source `n8n` / `n8n agency inquiry`, so the
existing stored request and review flow retain the channel without a new API.

Build a person cohort from landing-page views or n8n integration interactions.
Registration links emit `integration_action_clicked` with `action=registration`
and retain the `/auth/sign-up` destination. Measure registration clicks →
`signup_completed`, or `integration_access_request_submitted` →
`signup_completed` for the existing access-review flow.
Use the resulting person's workspace membership / `workspace_created` to join
activation and payment by the `workspace` group: `ai_call_connected`
(`is_first_for_workspace = true`) or `human_call_connected`, and
`credit_topup_confirmed` (`is_first_paid_topup = true`). AI results use technical
identities, so they must not be joined to human distinct IDs as a person funnel.
The paid-credit ledger event measures confirmed credit revenue. Organization
subscription payments use the access-request funnel above.

Anonymous-to-signup attribution is supported when the same browser later signs
in and the existing identity hook links it, and on any device for an account
opened by an access request (above). Referral source stays on the
access request; do not send email or phone to analytics to bridge that gap.

The first test call is measured in four separate steps, so an automatic
exposure is never read as somebody's intent:

| Step                     | Event                                                    | When                                                                                                                                |
| ------------------------ | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Exposure                 | `test_call_modal_shown` (`trigger: automatic`)           | My day opened the test-call modal on its own: no list, no queue, no first-list setup. Once per user and workspace in that browser   |
| Intent                   | `test_call_intent` (`surface: test_call_modal`)          | The person saved the number to call in that modal (once per opening)                                                                |
| Attempt                  | `test_call_dial_attempted`                               | Their explicit dial of that list's entry — "Call next" or N, once. Nothing dials from the modal itself                              |
| Connected                | `human_call_connected` (backend)                         | The call was answered (CALL-012); `is_first_for_workspace`, `caller_id_kind` tell the first call and the shared line apart          |
| Blocker (no line at all) | `readiness_blocker_shown` / `readiness_recovery_started` | `blocker: no_line` with `surface: test_call_modal` or `first_list_ready`, and `action: buy_number` / `verify_number` on the way out |

`entry_source` is one of `first_list`, `interested_outcome`, `meeting_booked`,
`ai_voice_agents_navigation`.

## Data protection

Never captured: contacts' phones, emails or names, meeting titles, notes,
transcripts, recordings, credentials, tokens, full URLs. Enforced in code:

- Per-event property allowlists on both sides; anything else is dropped before
  it is stored or sent. Strings that are not short codes are redacted.
- URLs keep origin, a path whose personal/opaque segments are replaced, and only
  `utm_*`/`ref`/click-id parameters (`sanitizeUrl`); `$elements` chains are
  dropped. PostHog copies the page's address into many properties of its own
  (`$session_entry_url`, `$prev_pageview_pathname`, the person's
  `$initial_current_url`), so the browser's `before_send` sanitizes every
  property named like an address, in the event and in what it sets on the
  person, instead of a list of known ones.
- Exceptions: message, nested causes and stack are redacted (quoted text,
  emails, digit runs ≥ 7, URLs beyond their host, known secret prefixes, long
  tokens, `key=value` with sensitive keys) and frame context lines and locals are
  removed (`scrubExceptionEvent`). Tests feed synthetic sensitive values
  (`sanitize.test.ts`, `product-analytics.service.spec.ts`).
- PostHog sees the address a request comes from, and no SDK option stops that
  (`ip: false` has no effect). Keep **Discard client IP data** on in the project
  settings: events are still placed by country, because that happens before the
  address is discarded.

## Error tracking coverage

Scoped, technical failures only — expected blockers (no balance, no inventory,
cancelled checkout, no calendar) are product states, not exceptions:

| Journey                         | Where                                                                                            |
| ------------------------------- | ------------------------------------------------------------------------------------------------ |
| Number lookup                   | provider failure in `NumberPurchasedService.lookupInventory`; browser review/load failures       |
| First call                      | browser journey captures (`useAnalytics().captureException`)                                     |
| Meeting booking                 | confirmation planning failure after a booking (`MeetingService`)                                 |
| AI preparation and activation   | unexpected adoption failure (`VoiceAgentAutomationService.adoptFollowUp`); review load (browser) |
| Reminder and callback execution | `MeetingReminderCallService`, `CallbackService` (dial, recovery planning)                        |
| Receipts and settlement         | `MeetingEmailService` delivery; `VoiceAgentBillingService` settle/debit                          |

Each capture carries `component`, `operation`, `journey_step`, `severity`,
`error_code` (normalized), `environment`, `release_version`, the workspace group
and opaque correlation ids. A capture never throws, never awaits delivery and
never changes retries, claims or leases.

## Dashboards (definitions — create in PostHog)

All insights are aggregated by the `workspace` group unless they are about
people (acquisition). Exclude `environment != production` and internal
workspaces (a cohort maintained in PostHog).

### 1. Acquisition and first call

- Acquisition (persons): the steps under "Acquisition funnel", 30-day window,
  broken down by `acquisition_channel` or the person's initial referring domain.
- Campaigns (persons): `$pageview` with `utm_source` set → `signup_completed` →
  `first_list_completed` → `human_call_connected` (`is_first_for_workspace`) →
  `credit_topup_confirmed` (`is_first_paid_topup = true`), 14-day window, broken
  down by `utm_source`. Report end to end, including people who never reached a
  list.
- Time to first call: median time `signup_completed` → first
  `human_call_connected`.
- Test call (workspaces): `test_call_modal_shown` → `test_call_intent` →
  `test_call_dial_attempted` → `human_call_connected`
  (`is_first_for_workspace`), 24-hour window, broken down by `line`.
- Blockers: `readiness_blocker_shown` by `blocker` and `surface`; recovery:
  `readiness_recovery_started` → `line_acquired` / `credit_topup_confirmed`.
- First paid top-up: only workspaces with no earlier paid top-up
  (`is_first_paid_topup`); `credit_grant_recorded` shown separately.

### 2. AI adoption and retention

- Funnel (workspaces): `followup_invitation_shown` → `followup_review_opened` →
  `followup_adoption_authorized` → `followup_reminder_planned` or
  `followup_objective_started` (readiness) →
  `followup_business_result_recorded` (`counts_as_value = true`), split by
  `entry_source`. A human-booked meeting is an entry source; its AI confirmation
  is the result.
- Opportunity-conditioned: the same funnel restricted to workspaces with a
  `call_outcome_recorded` (`outcome = interested`) or a booked meeting in the
  window, beside the end-to-end one.
- First result of all time vs first after adoption: `after_adoption` on the
  result fact.
- Retention: cohorts by the week of the first verified result; week 1 and week 4
  require another distinct `followup_business_result_recorded` (AI) — and,
  separately, another `human_call_connected` (repeated human calling). Show only
  mature cohorts and whether another opportunity existed in the window.
- Pauses and reactivations: `followup_control_applied`.

### 3. Reliability and conversion impact

- Affected workspaces: unique workspaces with `$exception` by `journey_step`,
  per release (`release_version`).
- Failures per attempted step: `$exception` count / attempts (`number_lookup_completed`,
  `followup_activation_clicked`, `followup_reminder_planned`).
- Expected blockers vs technical failures side by side (`readiness_blocker_shown`
  vs `$exception`), recovery rate, and regressions by `release_version`.

Reconcile counts daily against Ringee (ledger, meetings, objectives) by event
key; mark ingestion windows that are still incomplete.

## Experiment drafts (Stage 4E — not launched)

Workspace-level assignment (`workspace` group), stable for every member and
worker; pricing, eligibility and consent identical across variants. Validate the
split and data quality, and wait for cohort maturity, before reading results.

**E1 — Clear test-call guidance vs the current presentation.**
Population: new workspaces that reach My day with no list. Exposure: the start
state rendered (`test_call_modal_shown`, or `first_list_offer_shown` where the
modal was not opened). Primary
metric: workspaces with `human_call_connected` (first) within 24 h of exposure.
Window 24 h; duration until both arms reach the sample computed from the
measured baseline (≥ 2 weeks). Guardrails: blocked calls, `$exception` on the
first-call journey, support contacts, unwanted calls/DNC, top-up refunds.

**E2 — Actionable first-result summary vs the standard confirmation.**
Population: workspaces right after their first verified AI result. Exposure:
`followup_value_summary_viewed`. Primary metric: workspaces with another
distinct `followup_business_result_recorded` within 7 days. Window 7 days;
duration until mature cohorts reach the computed sample. Guardrails: pauses
(`followup_control_applied`), notification fatigue (dismissals), cost per
result, unwanted calls.

## Later products (prepared, not enabled)

| Product                    | Configuration and acceptance before enabling                                                                                                                                                                                                                |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Surveys                    | One optional question after a blocker ("What stopped you?", bounded answers) and one after a period of use; frequency limit (once per 30 days); never during a call; no contact data.                                                                       |
| Session Replay             | Sampled (proposal 20 %) on the follow-up review and onboarding screens only, after masking is validated on sample recordings; inputs and text masked; no network bodies, console, canvas or audio; excluded from call, contact-detail and payment surfaces. |
| Feature Flags, Experiments | Flags `native_followup_rollout_v1` (backend admission, never authorization) and `followup_onboarding_v1` (UX); exposure = the screen shown, not a flag fetch; E1/E2 above. Enable `advanced_disable_flags: false` only then.                                |
| AI Observability           | Latency, tokens/minutes consumed and tool outcomes Ringee observes on its side (agent calls, tool webhooks); no transcript or audio content.                                                                                                                |
| Playground                 | Synthetic scenarios only (fake contacts and calendars); never production data.                                                                                                                                                                              |

Before each: inspect the emitted payloads in a staging project, then enable.
