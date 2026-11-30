# Campaign lead local time zones — production readiness

Reviewed locally on 2026-11-29 (America/Santo_Domingo). Implementation, automated
verification and four CodeRabbit reviews are complete. Ready for code review;
production release remains subject to the conditions below.
No deployment, publication, real phone call or production migration was performed.

## Delivered behavior

- One checkbox in the existing create/edit Calling Schedule cards, unchecked
  by default. The requested English label and description are preserved, with
  an accessible read-only geographic-estimate note. Seven base locales are covered.
- Disabled campaigns use their configured zone, hours and weekdays. Enabled
  campaigns use the same hours/weekdays in each destination's estimated IANA
  zone, without an extra campaign-zone hours restriction.
- International E.164 normalization, geographic prefix resolution, DST and local
  weekdays reuse the existing phone parser, maintained prefix data and native
  ICU country/IANA metadata. Multizone countries require a geographic prefix.
  Invalid, ambiguous, unsupported and explicitly non-geographic numbers defer
  with a visible reason. No campaign-zone fallback is used.
- Queued deferrals consume no credits or call attempts, preserve outcomes and
  retry/callback dates, and cannot complete the campaign. The existing poller
  resumes at local window openings. A corrected/new phone is noticed within
  five seconds; edited campaign settings invalidate the idle wait immediately.
- Progressive and preview modes share the same final eligibility checks. A
  single workspace-scoped SQL snapshot reads the current schedule, destination
  and exact live session/attempt/lead assignment after the dispatch transition.
  A session row lock fences final validation/publication against cancellation,
  recovery and provider binding. Cancelled, replaced, provider-bound and stale
  assignments cannot dispatch.
- Existing manual calls, credit gates, caller-ID selection, DNC, pending
  follow-up exclusion, retry limits and assignment fences remain in place.
  MCP/CLI/ChatGPT reads expose the flag and deferral reasons additively.

## Validation

| Check                                                                    | Result                                                                                   |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| `pnpm --filter @ringee/services run test`                                | 1,850 passed                                                                             |
| `pnpm --filter @ringee/platform run test`                                | 742 passed; 40 existing opt-in tests skipped                                             |
| `RINGEE_DIALER_TEST_PG_SOCKET=… pnpm --filter @ringee/database run test` | 111 passed; 11 unrelated opt-in tests skipped; migration-manifest tests 2 passed         |
| `pnpm --filter backend run test`                                         | 84 passed, including MCP visibility and HTTP tests                                       |
| `pnpm --filter @ringee/orchestrator run test`                            | 4 passed                                                                                 |
| `pnpm --filter frontend run test`                                        | 73 passed                                                                                |
| Services/database type checks                                            | Passed                                                                                   |
| Frontend `tsc --noEmit`                                                  | Passed                                                                                   |
| Backend/frontend/orchestrator/database builds                            | Passed                                                                                   |
| Prisma client generation and schema formatting                           | Passed                                                                                   |
| Repository ESLint                                                        | Zero errors; 146 existing warnings, none added                                           |
| Repository Prettier check / `git diff --check`                           | Passed                                                                                   |
| CodeRabbit                                                               | Four completed reviews; valid findings fixed and verified, questions dispositioned below |

Across these suites, 2,866 tests passed and 51 existing optional cases were skipped.
All 18 campaign PostgreSQL integration cases run against an isolated local Unix
socket database. They cover migration defaults, all-null cache classification,
open/closed zone filtering, unknowns, phone/data invalidation, campaign isolation,
workspace and assignment freshness, concurrent workers, SKIP LOCKED behavior,
UTC retry bounds under a non-UTC DB session, and a 10,000-row deferred queue.
Three cases observe actual PostgreSQL blocking to prove dispatch-first,
cancellation-first and pause-while-waiting behavior. Twenty concurrent database
dispatch-claim contenders produce exactly one winner. The populated-queue test applies
the concurrent index migration and verifies the query plan uses the partial
index. Its instrumented indexed claim, including `EXPLAIN`, measured 27.5 ms in
the final full suite. This is a synthetic local measurement, not a production
latency guarantee.

Compiled backend and orchestrator modules were also checked on Node 22.22.0
(ICU 78.2, tzdata 2025c, parser 1.12.23): all six requested examples, Algeria,
South Sudan, Libya, Guernsey, Unalaska, Hawaii, toll-free deferral and ambiguous mobile deferral
passed in each application. Persisted resolution fingerprints include these
metadata/runtime versions and behavior revision `5`.

Service/platform tests additionally cover the six requested example destinations,
international fixed/mobile/VoIP/toll-free numbers, missing/unsupported metadata,
US/European DST changes and repeated/missing hours, weekday/date-line boundaries,
inclusive opening/exclusive closing, legacy 1440-minute ends, deferred reactivation,
independent phone/data invalidation, settings changed during preparation,
cancelled assignments, overlapping preview Dial requests, preview reservation/
briefing boundary crossings, duplicate dispatch prevention, shared resolution budgets,
minute-boundary wakeups and carrier cleanup on validation errors. Form tests run
the actual component handlers for default state, saved true/false values,
unchanged hours/zone/days, label associations and translations.

