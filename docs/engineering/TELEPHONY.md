# Telephony

Rules: `CALL-*`, `NUM-*`, `CMP-*`, `SESS-*`, `REC-*`, `MSG-*`, `AGENT-*` in
[BUSINESS_RULES.md](BUSINESS_RULES.md).

## Provider boundary

```
@ringee/services       commands ──► TelephonyService
                       events   ◄── TelephonyEvent
        │
        ▼
packages/platform/src/telephony
  interfaces/telephony.service.ts     ← outbound contract
  interfaces/telephony.event.ts       ← inbound contract
  telephony.service.ts                ← dispatcher (one `telnyx` case today)
  telnyx/telnyx.service.ts            ← the only place the Telnyx SDK is imported
  telnyx/telnyx.event.normalizer.ts   ← where Telnyx's event vocabulary stops
```

`TelephonyService.getServiceProvider()` is where a second carrier plugs in. Keep
new capability behind the interface: add the method to the interface first, then
implement it in the adapter, and return Ringee-shaped values.

`isCallAlive()` returns `boolean | null`; `null` means the provider could not
answer and must never be read as "the call ended" (`CALL-010`).

### Inbound normalization

`TelnyxEventNormalizer.normalize()` translates a carrier webhook into a
`TelephonyEvent` at the controller, before anything domain-shaped sees it.
`CallService.handleTelephonyEvent` switches on `TelephonyEventType`; no Telnyx
type appears in `@ringee/services`.

The translation does real work:

| Telnyx                                | Ringee                        | Why                                                          |
| ------------------------------------- | ----------------------------- | ------------------------------------------------------------ |
| `call.machine.premium.greeting.ended` | `call.machine.greeting.ended` | Same fact, different detection tier — the domain listed both |
| `streaming.failed`                    | `call.streaming.failed`       | Namespaced under the call it belongs to                      |
| `inbound` / `incoming`                | `inbound`                     | One spelling                                                 |
| anything unhandled                    | `unknown`                     | Logged under its provider name and dropped                   |

Common fields (`from`, `to`, `direction`, `connectionId`, `callSessionId`,
`callLegId`, `clientState`, `startedAt`, `customHeaders`) are lifted out of the
payload. The
provider's own event name survives as `providerEventType` and is what gets
written to `Call.lastEventType` and the event log — that is the string an
operator correlates against the carrier dashboard.

Event **bodies** are still provider-shaped, reached via `event.payload` with a
cast (cost parts, transcription segments). A saved recording is the exception:
`CallService` reads it from `event.recording`. When you need a new common field,
lift it into `TelephonyEvent` rather than adding another cast.

The **browser** side has its own normalization: `state-map.ts` in
`@ringee/dialer-core` maps Telnyx call states to Ringee states.

### Browser audio and international routing

Attach a remote stream to an audio element only when `element.srcObject !==
stream`. Assigning even the same stream invokes the browser's media load
algorithm and interrupts playback. React renders (including the call timer and
control updates) must not reload an unchanged stream. The extension and SDK's
audio owners enforce the same identity check; preserve it in every playback
surface.

