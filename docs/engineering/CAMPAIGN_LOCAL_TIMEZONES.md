# Campaign lead local time zones

`CMP-004` has one optional campaign setting: `respectLeadTimezone`, default
`false`. The create and edit Calling Schedule cards expose one checkbox:
**Respect lead's local time zone**. Existing time zone, hours and day controls
remain the campaign's only scheduling configuration.

## Behavior

Disabled or absent: the existing campaign-zone calling-window check is unchanged.
Enabled: the same start minute (inclusive), end minute (exclusive), and weekdays
apply in each destination's estimated IANA time zone. The campaign's configured
zone is not an additional hours gate. `Intl` uses the runtime's IANA rules,
including daylight saving changes, repeated/missing hours and local weekdays.

Both outbound modes, progressive and preview, use this rule. Standalone manual
calls do not consult it. Existing retry/callback `nextCallAt`, attempt caps,
DNC, follow-up exclusion, ownership, session, caller-ID, dispatch and credit
gates still apply. The current Campaign model has no execution start/end date
range: the analytics date filters are not schedule restrictions. No new date
range or other schedule control is introduced.

## Detection and data maintenance

`platform/src/crm/phone.ts` owns normalization and `resolvePhoneTimezone`.
It reuses `normalizePhoneE164` and validates the normalized result using the
existing `libphonenumber-js/max` dependency; the normalizer's legacy lenient
fallback alone cannot authorize a time zone. The runtime's maintained ICU country
metadata supplies each parsed country's IANA zones. A country with exactly one
zone uses that zone's current rules. Countries with multiple zones require a
longest geographic prefix match over Google's libphonenumber data, more specific
than the country calling code. The result must identify exactly one supported
zone in that country's ICU zone set. Multiple zones are ambiguous even if their
UTC offsets happen to match today. Missing country/zone metadata fails closed.

The implementation follows upstream's geographical-mobile policy. Mobiles
without geographic prefixes are deferred in countries with multiple zones.
Explicitly classified toll-free, VoIP, premium, personal, shared-cost and other
non-geographic numbers are deferred.
Invalid numbers and missing/unsupported time zone data are deferred too.

A number estimates its numbering-plan origin, **not its owner's present
location**. Portability, roaming and VoIP numbers indistinguishable from fixed
or mobile numbers remain limitations of phone-only detection. The contact's
manually supplied/CRM time zone and region are not used to invent certainty.

Research compared the existing parser, Google's mapper/data, the international
`@phonecheck/phone-number-validator-js` wrapper and `phone-number-to-timezone`
(whose area-code coverage is US/Canada). Reusing the installed parser with a
pinned upstream dataset avoids another runtime dependency and a hand-maintained
international mapping. Sourced upstream errors are corrected by the generator:
NANPA PL-519 places Florida's 689 overlay with 407 in Eastern time; upstream
currently labels it Chicago. Unalaska's 907-581 prefix uses Alaska standard/DST
rules (`America/Anchorage`) rather than fixed-offset Hawaii time. Dawson Creek's
250-782 and 250-784 exchanges, Fort St. John's 250-785 and 250-787, and
Chetwynd's 250-788 use fixed UTC-7 (`America/Dawson_Creek`) rather than
Edmonton's time rules; Alberta's Edmonton mappings are unchanged. Australia's
verified 07 49 prefix uses `Australia/Brisbane`; the broad 07 prefix is ambiguous
between Queensland and the NSW border, so only verified longer prefixes resolve.
Native ICU
country data also avoids upstream's
approximate cross-country substitutions: Algeria uses `Africa/Algiers`, South
Sudan `Africa/Juba`, and Libya `Africa/Tripoli`, with their own current DST rules.
These cases have regression tests; they require no per-country custom mapping.
Relevant primary sources:

- [Google time zone mapper and limitations](https://github.com/google/libphonenumber/blob/master/resources/timezones/README.md)
- [Google international prefix data](https://github.com/google/libphonenumber/blob/befcd5e5539f992e3919d3eb1061ee3b63896b09/resources/timezones/map_data.txt)
- [Google mapper implementation](https://github.com/google/libphonenumber/blob/master/java/geocoder/src/com/google/i18n/phonenumbers/PhoneNumberToTimeZonesMapper.java)
- [libphonenumber-js](https://github.com/catamphetamine/libphonenumber-js)
- [International wrapper](https://github.com/phone-check-app/phone-number-validator-js)
- [Area-code library](https://github.com/wcg-developers/phone-number-to-timezone)
- [NANPA PL-519, archived by the Florida PSC](https://www.psc.state.fl.us/library/filings/2018/06206-2018/06206-2018.pdf)
- [City of Unalaska: local clock and 907-581 numbering](https://www.unalaska.gov/community/page/frequently-asked-questions)
- [Canadian Numbering Administrator: 250 exchange assignments](https://cnac.ca/data/COCodeStatus_NPA250.htm)
- [IANA North American time zone rules](https://data.iana.org/time-zones/tzdb/northamerica)
- [ACMA Australian numbering plan, ITU bulletin 985](https://www.ituob.org/issues/985-en/)
- [IANA Australian time zone rules](https://data.iana.org/time-zones/tzdb/australasia)
- [ECMA-402 Locale Info: country-to-IANA time zones](https://tc39.es/proposal-intl-locale-info/)
- [IANA Africa time zone rules](https://github.com/eggert/tz/blob/2026c/africa)

The generated data and upstream geographical-mobile calling-code policy are
pinned to commit `befcd5e5539f992e3919d3eb1061ee3b63896b09` (2026-11-27),
3,241 prefixes including local corrections, Apache-2.0. The full license is included in
`packages/platform/third-party/libphonenumber-LICENSE.txt`.

Refresh intentionally when upgrading phone metadata or addressing an upstream
numbering-plan correction:

```bash
pnpm --filter @ringee/platform run phone-timezones:update <40-character-upstream-commit>
pnpm exec prettier --write packages/platform/src/crm/phone-timezones.data.ts
pnpm --filter @ringee/platform run test
pnpm --filter @ringee/services run test
```

The generator also accepts downloaded map, Java utility and license file paths
after the commit for offline generation. Review generated changes and run type
checks/builds before release. Keep the parser's metadata, dataset and runtime
ICU/tzdata current. Changing the data version automatically invalidates stored
estimates. The version includes a SHA-256 digest of the effective prefix map and
geographic-mobile policy after local corrections, identical for online and offline
inputs; change its behavior revision when changing resolution policy. Stored
resolution versions also include the installed parser version and runtime ICU/tzdata
version, so metadata/type/zone-alias changes cannot strand an older estimate.

## Selection, deferral and concurrency

The existing `LeadQueueService` and `CampaignLeadRepository.lockNextLead` remain
the selection path. No new job, queue, worker or lead status is added.

- The service computes open time zones for the campaign's current hours/days.
  Clock results and open-zone sets have bounded per-minute caches.
- The existing `UPDATE … SELECT FOR UPDATE SKIP LOCKED` first tries cached open
  destinations using a partial campaign/version/zone index. Only after that path
  is exhausted does it include unclassified/changed numbers. It still enforces
  existing exclusions and retry times, and locks the same lead/contact rows as before.
  Claim timestamps and retry comparisons explicitly use UTC, including in a
  database session configured with a different time zone.
- An unclassified lead is resolved once and cached on its own CampaignLead:
  `phoneTimezone`, `phoneTimezonePhone`, `phoneTimezoneVersion`. The write is
  fenced by campaign, session lock, lock timestamp and the current destination.
  Changed phones or dataset versions make it a fresh candidate automatically.
  Resolution also has a bounded 10,000-number in-process cache.
- Closed/unresolved leads are returned to `queued` before reserving an agent or
  creating an attempt. Eligibility is checked again after the cache write, so a
  closing window cannot produce a new preview reservation. No outcome, attempt
  counter or `nextCallAt` is changed.
  Each campaign shares a budget of 25 initial resolutions across its ready
  agents per tick; cached eligible leads can still be claimed after that budget
  runs out. The cached path is refreshed after the final cache write so retries
  that became due during classification remain selectable. Subsequent ticks
  continue classification without blocking other campaigns.
- When an opted-in queue has no candidate, its existing poller waits until the
  next minute boundary or five seconds, whichever comes first. No extra polling
  job is created. Configuration changes invalidate this idle wait immediately;
  new/changed destinations are observed within five seconds. Window openings
  are observed on the existing 500 ms tick. Unresolved numbers wait for a phone
  correction or metadata update rather than being guessed into a time zone.
- The call dispatcher rereads campaign status/settings and the destination
  from one statement snapshot, including the expected attempt/session/lead
  assignment. It reads again after external-carrier preparation, and checks the
  current settings, destination and clock again after the session transition,
  immediately before emitting `call.initiate`. Final validation and synchronous
  publication hold the same session row lock used by cancellation, recovery and
  provider binding. A cancellation that wins the lock prevents dispatch; one
  that loses follows publication. The callback does not await provider/network
  I/O under the lock. Only the atomic `created` → `dialing` attempt-claim winner
  can enter dispatch; a losing preview Dial request leaves that winner's attempt
  and lease alone. An invalidated reservation uses `releaseUndialed`: session transition, attempt discard and
  fenced lead release commit together, and the winning writer releases its
  call lease. An unused external-carrier pre-dial is abandoned.

Preview checks the current schedule/destination after reserving and again after
loading its briefing, immediately before publication. An expired preview is
released without leaving an attempt or changing retry times. Preview Dial
rechecks eligibility even when its lead was shown earlier in the window.
Existing assignment/incarnation fences still prevent duplicate calls.
Queued deferred leads are nonterminal, so the existing completion check does
not complete a campaign merely because nobody is eligible right now.

Eligibility is recomputed from each campaign's own settings; a cached geographic
estimate does not defer the contact in another campaign. Changing hours, days,
the checkbox or the campaign zone needs no queue reset and never removes a
callback/retry delay.

The required checkbox label/description are preserved, with a read-only note
explaining the geographic estimate. The lead table displays the API's current deferral reason and estimated zone;
the session's existing waiting panel explains local-window/unresolved waits.
The only new configuration control is the checkbox. All seven base locales
carry the new messages.
MCP/CLI/ChatGPT campaign reads also expose the optional flag and lead deferral
reasons additively, while keeping the existing hours, zone and status fields.

## Migration and release

Manual additive migrations, in order:
`packages/database/prisma/migrations-pending/20261129120000_campaign_lead_local_timezone/migration.sql`.
It adds a non-null campaign boolean with default false and three nullable lead
cache columns. It neither backfills destinations nor touches attempts, credits,
outcomes or retry dates. `pnpm prisma:generate` must follow schema changes.

Then apply
`packages/database/prisma/migrations-pending/20261129120100_campaign_lead_local_timezone_index/migration.sql`
**outside a transaction**. Its partial `CREATE INDEX CONCURRENTLY` keeps a
populated campaign queue writable. Prisma cannot represent the partial index;
the migration SQL is its definition.

Apply the migrations manually **before** starting the new application version,
outside GitHub Actions and application startup. Upgrade every API instance that
runs the dialer before exposing/enabling the checkbox: older instances ignore
the opt-in and cannot enforce lead-local windows. Existing campaigns remain
disabled until explicitly changed. Rollback can disable the checkbox and
restore the previous binaries while retaining the additive columns.

Implementation checks and remaining release conditions are recorded in
[the production readiness report](CAMPAIGN_LOCAL_TIMEZONES_READINESS.md).