The current Campaign model has no execution start/end date range. Analytics date
filters are unchanged. Existing retry/callback not-before timestamps are tested
and preserved; no new date controls or scheduling rules were added.

The skipped platform/database cases require optional infrastructure for unrelated
domains. Every new feature case executes. No live carrier acceptance test was
performed; call placement was exercised through the existing mocked provider and
SSE lifecycle plus real PostgreSQL concurrency checks.

## Review dispositions

The first CodeRabbit review reported 15 findings. Valid issues were fixed,
including final rechecks after transition, carrier cleanup, a shared resolution
budget, minute-boundary waits, and independent regression cases. Questions about
minimal phone metadata, unreachable legacy creation, overnight behavior and
nullable SQL cache admission were verified against implementation/callers and
covered by tests: the resolver uses `/max`, supported creation uses
CampaignConfigService, both window paths reject inverted hours, and SQL uses
null-safe stale-cache predicates.

The second review reported 10 findings. Corrections include a single settings/
destination/assignment snapshot, cancellation fencing, initial-insert persistence
of the checkbox, current-minute exhaustion handling, independently copied test
expectations and an explicit estimate note preserving the required copy.
The 1440-minute question was refuted by an added passing boundary test.

The third review reported nine findings. Fixes add the cached-first indexed claim,
the cancellation/dispatch row-lock fence, a fresh eligibility check after caching,
an accurate dispatch-error reason, and an open-window replacement-phone test.
The existing destination-identity comparison and unused legacy-create question
were verified against callers and passing tests.

The fourth review reported 10 findings. Six valid findings were fixed: the
Unalaska prefix, cancellation assertions outside swallowed callbacks, preview
reservation/publication rechecks, accurate invalid-assignment waiting reasons,
protection of the winning preview attempt from a losing request, and a fresh
cached-only claim after final classification I/O. Focused and full suites passed
after those changes. Four questions were refuted with implementation evidence:

- Every production dispatch enters through the atomic `created` → `dialing`
  attempt claim. A real PostgreSQL test with 20 contenders proves one winner;
  the overlapping-request service test proves one publication and no deletion.
- Supported campaign creation calls `CampaignConfigService.create`; the opt-in
  is persisted in the initial insert, covered by the configuration tests.
- The session lock and settings read are separate statements. A real blocked
  transaction test proves a pause committed during the wait is seen before
  publication.
- `CampaignRepository.findActiveForDialer` uses `findMany` without a scalar
  projection, so the persisted boolean is returned with all campaign fields.

No known actionable review finding remains. CodeRabbit's last report contained
findings; this is their verified disposition, not a claim of a zero-finding run.

Upstream time zone inaccuracies are covered by sourced fixes and regressions.
The generator corrects Florida 689 to New York time
([NANPA PL-519](https://www.psc.state.fl.us/library/filings/2018/06206-2018/06206-2018.pdf)).
It also corrects Unalaska's 907-581 prefix to Alaska standard/DST rules rather
than Hawaii's fixed offset, with winter/summer closing-boundary regressions
([City of Unalaska](https://www.unalaska.gov/community/page/frequently-asked-questions),
[IANA Alaska rules](https://data.iana.org/time-zones/tzdb/northamerica)).
Native maintained country/IANA metadata supplies Algeria's, South Sudan's and
Libya's own rules rather than upstream's approximate Paris, Nairobi and Bucharest
substitutions; no custom per-country mapping is needed
([ECMA-402 Locale Info](https://tc39.es/proposal-intl-locale-info/),
[IANA Africa rules](https://github.com/eggert/tz/blob/2026c/africa)).
The pinned dataset, full Apache-2.0 license, refresh command and resolution policy
are documented in [the implementation notes](CAMPAIGN_LOCAL_TIMEZONES.md).

## Release conditions

1. Obtain explicit approval before applying production migrations or deploying.
2. Manually apply
   `packages/database/prisma/migrations-pending/20261129120000_campaign_lead_local_timezone/migration.sql`
   before starting the new binaries. It only adds one default-false boolean and
   three nullable cache columns. Then apply
   `packages/database/prisma/migrations-pending/20261129120100_campaign_lead_local_timezone_index/migration.sql`
   **outside a transaction** to build the partial queue index concurrently.
   No startup/Actions migration step was added.
3. Upgrade every API dialer instance before exposing/enabling the checkbox;
   older binaries cannot enforce the opt-in. Existing campaigns remain disabled.
4. Validate a controlled campaign in the approved environment, including a
   deferred/open lead pair and both outbound modes, then enable per campaign.

Phone-based location is a geographic-origin estimate. Number portability,
roaming and indistinguishable VoIP numbers can differ from the lead's current
location. Keep parser metadata and runtime ICU/tzdata current; the resolution
fingerprint automatically invalidates caches when these versions change.
Rollback can disable the checkbox and restore the prior application while
retaining the additive columns.