Keep the shared WebRTC client on automatic routing: omit `region`, `env`,
`rtcIp` and custom `iceServers`. The provider selects the signaling endpoint for
the client's connection and negotiates media for each call. Do not reconnect the
client or choose a SIP region from the destination number's country code: the
prefix identifies a numbering plan, not the recipient's physical location, and
the provider owns the international PSTN route. See Telnyx's
[client options](https://developers.telnyx.com/docs/development/webrtc/js-sdk/reference/iclientoptions).

Signaling and media placement are separate. Keep the shared credential
connection (`TELNYX_CONNECTION_ID`) on `anchorsite_override: "Latency"` so media
is not pinned to one country. This is a provider connection setting, not a
per-call API parameter; deploying browser code does not update it. Inspect the
configured connection before changing it, preserve its webhook and outbound
voice profile, and verify the resulting setting. Inspect the separate
`TELNYX_CALL_CONTROL_APP_ID` when diagnosing server-originated or BYOC legs;
do not assume it shares the credential connection's settings. See
[AnchorSite configuration](https://developers.telnyx.com/docs/voice/sip-trunking/routing/anchorsite-configuration)
and the [credential connection API](https://developers.telnyx.com/api-reference/credential-connections/update-a-credential-connection).

Browser quality telemetry belongs in `@ringee/dialer-core` and must expose
Ringee-shaped metrics rather than provider frames. Compare jitter, packet loss
and RTT in both directions on controlled calls using the same microphone,
network and destination. A receiver hearing unclear speech requires checking
the browser's outbound audio as well as local playback. Browser RTP measurements
cover the browser-to-provider leg; they do not establish the quality of the
provider-to-PSTN leg. Never log full stats frames, ICE addresses, credentials or
recordings. Quality sampling must not create calls or alter call lifecycle,
workspace authorization or credit settlement.

### More than one WebRTC client in a tab

A tab can run several Telnyx clients at once: the dashboard's shared line, the
per-user inbound endpoint (organizations with controlled routes) and the AI
agent test call. Since `@telnyx/webrtc` 2.27.1 the SDK stores the session id of
the last login made in the tab (`sessionStorage`, 90 s), and a client without a
session of its own logs in with it as a reconnection. The provider moves that
session to the new socket and punts the client that held it, which does not
reconnect. After the 2.25.2 → 2.27.9 upgrade this left the shared line on
"Connecting your phone line…" in every organization with controlled routes.

Build every browser client as a `SessionScopedTelnyxRTC` (`createTelnyxClient`
does), never a bare `new TelnyxRTC`. It clears the stored token before a login
until the client has a session, and leaves reconnects with its own session
alone, so an interrupted call can still be reattached.
`reconnect-session.test.ts` runs the real SDK and fails if an upgrade changes
where the token is read.

### A browser hang-up is over at `destroy`, not `hangup`

`call.hangup()` reports the `hangup` state synchronously, then sends the BYE,
then reports `destroy` once the BYE is out (or after 5 s). `mapTelnyxState`
maps both to `ended`, which is right for the screen — but a host that tears
its client down per call must wait for `destroy`. Legs are placed with
`keepConnectionAliveOnSocketClose`, so a socket closed before the BYE leaves
the call up at the provider: the extension's END CALL used to show the call
ended while the far end kept ringing. The extension's offscreen engine
releases its client at `destroy`, and the worker closes the offscreen document
only then (`offscreen.test.ts`).

Close the line after the SDK has dropped the leg, never from inside the report
of its end. The SDK reports `destroy` from inside its own state change, before
`_finalize` removes the leg from the client, and `client.disconnect()` sets
every leg it still holds to `purge` and reports that synchronously. The
extension disconnected from inside that report, so the purge came back into
the same handler and disconnected again until the stack gave out: one hang-up
produced thousands of `ended` reports, BYEs and call reports, held the
extension process near 100% CPU for minutes and froze the side panel on
"Ending call…" (2026-11-01). The engine now ignores reports after a leg's end,
takes the line before disconnecting, and disconnects on the next task. The
SDK fake in `offscreen.test.ts` purges the way the real one does.

### The extension opens the microphone once per call

Telnyx's per-leg statistics (`call_quality_stats` on the `call.hangup`
webhook, where `inbound` is what the browser sent) showed extension legs
arriving with holes that web legs do not have. Over 26–31 Oct 2026 Telnyx
skipped a median 19.6% of an extension leg's packets against 4.8% on web
legs, and in the worst tenth of extension calls the browser sent a third or
less of the packets it received. The audio Telnyx sent to the browser arrived
intact, and the same agents' web calls on the same networks were clean, so the
loss starts in the extension's browser. Over 30 days, 64% of answered
extension calls had a CDR MOS of 1, against 1.2% of all other calls.

Web calls open the microphone once, inside the SDK. The extension opened it
to check the grant, released it, and let the SDK open it again a moment later;
the side panel also opened and released it before a panel's first call. The
offscreen engine now captures the microphone once and hands it to the leg as
`localStream` (`placeCall`), and the SDK stops it when the leg ends. The side
panel reads the grant with `navigator.permissions.query`, which does not open
the device. Do not put another `getUserMedia` in front of a dial.

That change alone did not remove the holes. An extension call that stays
connected for about two seconds after the answer now records its outgoing
audio (`createCallQualityProbe` → `CallQualitySummary`): microphone seconds
captured against elapsed seconds, packets sent per window, the local network
path and the SDK's warnings. A call that ends sooner has a single reading and
leaves no record. The worker keeps the last 20 records in
`chrome.storage.local` (`ringee:callQualityLog`). On 2026-11-01 those records
showed the browser capturing and sending steadily (50 packets a second, no
gaps) while Telnyx received 85% of the packets on one call and 99% on the next
two: the loss on that call happened between the browser and Telnyx, not in
capture or sending. The purge loop described above ran after every extension
hang-up and kept the extension's process busy into the calls that followed;
whether it accounts for the gap is measured by comparing `inbound` against
`outbound` packet counts on new extension legs, where a healthy leg is near
0.97.

## Call lifecycle

```
dial pre-flight            ConcurrentCallGuardService.requestDial  (Redis SET NX)
                           credit / canCall / caller-ID / DNC gates
        │
        ▼
browser places WebRTC leg  (or Telnyx dials, for voicemail drops & desk phones)
        │
        ▼
call.initiated  ──► (normalized at the controller first)
                ──► voicemail-drop route?  ──► handled and returned
                ──► inbound?  ──► resolve number owner, create Call, push FCM
                ──► SDK correlation header?  ──► adopt the pending SDK row
                ──► otherwise create/attach the Call row
                ──► ensureNoConcurrentCall   (authoritative backstop)
                ──► ensureCallAffordable
                ──► bindToCall (lease → 4h)
        │
        ▼
call.answered   ──► enforceAnsweredCreditPolicy
                    balance <= 0        → hang up
                    balance <= $2       → cap at 5 minutes
        │
        ▼
recording / transcription events
        │
        ▼
call.hangup     ──► status, duration, outcome automation, lease release
                ──► Temporal: processCallRecordingWorkflow
                ──► inbox: the caller's conversation; a missed call reaches
                    "My day" and is emailed to its owner (CALL-015)
        │
        ▼
call.cost       ──► settle once: margin applied, credits debited, totalCost set
```

Out-of-order delivery is expected: a hangup that beats `call.initiated` is parked
in Redis and replayed once the row exists (`CALL-009`).

`Call.status` is written **only** by `CallService`. `Call.source` records the dial
surface: `web`, `chrome_extension`, `mobile`, `campaign`, `session`, `sip_device`,
`ai_voice_agent` (plus `sdk` for SDK-created rows); null means legacy web.

Ordinary outbound webhooks resolve or create their contact on the server before
persisting the call; a browser's contact lookup must never be required for history.
`completeCall` advances `Contact.lastCallAt` to the call's creation time in the same
transaction, only if it is newer, so replays and out-of-order hangups cannot move
it backwards. Contact history also reads legacy unlinked calls by an unambiguous
full international number in the same workspace, applying the caller's member
filter. It never reassigns an existing link or guesses from a national suffix.
Hangup completion and outcome saves lock the contact before the call. Completion
rereads the call under that lock before applying an automatic unanswered outcome.

## One call at a time (`CALL-001`..`CALL-006`)

The rule binds the **personal workspace only**: it exists to stop a solo account
being shared instead of buying the Organization plan. An organization dial is
allowed outright (after `appliesTo` verifies membership, since the
`call.initiated` backstop reads the organization from a browser header), takes no
lease, and an organization call never occupies the personal slot.

The single most subtle piece of the system. `ConcurrentCallGuardService` uses
three stores because no one of them is sufficient:

| Store                  | Role                                       | Why it alone is not enough                     |
| ---------------------- | ------------------------------------------ | ---------------------------------------------- |
| Redis lease (`SET NX`) | atomic election between simultaneous dials | outlives its call when a `call.hangup` is lost |
| Postgres `Call` rows   | what is really up                          | only knows what webhooks told it               |
| The provider           | referee                                    | a round-trip, so only paid for on a refusal    |

Consequences to preserve:

- A refusal is issued only when the database still shows a live call — except
  inside a 20s dial race window where a fresh unbound lease may refuse on its own.
- Rows older than 15s are confirmed against the provider before refusing, and are
  **closed** when the leg is gone. That write is what makes the rule self-healing
  and stops a ghost call sitting in history as eternally "in progress".
- If the provider is unreachable, a row is believed up to a hard limit
  (15 min ringing / 8 h connected) and then closed anyway. Being permanently
  unable to call is the worse failure.
- Redis failure **fails open** — it is an availability dependency here, not a
  security one, because the `call.initiated` backstop still kills a real second
  leg.
- `StaleCallSweeperService` runs the same confirmation periodically so a user who
  never retries is unblocked without touching the product.

Any new dial surface must call `requestDial` — passing the `organizationId` of
its ownership context — and release with `releasePending` when an approved dial
does not become a call. Only bind a leg with `bindToCall` when the guard
`appliesTo` its workspace.

## Numbers and caller IDs

`NumberPurchased` holds both purchased DIDs and verified external caller IDs,
discriminated by `kind`. Key fields: `allowedOutboundSources` (which surfaces may
present it), `allowedOutboundUserIds` (which members), `inboundMode` +
`inboundSipDeviceId` (where inbound rings), and the messaging capability snapshot.

Verification (`CallerIdService`) charges a flat fee per attempt **sent**
(`BILL-016`) and refuses below balance with HTTP 402.

Caller-ID rotation (`packages/services/src/services/caller-id-rotation/`) is a
per-workspace toggle with two strategies (`local_presence`, `balanced`), daily
caps per number, health scores, and four states — `active`, `cooling`, `flagged`
(carrier spam mark, never auto-cleared), `disabled`. Every campaign dial flows
through `resolveDialCallerId`, which is why caps hold campaign-wide.

Preview and progressive campaigns both use `initiateCall`; emitting a preview
dial directly bypasses the reservation and the rotation refusal. The web,
extension, SDK, magic-link sessions and automatic voicemail drops also respect
the selector's null result. Explicit number choices in the SDK/extension/drop
flows retain their existing semantics.

`destination-region.ts` resolves international calling codes and countries via
libphonenumber. `us-area-codes.ts` adds a dated NANPA snapshot for all 50 states
and DC, including overlays newer than the library metadata. Refresh that
snapshot from [NANPA's NPA database](https://reports.nanpa.com/public/npa_report.csv)
when new codes enter service; exclude territories from the US state map.
Outside NANP the leading national digits are a coarse locality preference,
not a guarantee of the recipient's city. A phone prefix describes its
numbering plan, not the current physical location of a portable/mobile line.

### What the carrier can tell you about a number's price

Three endpoints answer three different questions, and they disagree on purpose:

- `/country_coverage` — the countries and types Telnyx issues numbers in. It is
  coverage, not stock.
- `/available_phone_numbers` — what can be ordered right now, with the real cost
  per number. It is also the only source of capabilities and localities. It
  answers **empty for ranges it serves numbers from minutes later**, so an empty
  answer is confirmed before it is believed (`NumberPricingCatalogService`).
- `/pricing` — Telnyx's published price list, as **CSV whatever `Accept` says**,
  ignoring every filter, and served without authentication: it is list pricing,
  not this account's. It is the only price for a type Telnyx sells without
  holding stock (bought as an advance order) — but it reproduces the inventory
  price in most countries and not in NANPA, where a $1 local number is listed at
  international rates. `NumberPricingCatalogService` therefore publishes it only
  for a country whose sampled types it matches exactly (BILL-021).

The rotation repository's SQL regression test can run against an isolated local
PostgreSQL instance by setting `RINGEE_ROTATION_TEST_PG_SOCKET` to its `/tmp/`
socket directory (port 55439, database `postgres`) when running database tests.
It creates only temporary tables and checks the real Prisma query, ownership,
duplicate delivery semantics and a call spanning UTC midnight. The normal
test suite skips this integration case when the variable is absent.

## Campaigns

The workspace starts a session with `waitForEvents: true`. Its initial
`offline` state with `endedAt: null` means it is waiting for its event stream,
not ended. `DialerController` subscribes to the shared SSE relay and buffers live
events while activating that incarnation. After activation commits, it sends
`session.connected` before flushing those events. Failed activation sends no
ready snapshot. Never mark it ready in
the HTTP start request: the poller can otherwise consume a lead and emit the
only dial instruction before the browser has opened its stream. A failed relay
does not activate a pending session. Reconnecting never replays `call.initiate`.
Older clients that omit the flag retain their existing start behavior.
Stream setup holds an incarnation-scoped Redis lease through activation and
any disconnect compensation, even after unsubscription. Overlapping setup is
refused across API instances; an expired owner cannot end a successor's stream.
Every attachment persists its own `eventStreamId`, fencing a late disconnect
write even if its Redis lease expired after renewal. Ordinary heartbeats do not
establish a successor stream or prevent disconnect compensation. Attachment
compares the stream token observed before acquiring its lease, so an expired
writer cannot overwrite a successor's token. A running legacy
session retains local delivery when Redis claim operations are unavailable.

Session IDs are reused per campaign/user. `startedAt` is the incarnation fence:
the workspace includes it in lifecycle requests, and every newly issued stream
ticket signs it even when the client omits it from its request. Claims,
cleanup, late call events and disposition transitions cannot drive a newer
incarnation. Start/stop persist the state change, discard undialed attempts and
release the session's abandoned lead locks in one transaction. Cleanup compares
the heartbeat it read too, so a recovered browser wins over a stale sweep.
Account-disable cleanup instead compares the incarnation and assignment, ignoring
heartbeat-only changes. Activation and cleanup lock the persisted user row before
the session row; transitions to ready check `canCall` under that lock.
Provider-leg linking and replacement share the session row lock. An attempt keeps
its claimed `sessionStartedAt` independently of its mutable dispatch time.
Live provider calls keep their leads, including when a heartbeat expires. A
stopped dial whose provider placement is still uncertain retains its reservation
until it is reconciled or reaches the existing dispatch timeout.
An explicit stop rejects a live leg under the session lock, even while preserving
an unconfirmed dispatch. Stale or disabled sessions may end while retaining a
live call; once that call completes, the held lead follows the campaign's retry
delay or becomes exhausted at its attempt cap, and the attempt keeps its
recorded metrics. Cleanup waits for the persisted hangup count and compares it
under the lead lock before clearing the assignment. Attempt finalization and its
lead counter increment commit together. If hangup persisted the end of the linked
call before closing its attempt, offline cleanup and restart finalize it through
the same compare-and-set as the webhook. Retry policy uses the updated attempt
count. If the campaign lead was deleted, the guarded stop clears the retained
session reference. Ended sessions with assignments remain eligible for cleanup
retries, and a restart settles that assignment first. Account cleanup stops if
the locked user row shows calling has been enabled again.

`DialerOrchestrationService` polls every 500 ms **in the API process**
(`CMP-010`), one tick at a time (`CMP-012`). Per tick, per active campaign:

1. Calling-window check (`CMP-004`) — outside it, nothing is dialed. Campaigns
   opting into `respectLeadTimezone` apply this check per lead during selection
   and immediately before dispatch instead of gating on the campaign's zone.
2. Find `ready` agent sessions, skipping any still cooling down after a refused
   dial (`CMP-013`).
3. Progressive mode: skip agents already on a call (`CMP-007`).
4. `SELECT FOR UPDATE SKIP LOCKED` the next eligible lead (`CMP-003`), respecting
   `maxAttempts` (`CMP-006`).
5. Claim the agent, compare-and-set `ready → reserved` (`CMP-012`); a lost claim
   hands the lead back.
6. Preview: create the `CallAttempt`, push `lead.assigned`, wait for Dial.
   Progressive: run the dial gates — enablement, credit, the one-call lease,
   caller ID — then create the attempt, push `lead.assigned`, move the agent
   from `reserved` to `dialing` and push `call.initiate`.

A refused dial follows `CMP-013`. The same tick runs the stalled-dial sweep every
10 s: a session `dialing` an attempt with no provider leg for 90 s is paused.
It also recovers a progressive session left `reserved` for 90 s, including a
worker interrupted before the attempt was created. Preview reservations are
intentional and are excluded. The retry sweep preserves preview assignments and
live provider calls. A resumed wrap-up remains on its lead until disposition.
Reservations record `reservedAt` when claimed; recovery compares that timestamp
both when selecting and releasing, so heartbeats cannot hide an abandoned claim
and an older sweep cannot release a newer claim for the same lead.
The winning `reservedAt` also fences attempt insertion and the dispatch
transition; reading a newer reservation later never transfers it to an older
worker. New attempts retain that identity in `CallAttempt.sessionReservedAt`.
Assignment and release events carry the monotonic reservation timestamp as
`assignmentVersion`; the browser retains a release marker and rejects delayed
assignments for that version, while accepting a newer reservation.
Legacy held assignments are adopted only after checking ownership under locks.
Lead-affecting disposition writes recheck the latest attempt and assignment
under the session and lead locks, including retry and callback paths. Campaign
callbacks persist a unique `creationKey` scoped to the source attempt and saved
disposition revision. Replaying that key returns its callback without changing
the lead. The saved
`dispositionedAt` advances monotonically and fences subsequent lead, callback,
and session writes; identical accepted saves share that revision. A user
key-share lock precedes the session; outcome/callback writes also acquire their
contact and source-call locks first, so FK insertion cannot reverse that order.
Disconnected undialed assignments retain their existing `nextCallAt`; a new
retry delay applies only to the completed call of the retained assignment.
Legacy attempts use their latest linked terminal call under those locks,
including when the lead has not yet advanced out of `locked`.
Undialed cancellation discards the attempt and unlocks the fenced lead in the
same transaction as the session transition, under the provider linker's session
row lock. A failed unlock rolls all three writes back for a later retry.
A lead already unlocked or held by another session needs only stale-session
cleanup; that owner's lead and attempt remain untouched.
A sweep's release also compares the
lead's observed `lockedAt`, so a restarted session reusing the same id cannot
lose a replacement lock to delayed cleanup.
`session.waiting` reports calling-window, eligibility or busy-agent reasons;
unchanged reasons are refreshed every 15 seconds for reconnects. Closed-hours
agent lookups are throttled to five seconds. The existing heartbeat also
reconciles status if a state event was missed.

The lifecycle PostgreSQL regression case runs against an isolated local socket
with `RINGEE_DIALER_TEST_PG_SOCKET` (port 55445, database `postgres`). It uses its
own schema and never uses `DATABASE_URL`. Apply
the dialer assignment fences in this order:

1. Before starting deployment, stop or fully drain every pre-change API task that can dispatch calls or
   write `CallAttempt` rows, including in-flight assignments and long-lived
   streams. Keep those writers stopped through the backfill; a rolling deploy
   alone leaves old writers able to create attempts without the new identity.
   Pause the `ringee.retry-scheduler` schedule until the updated orchestrator
   is running, or deploy the updated orchestrator before enabling campaign
   calls through the new API. Old retry workers must not release locks held
   by new API sessions.
   In either deployment order, drain or finish every pre-change retry execution
   and confirm that no pre-change retry activity can still write before enabling
   campaign calls. Pausing the schedule does not stop runs already started.
2. Apply the required migrations manually, outside GitHub Actions, then deploy
   the API. `packages/database/prisma/required-migrations.mjs` is the
   shared release manifest for runtime packaging and manual verification.
   It stages the assignment columns, separate assignment backfill, reservation
   identity, and stream/callback fences from `migrations-pending/` into Prisma's
   discovery folder. Prisma commits the nullable assignment columns before
   starting the table-wide backfill. Manually verify every required migration record, `AgentSession.reservedAt`,
   `CallAttempt.sessionStartedAt`, `CallAttempt.sessionReservedAt`,
   `AgentSession.eventStreamId`, and the unique `CallbackTask.creationKey` before
   updating any ECS service. AWS deployment builds and rolls out services without
   applying migrations or checking migration history. Prerequisites must be
   verified and applied separately before deploying code that needs them.
   Keep old writers stopped through migration and confirm they cannot resume
   before enabling campaign calls.
3. Deploy the dashboard after the API. If the retry schedule was paused, deploy
   the updated orchestrator before resuming `ringee.retry-scheduler` so cleanup
   uses the same fences.

The browser owns the leg once `call.initiate` arrives. The workspace tracks it by
its own Telnyx call id (chosen before `newCall`, which reports the first state
before it returns) and reads every `telnyx.notification` straight from the
client. A leg that ends before the provider acknowledged it (`trying`) never
reached the server, so the browser reports it with `POST /dialer/abandon`.

A campaign that names an external number (`Campaign.externalNumberId`) dials
through the workspace's own carrier. The gates still run — enablement, credit,
the one-call lease — but rotation and Ringee caller IDs are skipped: the PBX
presents its own caller ID. Once the attempt exists, `prepareCarrierDial` runs
the web dialer's pre-flight (`CallService.prepareExternalOutbound`) with the
attempt id, and `call.initiate` carries the `carrierRoute` the browser dials
(see "Outbound: the web dialer through the customer's carrier"). A refused
pre-flight is a refused dial (`CMP-013`): an unregistered or unreachable carrier
pauses the session, a destination the carrier cannot take defers the lead.

The attempt is stored on the pre-dial's `Call.clientState`, written by the
server. The browser's leg reaches the Call Control application as an incoming
call, so its own `client_state` cannot link it; `claimExternalOutbound` links
the attempt on adoption, and the answered/hangup handlers fall back to the
stored id (`storedCallAttemptId`). A dial the browser abandons sends the
pre-dial's token with `POST /dialer/abandon`, which closes the pre-dial instead
of leaving it to its TTL.

Retries, callbacks and reminders are Temporal Schedules, not campaign-loop work.

### Dispositions

The buttons an agent picks after a call are the campaign's dispositions
(`DISP-004`): the workspace dispositions picked for it, the ones it was seeded
with before workspace dispositions existed, or the workspace's default set.
`lead.assigned` and `disposition.required` carry that list; `POST /dialer/dispose`
takes the picked `dispositionId` (or, from older clients, its `dispositionCode`)
and `CallAttemptService.submitDisposition` writes it to the attempt — with its
canonical outcome in `CallAttempt.dispositionOutcome` — and to the call
(`DISP-005`). What happens to the lead follows the canonical outcome
(`DISP-002`). The manual dialer's post-call view offers the workspace's default
set the same way, through `POST /meetings/call-outcome`.

**Deployment.** Apply
`packages/database/prisma/migrations-pending/20261002180000_workspace_dispositions`
(additive: nullable columns, one empty table, no data rewritten), regenerate the
Prisma client and deploy backend and dashboard together. Then run
`packages/database/prisma/pending-migrations/20261002180100_workspace_dispositions_call_indexes.sql`
by hand with `psql`, statement by statement — never through Prisma: it builds
the `Call` and `CallAttempt` indexes `CONCURRENTLY` and adds the `Call` foreign
key `NOT VALID` before validating it. No workspace gets rows from the migration;
each one's defaults are created the first time it reads its dispositions
(`DISP-003`). Existing campaigns keep their own dispositions until an admin
picks workspace ones.

## Inbound routing

Every inbound call, from every carrier, takes one path:

```
incoming call
      │
      ▼
carrier layer          which number was called, and proof of it
   ExternalCarrierService.identifyInbound   → none | refused | identified
      │                                       (a Ringee DID identifies itself
      │                                        by the number that was dialed)
      ▼
routing resolver       who owns this call
   InboundRouteResolverService.resolve(origin)
      ├─ the number row gives the workspace — never a header or a body
      ├─ InboundRoute, or legacyInboundDestination when there is none
      └─ the destination is loaded and re-verified against that workspace
      │
      ▼
CallService            one Call row, with the decision written on it
      │                inboundRouteId · inboundDestinationType ·
      │                inboundDestinationId · ringGroupId · routedAt
      ▼
router                 ring it
   InboundCallRouterService.routeInboundCall
      ├─ USER            → offer to that user's sessions and devices
      ├─ RING_GROUP      → offer to every available member at once
      ├─ DESK_PHONE      → transfer to the handset (or let the number's own
      │                     assignment ring it)
      ├─ IVR             → not implemented
      ├─ EXTENSION       → resolve the organization membership, then User
      └─ AI_RECEPTIONIST → attach the existing AI Voice Agent to this call
```

**The split is the point.** The carrier layer knows carriers and no
destinations; the resolver knows destinations and no carriers. A new carrier
writes an identification step and nothing else; a new destination writes a
handler and nothing else. Rules: `NUM-004`, `NUM-007`, `NUM-009`, `NUM-010`.

`InboundTransport` is what keeps them apart without pretending the difference
does not exist. It describes the **delivery path**, not the provider:

| Transport       | What it is                                    | Can reach                                                     |
| --------------- | --------------------------------------------- | ------------------------------------------------------------- |
| `ringee_webrtc` | Ringee's shared WebRTC credential connection  | user, ring group, desk phone (by the number's own assignment) |
| `call_control`  | a call parked on the Call Control application | user, ring group, internal extension, desk phone, AI agent    |

A destination the transport cannot reach is refused explicitly — when the route
is written, and again before it rings. Assigning a Ringee number to an AI agent
moves only that number to the Call Control application; BYOC already arrives
there. The original direct routes retain their existing delivery path.

### Ring groups

A `RingGroup` is a named set of members; `simultaneous` is the only strategy.
Ringing one is **not** several calls:

```
caller ──► Call (one row)
             ├─ InboundRingAttempt  Edison   ringing
             ├─ InboundRingAttempt  Pedro    ringing
             └─ InboundRingAttempt  Juan     ringing

Pedro claims  ──► Call.answeredByUserId = Pedro   (one conditional UPDATE)
             ├─ Pedro's attempt  answered
             ├─ Edison's attempt cancelled  +  call.inbound.cancelled
             └─ Juan's attempt   cancelled  +  call.inbound.cancelled
```

- The election is `CallRepository.claimInboundAnswer`: one `updateMany` against
  an unclaimed, live row. Two members answering in the same millisecond on two
  API instances still produce one winner.
- A member claims through `POST /api/inbound-calls/:callControlId/claim`
  **before** answering the media leg. Only a member an attempt exists for may
  claim; everyone else gets 403, and a loser gets 409.
- Members learn they are being rung from `call.inbound.ringing` on the per-user
  realtime channel, and to stop from `call.inbound.cancelled`. The push payload
  a phone receives is unchanged, so a ring group looks to the mobile app exactly
  like a direct call.
- The offer names the caller: the call's own contact (name, job title,
  company, email), re-read inside the call's workspace. A controlled leg gets
  the same from `GET /api/inbound-calls/legs/:callControlId`. A caller with no
  contact is saved as one (`findOrCreateByPhone`, source `inbound-call`) — only
  by the delivery that wrote the call row, and off the ring path, since a CRM
  lookup can take seconds. A withheld caller id is never saved.
- That offer is also what the dashboard presents on. Every browser is offered
  every SIP leg (`DEBT-020`), so a browser's own number list cannot decide
  whose call it is — a group's number belongs to the workspace, not to the
  members being rung. The number check runs only while the realtime channel is
  down, so a dropped courier degrades to the pre-routing behavior instead of
  silencing inbound calls.
- Attempts never create separate Call/history or recording rows. Controlled
  endpoints carry their provider handles and settle actual endpoint cost through
  CreditService using `inbound-leg-cost:<attemptId>`. The original caller's
  telephony and AI usage retain their existing settlement keys.
- On Call Control delivery, the authenticated browser claim verifies that it was
  offered the call; the provider's answer elects the actual endpoint atomically
  with `claimInboundEndpoint`. This includes competing devices of the same user.
  The router bridges the winner and hangs up all other physical legs.
- When the winner hangs up, the caller is hung up with them
  (`inbound-end-<call id>`). The provider's report of the winning leg ending
  sends that command, and so does the dashboard: its hang-up button also calls
  `POST /api/inbound-calls/legs/:callControlId/hangup` for a leg the server
  dialed, so a hangup that never reaches the provider, or a report that never
  arrives, cannot leave the caller on a silent line. Only the member whose
  attempt won can end the caller this way; anyone else's leg ends nothing but
  itself.
- Declining a call that rings one person ends the caller too
  (`POST /api/inbound-calls/:callControlId/decline`, `inbound-decline-<call id>`).
  The device hangs up only its own copy of the call — on the shared credential
  every dashboard has one (`DEBT-020`) — which left the caller ringing. A ring
  group's call, or one somebody answered, is left alone: one member stepping
  away does not end it for the rest.
- A member who leaves the workspace stops being a target on the next call,
  without anyone editing the group.
- The winner owns the call. Once it is answered, `Call.userId` moves to
  `answeredByUserId` (`InboundRingService.assignToAnswerer`), so the call is in
  the history, "Recent calls", dashboard and CRM activity of whoever took it —
  members only see their own calls. A route to one person (user, extension,
  desk phone) is attributed to them from the first ring, so their missed calls
  are theirs too; a group or receptionist call stays with the number's owner
  until a member answers. The move waits for the answer because a redelivered
  `call.initiated` compares the row's owner with its route, and the answer is
  what makes that comparison stop (NUM-010).

### Configuration

`InboundRouteService` and `RingGroupService` are the write side, behind
`@OrgAdminOnly()`:

```
GET    /api/inbound-routes
GET    /api/inbound-routes/:numberKind/:numberId     ringee | external
PUT    /api/inbound-routes/:numberKind/:numberId
DELETE /api/inbound-routes/:numberKind/:numberId     back to the default
GET    /api/ring-groups              POST /api/ring-groups
GET    /api/ring-groups/:id          PATCH  /api/ring-groups/:id
DELETE /api/ring-groups/:id
POST   /api/ring-groups/:id/members  DELETE /api/ring-groups/:id/members/:userId
```

Deleting a ring group deletes the routes that pointed at it: a route naming a
group that is gone would refuse every call to that number, which is an outage
wearing configuration's clothes.

### AI Receptionist

A receptionist is an `AiVoiceAgent` of type `receptionist`, created and
configured on the AI Voice Agents screen like every other type, and selected by
an `InboundRoute`. Only that type can be routed to, and it never places calls
(`AGENT-016`). Routing a number to one is organization-only for now: a personal
workspace in the voice-agent pilot cannot route its numbers to a receptionist
yet, because an inbound leg the AI answers would occupy its owner's single call
(`CALL-001` counts an answered personal inbound call) and a transfer to the
owner needs the per-user browser endpoint only organizations are issued. Both
are deliberate changes still to make; `startInbound` already binds the call to
the whole workspace (owner and null organization in a personal one). `ReceptionistBlueprint` owns its help-first inbound instructions,
greeting and the authenticated directory/transfer tools, so they are part of
the saved assistant. `VoiceAgentService.inboundConfig` composes that
configuration again for each call, so the runtime clock is current.

`VoiceAgentCallService.startInbound` attaches one `AiVoiceAgentCall` to the
existing inbound Call, answers that caller leg, and starts the native assistant
with a stable command id. Questions can be resolved without a transfer.
`VoiceAgentResultService` continues to store the AI transcript and summary on
the existing relationship when the AI conversation finishes. Finishing the AI
conversation does not finish a transferred human call.

Finishing it does finish everything else: the provider ends the conversation,
not the caller's leg, which stays up on the Call Control application. On
`call.conversation.ended`, once the result is recorded,
`InboundRingService.endAfterAssistant` hangs the caller up
(`receptionist-end-<call id>`) unless a handoff is preparing, ringing,
connected or failed, or a person answered. Without it, a caller the assistant
said goodbye to sat on a silent line until they hung up.

`search_directory` reads current organization members, groups and internal user
extensions. The model sees names and logical identifiers only. No matches or
ambiguous matches require clarification. `transfer_to_destination` binds its
identity to the provider-filled call header and the agent's hashed tool secret.
Only entries returned by that call's search are accepted; the destination is
re-resolved immediately before use. No SIP URI or credentials can be supplied.

The transfer stores the requested logical destination on Call and invokes the
same `InboundCallRouterService` on the original Call. `InboundRingService` opens
endpoint attempts on the existing Call Control application and bridges the first
answer. It never creates a second Call. The native assistant is stopped only
once something is ringing — and again, with the same command id, before a
person is bridged — so it never talks over whoever picks up. When nothing can
ring, the transfer is reset and the assistant keeps the caller and says so.
When every endpoint ends unanswered, the transfer is recorded as failed
("Nobody answered the transfer.") and the caller is hung up; there is no
voicemail or return to the assistant in this version.
Original caller, called number, carrier, AI agent, recording and session remain
unchanged. `answeredByUserId` and `answeredByRingAttemptId` record the human winner,
and the call becomes theirs (`Call.userId`, NUM-010). From then on the call's
disposition is the member's: the receptionist's post-call analysis updates only
the agent's own row, never `Call.outcome` (AGENT-006).
Provider and receiving endpoint sessions both resolve to the original Call.
Signed correlation handles receiving-side webhooks from Browser and Desk Phone
without duplicate history or billing.

The dashboard maintains a separate per-user inbound registration using the
existing credential API. Only a server-issued endpoint with a recent ready
heartbeat is eligible; usernames are stored server-side, passwords are returned
only to the authenticated browser. It is issued only to organizations that have
a route delivered this way (an AI receptionist, or a BYOC number routed to a
User, Ring Group or Extension); every other dashboard keeps just the shared
client and asks again every two minutes. The legacy shared client still serves
unmigrated numbers and existing outbound calls (`DEBT-020` remains open there).
Controlled legs send no mobile push: the app has no leg to answer.

Only an AI route holds a Ringee DID on the Call Control application.
`InboundRouteService` moves it there before the route names the agent, and
moves it back — to the desk phone it is pinned to, or to the shared Ringee
connection — when the route is changed or reset, so direct routes keep the
delivery they had. While the AI route exists, pinning, moving or releasing a
desk phone number changes only that fallback, never the number's connection.

Settings / Call Routing, My Numbers and the AI agent detail reuse one assignment
modal. Multiple numbers can select the same agent. Internal extensions are unique
2–6 digit organization membership attributes, edited in a separate modal.
IVR remains unimplemented.

**Deployment and verification:** apply
`packages/database/prisma/pending-migrations/20260922000100_ai_receptionist.sql`
after the existing inbound routing migrations, then regenerate Prisma and deploy
backend and dashboard together. Its `InboundRingAttempt_legacy_endpointKey`
trigger keeps inserts from instances still on the previous client valid during
the rollout; drop it and its function once none remain. Then run
`20260922000200_ai_receptionist_call_indexes.sql` by hand with `psql` — never
through Prisma — to build the stalled-handoff sweep's partial `Call` index
`CONCURRENTLY`. Apply `20260926000100_ai_voice_agent_receptionist_type.sql`
(the `receptionist` agent type) before deploying the backend that offers it. The Call Control application must be configured
as documented for BYOC. Per-user SIP credentials and handsets must accept internal
account calls. No migration of all legacy Ringee numbers is performed.

Before production rollout, use controlled Ringee and BYOC numbers to verify a
knowledge-only conversation, a transfer to User/Group/Extension, simultaneous
Browser and Desk Phone answers, caller hangup during ringing, repeated provider
events, and the resulting transcript, summary, recording and ledger entries.

## Desk phones (SIP)

Behind `DESK_PHONES_ENABLED`. Outbound desk-phone calls are bridged by Telnyx
with a hard `time_limit_secs` (`DESK_PHONE_MAX_CALL_MINUTES`, default 120) so an
unattended phone cannot run up unbounded spend; at a balance at or below
`LOW_BALANCE_USD` the limit is the five minutes of `BILL-010`. The real cost
settles from `call.cost`. `SipDeviceService` and `DeskPhoneCallService` are the
only services that inject `TelnyxService` directly.

```
handset dials ─► leg A parked on the device's credential connection
call.initiated (A) ─► gates ─► transfer A → PSTN   (command_id desk-bridge-<A>)
                                 └─ opens leg B, stamped with
                                    target_leg_client_state {source: sip_device, leg: bridge}
call.initiated (B) ─► recognized by that state and left alone
call.cost (A)      ─► call-cost:<call id>                 (the row's own leg)
call.cost (B)      ─► desk-phone-bridge-cost:<call id>    (found by call_session_id)
```

- **Every connection needs `call_cost_in_webhooks: true`.** Without it Telnyx
  sends no `call.cost`, and nothing else prices a desk-phone call: none was
  billed until 2026-12-04, when the existing connections were patched.
  `createDeskPhoneConnection` sets it, and points `webhook_event_failover_url`
  at the same desk-phone endpoint.
- **The transfer opens a second leg on the same connection.** Its
  `call.initiated` arrives at the desk-phone webhook like a new dial; only
  `target_leg_client_state` tells them apart (`client_state` on the transfer
  reaches leg A's later webhooks, not leg B's). Taken for a dial, it was
  transferred again — Telnyx 422 "Call not answered yet" — and on a personal
  phone it left a dial slot that refused the owner's next call.
- **Both legs are billed** (Telnyx CDRs, 2026-12-04): A carries a trunking
  minute; B the termination minute plus the Call Control fee. See
  [BILLING.md](BILLING.md).
- The desk-phone webhook acknowledges a failed event, except `call.cost`: a cost
  that did not settle is answered with an error so Telnyx redelivers it.

## Webhook delivery

A Telnyx event the primary URL did not take is redelivered to the failover URL
(`meta.attempt` > 1). That is the same event: `/api/call/webhook/failover` runs
the same handler as `/api/call/webhook`. Until 2026-12-04 it only logged the
body, and every `call.cost` and hangup that reached it was lost.

The usual reason a primary delivery fails is the load balancer, not the API: the
ALB keeps idle connections for 120 s and reuses them, so a Node server closing
idle connections sooner (its default is 5 s) gets an intermittent 502 that never
reaches the application. `applyHttpServerTimeouts` (`apps/backend`) keeps Node's
keep-alive above the ALB's; any other service behind the ALB needs the same.

## External carriers (Bring Your Own Carrier)

An organization can connect its own carrier or PBX. Each SIP extension is a
Telnyx **UAC connection** (`ExternalSipEndpoint.providerConnectionId`): Telnyx
registers _to_ the PBX as that extension. External numbers
(`ExternalPhoneNumber`) belong to an endpoint, and several can share one.
`ExternalCarrierService` owns all of it; provider calls go through
`TelephonyService`. Rules: `NUM-007`, `NUM-008`.

### Connection lifecycle

The customer enters only their carrier's settings. Everything else on the UAC
is Ringee's, set by `TelnyxService` (`telnyx.uac.ts`), and nobody configures
anything in Mission Control.

```
save extension ─► ExternalSipEndpoint row (UUID, encrypted SIP password)
  synchronize
    lookup by reference ringee-byoc-<id>     skipped on the very first save
    syncStatus = pending                     durable before any POST
    POST (no ID) | PATCH (ID)                the complete desired state, below
    GET + compare  (verifyCarrierConnection) → providerFqdn, syncStatus = synced
    registration check                       → registrationStatus; never fails the save
```

| UAC field                                        | Source                                                                                                                                          |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `connection_name`                                | `ringee-byoc-<endpoint id>`: the recovery key                                                                                                   |
| `active`, `sip_uri_calling_preference: internal` | fixed                                                                                                                                           |
| `user_name`, `password` (Internal UAC)           | derived per connection with the `carrier_uac` key, from `SDK_SIGNING_SECRET` or, when unset, `APP_ENCRYPTION_SECRET`; never stored, never shown |
| `internal_uac_settings.destination_uri`          | `<signed route key>@<Call Control app subdomain>.sip.telnyx.com`, from the first save                                                           |
| `external_uac_settings.*`                        | the customer's form; an unset auth username, from user or outbound proxy is sent as `null`, never `""`                                          |

- **Rotating the signing secret** (`SDK_SIGNING_SECRET`, or
  `APP_ENCRYPTION_SECRET` when it is the one in use) changes every
  connection's internal credentials and every route key, so inbound calls stop
  verifying until each extension is synchronized again; do that for every
  extension right after rotating. Call keys only live for a pre-dial's two
  minutes: a rotation only fails pre-dials in flight.
- **Telnyx requires the Internal UAC username, password and SIP URI.** A UAC
  created without them is accepted and then rejected by its next update
  (`int_username is required`, `SIP URI is required`). Every connection is
  therefore created complete, before any number exists — the inbound route
  does not wait for a desk phone to be chosen.
- **Every PATCH carries the whole desired state** (PATCH is partial on Telnyx),
  so an edit to the carrier settings cannot drop the internal routing. The
  password cannot be read back, so the internal credentials are re-sent only
  when the connection's `user_name` is not Ringee's — which also repairs a
  connection created before they were managed. A 409 ("a previous update is
  still in progress") is retried after 1, 2 and 4 seconds.
- **`synced` means verified**: the connection read back is active, internal-only,
  named after the endpoint, holds Ringee's `user_name` and routes to the
  endpoint's route key. It says nothing about the PBX.
- **Retry converges.** An endpoint with an ID is PATCHed. One without is looked
  up by reference before anything is created, so a connection Telnyx kept after
  an error or a timeout is adopted, not duplicated. A lookup miss creates only
  when the last create was refused outright (`error`), or when an uncertain one
  is older than `UNRESOLVED_CREATE_SETTLE_MS` (2 min); before that the retry is
  refused rather than risk a second UAC. Deleting follows the same rule.
- **Routing a number to a desk phone** verifies the connection and
  re-synchronizes it only when it is not complete (one synchronized before
  inbound was part of every connection, or changed in Mission Control).
- **Registration is separate from synchronization.** `syncStatus` is Ringee's
  configuration of the provider; `registrationStatus` is Telnyx's registration
  with the PBX, which happens on its own time. It is read from
  `GET /v2/sip_registration_status?credential_type=uac_external_credential&connection_id=<id>`
  — the source Mission Control shows: `sip_registration_status` (`registered`,
  `trying`, `failed`, `unregistering`, `connection_disabled`, `unknown`),
  `registered`, and `last_registration_response`. `registered` is believed only
  when the status and the flag agree; the PBX's last answer is kept in
  `providerStatus` (`failed (401 Unauthorized)`). **Do not use** the documented
  `POST /uac_connections/{id}/actions/check_registration_status` (410 Gone for
  every connection, even a deleted one) or the connection's own
  `registration_status` (stays `Not Registered`, `registration_status_updated_at`
  null, while the connection is registered). Reading either made every dial
  pre-flight fail — first as "carrier unavailable" (502), then as "not
  registered" (409).
- **Diagnostics.** A failed `/uac_connections` request logs method, path,
  status and each Telnyx error's code, title, detail and `source.pointer`. Every
  value sent under a password-like key is redacted from that text, and text
  that still contains a fragment of one is withheld. `ExternalCarrierService`
  logs which step failed (`create`, `update`, `verification`,
  `registration check`) with the provider status. A misconfigured Call Control
  application is logged with the check it failed.
- The SIP username must match Telnyx's `external_uac_settings.username` format
  (4–256 letters, digits, `-` or `_`, starting with a letter or digit); it is
  validated before anything is saved.

### Outbound: the web dialer through the customer's carrier

The browser never addresses the carrier. It calls Ringee's own Call Control
application; the server sends that call on to the carrier connection. Campaign
dials take the same path; only the pre-flight is started by the dialer
orchestrator instead of `/caller-id-rotation/resolve` (see "Campaigns").

```
dialer, external number selected
  POST /caller-id-rotation/resolve { source: "external_carrier", fallbackNumberId }
    ConcurrentCallGuardService.requestDial          (an organization call: allowed)
    CallService.prepareExternalOutbound
      ExternalCarrierService.resolveOutbound        org member · number active · endpoint synced
        ├─ checkCarrierRegistration                 must be `registered`
        └─ getCarrierDialDestination                UAC active + internal, FQDN refreshed
      Call row: pending · outbound · from = external number · to = destination
                externalCarrierId + externalSipEndpointId
      ExternalCarrierService.outboundEntry          sip:<call key>@<app subdomain>.sip.telnyx.com
    ← { destinationUri, callToken, callId }         no carrier, no number, no credentials
browser: placeCall({ carrierRoute })   same TelnyxRTC client; no caller ID or identity
                                       headers; X-Ringee-Byoc-Call-Id: <signed token>
   │
   ▼  Telnyx reports the browser's call only as leg B, on the Call Control app
leg B  call.initiated (incoming, to = <call key>@<app subdomain>, token header) ──►
       bridgeExternalOutbound: key → row · token names the same row · pending, ≤ 2 min ·
       destination from Ringee's records only: sip:<to>@<providerFqdn> ·
       credit + one-call backstops · atomic claim: B is the call (ordinary lifecycle,
       billed once) · one carrier leg per pre-dial (Redis claim) ·
       transfer B → leg C  (C marked `carrier_outbound_bridge`, early media on)
leg C  Call Control → UAC FQDN ──► customer's PBX ──► their carrier ──► destination
```

- **Why not dial the UAC from the browser.** Verified on a live call
  (2026-09-23): Telnyx sends a WebRTC leg addressed `sip:<E.164>@<UAC fqdn>` to
  the PSTN, not to the connection (`flow_destination: non_telnyx_pstn_number`),
  and rejects it for its missing caller number (`D35`, SIP 403). Its
  `call.initiated` reports `to` as the bare number, so the host it was dialed to
  cannot be checked either. The same address dialed **from Call Control**
  reaches the PBX: a `POST /calls` to it rang the destination through the
  customer's carrier, presenting the customer's number.
- **The call key** (`signCarrierCallKey`) is `rco` + call id + MAC, letters and
  digits, never a number. It names one pre-dial and nothing about the carrier;
  it is MAC'd under its own label, so it never passes as an inbound route key.
- **The server chooses the destination.** Leg C goes to the row's own number on
  its own endpoint's stored FQDN, re-read from the database at transfer time.
- **Number format follows the carrier.** An external number is saved as the
  admin writes it — international, with or without the `+` — because some
  carriers refuse one form. The `+` is the only thing kept: leg C's transfer
  `from` is the external number as saved, and the destination in its SIP URI
  is written the same way (`inCarrierFormat`) — a number saved without `+`
  never gains one on its way to the carrier. Everything else in Ringee stays
  E.164: the `Call` row, the numbers the dialer lists, and inbound `toNumber`. One number may exist once per organization under either spelling
  (checked on save; the unique index only sees one).
  One transfer per pre-dial: a second leg dialed with the same key is hung up,
  and a redelivered webhook changes nothing.
- **Leg B is the call.** Verified on a live call (2026-09-23): the browser's
  call to the application's subdomain has no Call Control leg of its own on
  the WebRTC connection — Telnyx reports it only as the application's incoming
  leg, which carries the browser's `X-Ringee-Byoc-Call-Id`. So B is bound to
  the row (`claimExternalOutbound`, the same gates as `adoptExternalOutbound`)
  and its webhooks run the ordinary lifecycle: answered, hangup, and the one
  debit (`call-cost:<call id>`; Telnyx prices it as `telnyx_subdomain_cc_app`).
  Only leg C carries `carrier_outbound_bridge` client state; its webhooks,
  `call.cost` included, are recognized and never billed or recorded. Should
  Telnyx ever report the browser's side as a leg of its own and it is bound
  first, B only relays it — same `call_session_id` required — and is marked
  too.
- **The browser names the call by the pre-flight's id, never by its leg.** The
  row is bound to B, so the browser's own `telnyxSessionId` does not find it.
  The pre-flight returns `callId`, and `handleCall` puts it in the call store
  before placing the leg, so the post-call outcome, a meeting booked from it
  and the transcript all reach the row. Looked up by session instead, every
  outcome on these calls was lost: 35 answered calls in one workspace,
  none with an outcome, all counted as unanswered by the dashboard.
- **Failures.** A carrier leg that ends unanswered (busy, declined,
  unreachable) leaves B parked on the application: the server hangs it up and
  stores the cause on the row. After an answer both legs end together. A
  transfer that cannot start hangs B up with the reason on the row. A refused
  B is hung up with the `entry` mark, so its later webhooks are recognized.
  Pre-flight errors reach the user as fixed copy (`use.call.ts`); SIP codes on
  hangup through `carrierCallFailure` (`@ringee/dialer-core`).
- UACs keep `sip_uri_calling_preference: internal` and the application keeps
  `only_my_connections`: only connections on Ringee's account can reach either.
  A leg dialed straight to a carrier host, or carrying a call key without its
  token, is hung up.
- The PBX presents the caller ID configured for the extension; a carrier leg
  carries no Ringee identity headers.
- **Verified on the first live call (2026-09-23):** B reaches the application
  (`flow_destination: telnyx_subdomain_cc_app`) with the key in `to` and the
  token header; C reaches the PBX (`non_telnyx_sip_uri`); B and C share one
  `call_session_id`; audio, ringback and the far end's answer reach the
  browser.

### Inbound: the customer's PBX to a desk phone

```
caller → carrier → PBX → extension registered by the UAC
  → UAC Internal SIP URI  <signed route key>@<Call Control app subdomain>.sip.telnyx.com
  → Call Control application → call.initiated (inbound)
      ExternalCarrierService.identifyInbound        the carrier half, and it stops here
        key verifies → endpoint synced and active → called number:
          the extension's only number, or the one the PBX named in X-Ringee-Called-Number
          then require that number to be active
        → identified { organization, external number, carrier, endpoint } | refused | none
      InboundRouteResolverService                   who owns the call (as for any number)
      InboundCallRouterService → the destination's handler
        DESK_PHONE (DeskPhoneDestinationHandler):
          transfer → sip:<desk phone SIP username>@sip.telnyx.com
          command_id per call · new leg marked with the call's signed id
  desk phone leg:  answered            → the call is answered once, answer automation once
                   hangup, caller up   → the caller's leg ends; the PBX decides what follows
  phone's own connection webhook: the marked leg is not recorded a second time
```

- Explicit routes can target a User, Ring Group, internal Extension or AI agent
  through the common controlled transport. The default without an explicit
  route remains the pinned desk phone, if any.
- The Internal SIP URI uses the SIP subdomain the Call Control application is
  configured with, read from the API on every synchronization. Configuration
  fails closed — no UAC is created or updated — unless that application accepts
  calls only from this account's connections and delivers its webhooks to
  `/api/call/webhook` on the configured `BACKEND_URL` origin.
- `providerFqdn` (`<x>.uac.telnyx.com`) and the Internal SIP URI are different
  things. The FQDN is how Ringee's legs reach the PBX _through_ the UAC
  (outbound); the Internal SIP URI is where Telnyx delivers what the PBX sends
  _to_ the UAC (inbound).
- The route key is `rcr` + endpoint id + a truncated HMAC — letters and digits,
  which every Telnyx SIP URI field accepts. Every connection on the account can
  call the application's subdomain, so the key, not the address, proves which
  PBX a call came from.
- Choosing a desk phone for a number opens that phone's SIP URI to this
  account's connections (`sip_uri_calling_preference: internal`): the transfer
  reaches it that way.
- Ambiguity is refused, never guessed. A refused carrier call is hung up and
  logged, and leaves no history row.
- Ringee numbers keep their inbound path untouched: `identifyInbound` returns
  `none` for anything that is not a route-key call on the Call Control
  application, and the number is resolved as it always was.
- A desk phone rings for up to 120 s, longer than a PBX usually rings an
  extension, so the PBX's own timeout and voicemail still apply.

**PBX requirements.** Route each external number to the extension the UAC
registers. When several numbers share an extension, add
`X-Ringee-Called-Number: <dialed number>` (international, `+` optional) to the
INVITE sent to that extension; without it those calls are refused.

**UAC SIP subdomain (verified 2026-09-23).** Telnyx documents Telnyx → PBX
traffic as using the UAC's own `inbound.sip_subdomain`, but that subdomain
receives calls `from_anyone`, and a PATCH of
`inbound.sip_subdomain_receive_settings` (or the top-level field) is answered
200 and ignored. Ringee never dials it; outbound uses the UAC FQDN from Call
Control (above).

**Not yet verified against a live call:** whether a PBX's `X-` header survives
the UAC into `call.initiated.custom_headers`. Enforced fail-closed; refusals
log the routing reason without exposing credentials. The route key proves which
UAC a call came through, not that the PBX sent it, because the UAC's SIP
subdomain accepts calls from anyone (above).

### Deployment checks

1. Apply the base BYOC migration and then
   `20260917010000_external_carrier_outbound_calls`,
   `20260917020000_external_number_desk_phone_routing` and
   `20260920000000_inbound_routing` from
   `packages/database/prisma/migrations-pending`, using the deployment's existing
   migration process. Regenerate the Prisma client before building the backend.
   The routing migration is additive: every existing number has no `InboundRoute`
   and therefore keeps the behavior it has today (`NUM-009`).
   Then run `packages/database/prisma/pending-migrations/20260920000100_inbound_routing_call_indexes.sql`
   by hand with `psql`, statement by statement — never through Prisma. It builds
   the three `Call` indexes `CONCURRENTLY` and adds their foreign keys `NOT VALID`
   before validating them, so `Call` stays writable during live calls.
2. Verify `DESK_PHONES_ENABLED`, `TELNYX_CALL_CONTROL_APP_ID`, `BACKEND_URL`,
   webhook signature verification and the shared signing secret across backend
   replicas. The Call Control application must be active, have a SIP subdomain,
   receive only this account's connections and use this environment's webhook.
   **No extension can be created or synchronized until it does** — every UAC now
   carries its Internal SIP URI from the first save; the failed check is logged.
3. Synchronize each existing extension (Edit → Save, or Retry connection). That
   gives connections created before this lifecycle their Internal UAC
   credentials and SIP URI, clears optional fields that were sent as `""`, saves
   the generated host and verifies the result before marking the extension
   synchronized. Endpoints left in `error` with a provider ID converge the same
   way; nothing is recreated. Confirm registration and assign the external
   number to an enabled desk phone whose owner still belongs to the
   organization.
4. For multi-number extensions, configure `X-Ringee-Called-Number` even when only
   one assigned number is active. An unidentified call must not be delivered to
   another DID when a number is disabled.
5. Validate an outbound call and an inbound call with a controlled PBX/handset:
   audio, DTMF, caller identity, busy/no answer, hangup from either end, a single
   history row and a single ledger debit. Verify the two provider payload details
   above before enabling the route broadly. Automated tests do not establish
   SIP/media interoperability.

The existing stale-call sweep closes external pre-dials after their two-minute
authorization expires if the browser disappeared without abandoning them. The
expiry write competes atomically with adoption and cannot close an already
bound leg. A cost webhook that beats adoption receives a retryable response,
so it is settled after the call exists, using the existing ledger idempotency key.

## AI voice agent calls

A different shape of call: the provider runs the conversation, and nobody is on
Ringee's end of it. Starting one requires a workspace with AI Voice Agents
access — every organization, or a personal workspace enrolled in the pilot
(AGENT-011) — regardless of whether REST, the CLI or MCP triggered it. A
personal workspace's agent call settles against its own personal balance, the
workspace persisted on the call (BILL-020), whichever workspace its owner has
open later.

```
POST /api/ai-voice-agents/:id/calls   (or the API / CLI / MCP — one path)
        │  VoiceAgentCallService.startCall
        │  canCall · DNC · balance · caller ID · variable validation
        ▼
provider places the call  ──►  Call row (source = "ai_voice_agent") + AiVoiceAgentCall
        │
        ├─ call status callback   ──► token-authenticated route, binds the leg
        │                             and settles the Call row on completion
        ├─ machine-detection verdict ► the same route and token (AGENT-026)
        ├─ analysis callback       ──► token-authenticated route: summary /
        │                             outcome / sentiment / extracted data
        └─ call.conversation.ended ──► the ordinary signed webhook, normalized
        │
        ▼
ringee.voice-agent-sweep  ──► BOTH halves of the cost (BILL-020), and the
                              recording and transcript (REC-005), read from
                              the provider's own records
```

Consequences worth keeping:

- The agent's call **occupies nobody** (CALL-003). It is server-originated, and
  counting it would lock its owner out of their own dialer.
- The tools the agent calls mid-conversation come back into Ringee on `@Public()`
  routes that carry the agent's shared secret and take the call's identity from
  a provider-filled header, never from the model (AGENT-003).
- The booking tool uses `CalendarService.getBookableSlots`, which fails rather
  than inventing availability (AGENT-002). Which calendar it reads is resolved
  server-side from the agent row and pinned to the call, so the model cannot
  name one and editing the agent mid-call cannot move the booking (CAL-001).
- **An agent call is never priced by a webhook.** `call.cost` and
  `call.recording.saved` are events of the _calling application_ an agent's
  calls go out through, not callbacks of the call, so the per-call
  `StatusCallback` never sees them. Nor can they be routed to
  `/api/call/webhook`: a TeXML application only has `status_callback`, which
  delivers `application/x-www-form-urlencoded` TeXML callbacks (`CallSid`,
  `CallStatus`, …) — not the Call Control JSON envelope that route verifies and
  normalizes. Every agent call priced this way is priced at nothing.
- **`VoiceAgentBillingService` reconciles instead.** It reads the provider's own
  usage records, keyed by the control id Ringee writes down when it places the
  call, so settlement is replayable and depends on no delivery. One agent call
  is billed as three provider record types, each tagged with only the handle
  its own subsystem knows about — get the handle wrong and the answer is a
  confident, empty "free":

  | Record type          | Handle it carries      | What it is                       |
  | -------------------- | ---------------------- | -------------------------------- |
  | `sip-trunking`       | `call_control_id`      | the voice leg → `Call.totalCost` |
  | `ai-voice-assistant` | both                   | the conversation engine          |
  | `inference`          | `conversation_id` only | the model tokens                 |

  The voice leg shares the cost webhook's ledger key (`call-cost:<call id>`) and
  its `totalCost` marker, so whichever path arrives first prices the leg and the
  other cannot charge for it twice. The AI half keeps its own claim
  (`costSettledAt`) and margin (`AI_VOICE_AGENT_PROFIT_MARGIN`).

- **Either provider handle is enough to settle a call.** `providerConversationId`
  is only ever written by the conversation webhook. `listUnsettled` once required
  it, which hid every call whose webhook never arrived — permanently, and
  silently, because those are exactly the calls nothing else would price. The
  sweep now backfills the conversation id from the records themselves.
- **The call's own timeline is reconciled too, not waited for.** Nobody is on
  Ringee's end of an agent leg, so the status callback is the only thing that
  would ever move `Call.status` — and an agent call that never gets one sits at
  `pending` for the rest of its life with no duration, no answer time and no
  outcome, while the stale-call sweep passes over it (it only reaches calls that
  got as far as `ringing`). The `sip-trunking` record that prices the leg also
  dates it: `started_at`, `finished_at`, and `call_sec` — time **connected**,
  which is zero on a leg that was refused and is what tells a real conversation
  apart from an attempt that still billed a minute. So the pass that settles the
  money closes the row, and a call whose money is already settled is swept for
  that reason alone (`listUnsettled`, bounded by a stalled-call window).
  `Call.answeredAt` has to be written there as well: absent, `completeCall`
  auto-dispositions the call as `no_answer` — on a call that just held a full
  conversation.
- **An agent leg's recording is found by `call_control_id`.** The session id is
  reported only on an event Ringee may never receive, so a recordings lookup
  keyed on it answers "none" for calls that were recorded perfectly well. The
  control id is written down the moment the leg is placed. The session handle is
  worth keeping when it does surface — on the recording, on a callback, or in a
  conversation's metadata — but nothing may depend on having it.
- **A conversation id resolves back to its call.** Post-call analysis names the
  conversation and nothing else, and `providerConversationId` is written by the
  conversation webhook — the one delivery that may never arrive. On a miss the
  conversation is read from the provider (`GET /ai/conversations/{id}`), whose
  `metadata` carries `call_control_id`, `call_session_id` and `call_leg_id`.
  Without that second look an analysis arriving before the sweep bound the
  conversation is dropped, and it is delivered once or lost (AGENT-009).
- The outbound voice profile (`TELNYX_OUTBOUND_VOICE_PROFILE_ID`) is still
  Ringee's to pin on the calling application, on every save and before every
  dial — that one the provider does honour.
- The provider's `call_sid` for a TeXML call **is** the call control id, so the
  `Call` row is bound the moment it is created. An event that lands before the
  first status callback is looked up by control id and would otherwise be
  dropped.
- **Post-call analysis is delivered or it is lost** (AGENT-009). The provider
  runs it minutes after the conversation ends and exposes no endpoint to read a
  finished conversation's results back, so the analysis group carries Ringee's
  own callback URL — set at creation and re-sent on every save, which is what
  recovers agents whose group was created before there was a callback. The
  results name the conversation and nothing else: no call handle, which is why
  they cannot ride `/api/call/webhook`, whose normalizer drops any event with no
  `call_control_id`.
- **The agent's clock is call-time context, not saved configuration**
  (AGENT-013). Its prompt references `current_datetime` and `agent_timezone`;
  every dial refreshes both from the agent's selected IANA time zone, so public
  API and dashboard calls interpret “today” and “tomorrow” identically.
- Agent calls publish the same applicable Custom Integration events as other
  calls. The status callback emits the terminal event, post-call analysis emits
  `call.outcome.updated`, a successful booking emits `meeting.created`, and the
  artifact sweep emits `recording.ready` after the recovered recording is
  durably stored. Each path uses the outbound outbox's replay-safe dedupe key.

### One agent continuing another's call (AGENT-021)

A reminders agent whose contact cannot attend can hand **the same call** to the
workspace's scheduling agent — the organization's, or the personal owner's own. No second call is placed, and no Call Control
command is issued on the TeXML call: Telnyx documents that commands on a call an
assistant runs conflict with it, and its AI-to-AI mechanism is a `handoff` tool
on the handing assistant, decided by its model
([agent handoff](https://developers.telnyx.com/docs/inference/ai-assistants/agent-handoff)).
Ringee configures that tool (`VoiceAgentTool` kind `handoff`, `voice: "own"`
→ Telnyx `distinct`) with the one destination the workspace authorizes, and
re-syncs it at dial time when the provider holds another, the same one under
an old name, or another voice (`VoiceAgentAssistant.handoffAssistantIds`,
`handoffAssistantNames`, `handoffVoice`). The same dial re-syncs the
destination when its instructions lack its blueprint's leading section
(`VoiceAgentAssistant.instructions`, `buildLeadingInstructions`): a
destination dials nothing itself, so nothing else would. A destination whose
own assistant cannot be verified at that moment is handed nothing: the
reminders assistant is re-synced without the handoff for that dial.

What the provider documents, what the first real Ringee calls showed
(2026-11-03, three test calls in `unified` mode), and what Ringee does with it:

| Fact after a handoff     | Documented / observed                                                                                                                                                                           | What Ringee does with it                                                                                                                |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| The call                 | Same phone call; the conversation "changes hands". Observed: one conversation, whose `metadata.assistant_id` becomes the list of both assistants                                                | One `Call`, one `AiVoiceAgentCall` root, participants as children                                                                       |
| The conversation         | One conversation per phone call; the event socket stays on the original                                                                                                                         | Usage, transcript and insights keyed on the root's conversation                                                                         |
| Tools                    | Each assistant has its own tools. Observed: the destination's tool calls carry `{{call_control_id}}`; its first one bound the handed meeting                                                    | The destination's tools carry its own secret and the call header                                                                        |
| Who holds the call       | `telnyx.assistant.handoff` on the WebSocket event stream (not subscribed)                                                                                                                       | The destination's first authenticated tool call is the proof (`grantFor`)                                                               |
| What the destination saw | Documented: "full conversation history". Observed: it takes the source's turns as its own, and the source call's dynamic variables render into its prompt (the reminder's `additional_context`) | Its leading section says whose turns those were and that the call's context is not its task; its first action is `get_handoff_context`  |
| How it opened            | `unified`: it "continues without announcing the transition"; observed, it spoke as the source (re-ran the reminder, repeated "I'm passing you to …") and its greeting was not replayed          | `distinct`, documented to open "Hi, this is Sarah from billing"; the leading section and the context name it. Unverified on a real call |
| Cost                     | Not documented per participant                                                                                                                                                                  | Settled at the root, once; extra conversations on the leg are added, never allocated                                                    |
| Insights                 | Not documented                                                                                                                                                                                  | The root's accepted; a participant's applies summary/sentiment/extraction, never outcome                                                |

One more observation: a source model that ended its turn after announcing the
handoff left the person in silence until they spoke, so the speech instruction
asks for the sentence and the handoff tool in one reply.

Language: the agent that takes over speaks with its own configured voice, so
it must be configured for the conversation's language — its voice, prompt and
transcription are its own. The reminders agent still speaks its configured
voice language — it does not choose the contact's language from earlier calls.

### Answering-machine detection (AGENT-026)

An outbound agent call asks the provider whether a person or a machine
answered, so the agent does not hold a conversation with a voicemail box. It is
on for every outbound agent (`AiVoiceAgent.amdEnabled`, default true) while the
deployment switch `AI_VOICE_AGENT_AMD_ENABLED` is on; a receptionist and every
inbound call are untouched. The mode (Standard or Premium) is the agent's own.

What the provider documents, checked 2026-12-08, and what Ringee does with it:

| Provider fact                                                                                                                                                                                                                                                                                    | What Ringee does with it                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /texml/ai_calls/{id}` takes `MachineDetection` (`Enable`, `Disable` default, `DetectMessageEnd`), `DetectionMode` (`Regular` default, `Premium`, `PremiumCallScreening`), `AsyncAmd` (default false: the call waits for the verdict), `AsyncAmdStatusCallback` and its method              | `MachineDetection=Enable`, `AsyncAmd=true`, `DetectionMode` `Regular` (Ringee's Standard) or `Premium`, the verdict posted to the call's own status route               |
| The assistant's `telephony_settings.voicemail_detection.on_voicemail_detected.action` is `stop_assistant`, `leave_message_and_stop_assistant` or `continue_assistant`; `voicemail_message` is `type: message` (fixed text) or `prompt`. These "only apply if AMD is enabled on the Dial command" | End call, leave a voicemail and continue map onto the three actions; a message is always `type: message` with the owner's words. Written on every assistant save        |
| "Recommended settings: MachineDetection=Enable, AsyncAmd=true, DetectionMode=Premium" — a recommendation, not a requirement                                                                                                                                                                      | Standard is the default because it costs less; Premium is offered beside it                                                                                             |
| The asynchronous verdict carries `AnsweredBy` (`human`, `machine_start`, `machine_end_beep`, `machine_end_silence`, `machine_end_other`, `fax`, `unknown`), `CallSid` and `MachineDetectionDuration`, and no `CallStatus`                                                                        | Folded into `human` / `machine` / `fax` / `unknown` in the adapter (`toAnsweredBy`); anything else is `unknown`. With no `CallStatus`, it never moves the call's status |
| Detail records list `amd` as a record type of its own (`AmdDetailRecord`: `call_session_id`, `call_leg_id`, `cost`, no `call_control_id`); the voice pricing page lists Standard $0.002 and Premium $0.0065 per call                                                                             | Charged at that published price × `CALL_PROFIT_MARGIN` once a verdict exists, by the agent settlement sweep (BILL-023)                                                  |

How it fits the call's lifecycle:

- **Where the request is made.** `VoiceAgentCallService.placeLeg` is the only
  place an outbound agent leg is requested, for the inline start and the queued
  dispatch alike. Whether to ask, and in which mode, is pinned on the agent call
  (`amdMode`) in a write each path already makes before anything is sent, and
  the request is built from that row — so the request, the verdict and the
  charge cannot disagree about a call. A queued call follows the agent as it is
  when it is dispatched.
- **The assistant's side.** The reaction lives on the assistant, not the call:
  `composeConfig` adds it whenever detection applies, and omits it otherwise —
  Telnyx replaces `telephony_settings` whole, so an omitted block is the
  provider default exactly as every agent had it before. `ensureToolEndpoints`
  compares the stored reaction before each dial and re-syncs an assistant that
  lacks it — every agent, the first dial after the switch is turned on, and one
  that reports no `telephony_settings` at all — and never re-syncs anyone when
  detection does not apply. A call whose assistant could not be verified or
  re-synced goes out without detection, as calls did before it, and nothing is
  charged for it. The browser test toggle carries the block through its own
  `telephony_settings` write.
- **The verdict.** `AsyncAmdStatusCallback` is the call's status URL, so the
  verdict is authorized by the call's own token (`applyStatusCallback`). The
  first verdict is stored (`AiVoiceAgentCall.answeredBy`) and a replay changes
  nothing. A machine or a fax sets the call's outcome to `no_answer` — what
  agent calls already report a voicemail as (`event-spec.ts`), so no
  integration sees a new value — unless a tool recorded a meeting, a callback or
  a meeting action, checked by the outcome writes themselves so one that lands
  mid-write stands. `human` and `unknown` change nothing. The verdict and the
  charge are shown on the call detail, in the agent's call list and in call
  history.
- **Out of order.** The verdict normally lands seconds after the answer, before
  the terminal status callback and long before post-call analysis; analysis
  cannot override `no_answer` (AGENT-006 guard). A verdict delivered late is
  still stored and still charged: `listUnsettled` keeps the call until its
  detection is debited (`amdDebitedAt`).
- **Unanswered calls** run no detection: no verdict, no charge, the existing
  no-answer path unchanged.

Still to be confirmed on a staging call before the switch is turned on in
production, because none of it can be read from the documentation: that
`stop_assistant` hangs up a TeXML AI call rather than leaving it silent; when a
left message starts relative to the greeting's beep with `MachineDetection=Enable`
(the documented recommendation) in each mode; the exact verdict values Premium
reports on this endpoint; and the `amd` detail records the provider writes for
these calls (BILL-023).

Rollout: apply `migrations-pending/20261208120000_ai_voice_agent_machine_detection`,
deploy the API and the orchestrator, then turn `AI_VOICE_AGENT_AMD_ENABLED` on
(both apps read it; restart both). Turning it off is the emergency stop: calls
go out exactly as before at once, and no assistant needs touching.

### Voice delivery and turn-taking

`telnyx.voice-agent.mapper.ts` owns these provider settings for both assistant
creation and updates. Ultra voices (`Telnyx.Ultra.*`) enable `expressive_mode`;
other tiers and an unset voice keep their existing behavior. Telnyx documents
Ultra's expressive delivery in its [voice assistant guide](https://developers.telnyx.com/docs/inference/ai-assistants/no-code-voice-assistant).

Every voice also gets `tool_call_audio` — Telnyx's predefined `typing` sound at
volume `0.5` — so the caller hears someone looking something up instead of dead
air while a tool runs. The [assistant reference](https://developers.telnyx.com/api-reference/assistants/create-an-assistant)
documents it on the assistant; the `ai_assistant_start` command's voice settings
do not list it, and that override replaces the stored object whole. An inbound
receptionist call therefore sends `toCallVoiceSettings` (voice and expressive
mode only) and plays no tool sound, until a staging call proves the command
accepts the field. `background_audio` (`office`) and `noise_suppression` are
deliberately not set: the first is a product choice, the second is a separate
per-leg-minute charge on Telnyx's price list, and nothing shows it lands in the
three usage record types the agent settlement sums (BILL-013) — verify that
before turning it on.

How an agent _speaks_ — short turns, varied acknowledgements, a line before a
lookup, words written for the ear — is a prompt section Ringee composes into
every agent, `VOICE_AGENT_DELIVERY_INSTRUCTIONS` (AGENT-024).

Flux receives an explicit starting profile: `eager_eot_threshold: 0.3`,
`eot_threshold: 0.7`, `eot_timeout_ms: 3000`. Eager processing prepares a reply
before the final turn decision and can increase inference usage. The timeout
limits silence when turn confidence is insufficient; it is not a mandatory
three-second response delay. Language selection is preserved, and the Nova-3
fallback receives none of Flux's turn-taking parameters.

The [current transcription guide](https://developers.telnyx.com/docs/inference/ai-assistants/transcription-settings)
lists Portal defaults of `0.4 / 0.8 / 5000`; Ringee's more responsive profile is
a tuning choice, not a claim about provider defaults. That guide describes
`smart_format` and `numerals` for non-Flux Deepgram models, while an older
`/transcription-settings/index` page groups them with all Deepgram models.
Ringee omits those formatting flags on Flux pending verified adapter support.
According to the [interruption guide](https://developers.telnyx.com/docs/inference/ai-assistants/interruption-settings),
interruptions are enabled by default and Flux owns turn detection; do not apply
Nova-style speaking-plan thresholds to tune Flux.

Deploying the mapper does not update stored provider assistants. Existing agents
receive the profile on save or through `VoiceAgentService.resync`; starting a
browser test alone only changes test access and variables. Reverting code also
requires a resync: explicitly restore the prior `voice_settings` and
`transcription.settings` values, since omitting an optional field on a provider
update is not proof that it was reset — `tool_call_audio` is cleared only by an
explicit `null`. One exception reaches outbound agents on its own: a stored
prompt without the exact current delivery section is drift to
`ensureToolEndpoints`, so the next dial re-syncs the whole assistant (voice
settings included) first. A reworded section therefore re-syncs every outbound
agent on its next call; a re-sync that fails still blocks durable dials
(AGENT-019), which is why a change here is proven on staging first.

Before expanding a rollout, compare the same voice, model, prompt and test script
on browser and telephone calls. Measure end-of-speech to first audible response
(median and p95), unwanted cutoffs, interruption recovery, booking accuracy and
inference cost per completed call. Include Spanish accents, pauses while
dictating a new email or number, mid-sentence corrections, background noise and
tool delays. Mapper tests verify the API contract; they do not establish voice
quality or account-level support for eager processing.

## Recordings and transcription

A finished recording is downloaded, stored as a public mp3 **and** an encrypted
private copy keyed to the workspace (`REC-002`), linked to the `Call`, then fed
to CRM sync and optional auto-transcription — all inside a retryable Temporal
activity that guards its own duplication (`REC-003`).

**The announced link expires; the recording does not.** The URLs in
`call.recording.saved` are signed for ten minutes, and the workflow can run
later than that: the worker was down, a backlog, a retry. From then on the
storage answers `403` to every attempt. `TelnyxService.downloadRecording` reads
a refused link as stale and fetches the recording again: by
`providerRecordingId` (`GET /recordings/{id}`) when the announcement carried
one, otherwise among the leg's recordings by `call_control_id` and end time,
accepting an exact control-id match only. It fails for good (404) only when
Telnyx no longer holds the recording. A signed link is logged without its query
string, which is where its credential is.

**Who decides to record.** Every other call surface asks the workspace: the
`recordAllCalls` preference resolved by `CallRecordingSettingsService`
(organization settings win in an organization, personal settings otherwise).
**An AI voice agent call is always recorded**, unconditionally — the agent dial
path sets `record` on the call itself and never consults that preference, so
turning workspace recording off does not turn agents off. Getting the audio
back is a separate problem: the provider announces a saved recording as an
event of the calling application, which is not a delivery Ringee can rely on,
so `VoiceAgentBillingService` reads the recording from the provider's own
records in the same sweep that prices the call. It is skipped when the call
already has one, and a failure there never holds up the money.

Transcription runs live over the Telnyx media stream (Deepgram) or after the fact
over the recording URL. Billing prefers the provider's reported cost and falls
back to per-minute duration, recorded once on the header (`REC-004`).

**An agent call takes neither path.** There is no media stream to Ringee, and
paying Deepgram to transcribe the recording would buy text the account already
owns: the provider transcribed the conversation in order to hold it. So the
sweep reads it — `GET /ai/conversations/{id}/messages` — and stores it through
`TranscriptionService.saveProviderTranscript` (`REC-005`), in the `realtime`
slot, mapped onto the same `outbound`/`inbound` tracks a live Deepgram
transcript uses so every consumer that already renders one renders this. The
header records `provider: "telnyx"` and carries `chargedOnHangup` pre-set, so
the realtime debit cannot charge Deepgram rates for words Deepgram never heard.

Both artifacts are published on their own schedule, not the usage records', so
they get a pass of their own: `listMissingArtifacts` finds completed calls whose
recording or transcript is still missing and retries them for a bounded window.
Without it, a settled call — one that left the billing list on the first sweep —
kept whatever it had at that moment and nothing ever went back for the rest.

The existing stale-call sweep also bounds interrupted AI handoffs: transfers still
preparing or ringing after six minutes — longer than the longest ring a group can
be given (300 seconds) — are marked failed and their provider legs are terminated
on the next sweep. A failure there never holds up the rest of the sweep. Normal ring timeouts remain with the provider;
`CallService` remains the owner of final call lifecycle updates. Commands use
stable IDs, and failed termination is retried by the same sweep.
