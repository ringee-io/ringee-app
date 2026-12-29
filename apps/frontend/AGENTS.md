# apps/frontend — Next.js dashboard rules

Next.js 15 App Router, React 19, feature-based layout under `src/features/<domain>/`.
Shared UI, hooks and the API client live in `@ringee/frontend-shared`.

## Where code goes

- A feature owns its own `components/`, `hooks/`, `store/`, `types/` under
  `src/features/<domain>/`. Do not scatter a feature across the tree.
- Anything reused by two or more features moves to `@ringee/frontend-shared`.
- Server-only packages (`@ringee/services`, `@ringee/database`,
  `@ringee/platform`, `@ringee/configuration`) must never be imported here —
  ESLint blocks it (`ARCH-003`). Talk to the backend over `/api`.

## Data fetching

Use the existing clients — do not hand-roll `fetch` with an auth header.

- Client components: `useApi()` (`@ringee/frontend-shared/hooks/use.api`) — wraps
  `ApiClient` with the Clerk token and the Ringee device-id header.
- Server components / route handlers: `apiServer` (`lib/api.server`).
- The device-id header is what lets the API tell "same device re-dialing" from
  "second device" for the one-call-at-a-time rule. Do not strip it.
- Errors surface as `ApiError` with `status` and `data`. Handle `402`
  (out of credit) and `409` (already on a call) explicitly on dial surfaces.
- `ClerkProvider` wraps only the authenticated route groups
  (`ClerkAppProvider`), plus the code step of `/request-demo`, which is loaded
  once an account exists (`landing-v2/confirm-email.tsx`): never import it
  statically, or Clerk lands on a marketing page. The root `<Toaster />` sits
  outside it. Content
  rendered through `toast.custom` must not call a Clerk hook — `useApi()`
  included — or the whole app crashes the moment the toast shows. Build the
  client in the dashboard tree and pass it in (`useIncomingCallToasts`).

## Business logic

Pricing, credit math, eligibility, call-state transitions and authorization
decisions are **server** concerns. The frontend renders what the API returns.
If you need a number the API does not send, add it to the API response.

## Permissions

`useOrgRole()` is the single source for role-based UI: `canAccessAdminFeatures`
is true for freelancers (no org) and `org:admin`. Gate admin page bodies with
`RoleGuard`, and hide nav items with `hiddenForMember`.

These are **cosmetic**. The server enforces the same rule with `@OrgAdminOnly()`.
Never treat a hidden control as a security boundary, and never add an admin
capability to the UI without the matching server guard.

## UI conventions

Public product facts live in `features/marketing/site.ts` and its content modules.
Use `SOURCE_LICENSE` for the platform license; it follows the repository's
`LICENSE`, while independently published SDKs and nodes can have other licenses.
Keep the rendered pages, JSON-LD and machine-readable content consistent.

- Components are Radix primitives + Tailwind 4 via
  `@ringee/frontend-shared/components/ui`. Check there before writing a new one.
- Forms: React Hook Form + Zod, using the `components/forms/form-*` wrappers.
- Tables: `useDataTable` + the `config/data-table` conventions.
- Every list view needs all three states — loading, empty, error. Reuse the
  existing skeletons rather than inventing a spinner.
- Copy goes through `next-intl` (`useTranslations`), not string literals.
  Add new messages to every base locale (`en`, `es`, `fr`, `pt`, `de`, `it`,
  `nl`); regional variants inherit their base. The shared call UI receives
  translations through `DialerProvider`: keep `DEFAULT_WORKSPACE_LABELS` in
  sync with `calls.workspace` instead of importing `next-intl` into
  `@ringee/dialer-ui`.
- `next-intl` runs with `timeZone: 'UTC'` (`i18n/request.ts`), so
  `useFormatter().dateTime` prints UTC. A time the user reads as theirs — a
  callback at 10:30 — is formatted with `Intl.DateTimeFormat` in the browser,
  once the data has loaded on the client.

## The assistant

`features/assistant` is mounted **once**, in `app/dashboard/layout.tsx`, so the
conversation goes on from page to page. It is not `features/ai` (AI Agents); they
share only `useAiStream`.

- `placeOf` (`lib/page.ts`) decides how it shows: the bar, a button in the
  toolbar on pages that write at the bottom themselves (AI Agents, Inbox), or
  nothing (a campaign session). A new page with its own field below goes there.
- It steps aside during a call and its wrap-up (`usePlace`), and `Escape` or a
  press outside only minimizes it.
- The bar covers nothing: `PageContainer` ends every page with `--assistant-air`.
  A page that does not use it adds that margin itself (Profile and Rate do).
  What floats at the bottom edge rises to `--assistant-clear`, and goes behind
  the open chat with `body[data-assistant=open]`.
- `types.ts` mirrors the API's types, since server packages stay out of the
  bundle. `scripts/assistant.test.mjs` compares the two and checks that every
  step, card and page has its words.
- It goes in the middle of the window, not of the page beside the menu
  (`useMiddle`), and never over the menu, quick call, the voice agents or a
  drawer: next to one it moves over only what it has to.
- It follows the dashboard's theme. A status color needs one shade for each:
  what reads over black does not over white.
- Its copy (`assistant.json`) is in every base locale, with dates and numbers in
  `useLocale()`. The same script checks that each one says the same names,
  times and counts as `en`. The labels of a card's rows have 74px, about 11
  letters: a longer word breaks in the middle. The suggestions and the beginnings
  of a sentence are sent as the person's own words, so they are written as
  someone talking to it.

## Telephony in the browser

WebRTC lives in `src/features/calls`, `src/features/dialer` and
`src/features/dialer-session`. `@telnyx/webrtc` may be touched only there. Prefer
the shared engine and state map in `@ringee/dialer-core` over new ad-hoc handling
of Telnyx notification objects.

**An inbound call is presented because the server said it is ours.** Every
dashboard registers with the same WebRTC credential, so the provider offers
every inbound leg to every browser (`DEBT-020`). `call.inbound.ringing` on the
per-user realtime channel is what names the recipient — a ring group included —
and `inbound-offers.store` is where it lands. Do not reintroduce a client-side
decision about whose call a leg is: the workspace's number list cannot express
a ring group, and answering is claimed server-side
(`POST /api/inbound-calls/:callControlId/claim`) before the media leg is
touched. The socket is mounted **once**, in `AccountLockdownProvider`; a second
`useUserEvents` is a second socket and a duplicate device in the backoffice.

**Only the call on screen has a wrap-up.** For the same reason most legs that
end in a browser are not its call: somebody else's leg on the shared
credential, one answered on another tab or device, one declined or missed.
`useHangupListener` opens the post-call phase only for the leg that is
`activeCall` (placed or answered here); any other ending only leaves the queue.

**An answered inbound call is identified by its offer, not by its leg.** On an
inbound leg the SDK's `destinationNumber`, `callerNumber` and `callerName` are
the side that was called — our number, or the per-user credential a transfer
rang; the caller is `remoteCallerNumber`. A transferred leg is one the server
dialed, not the call's own, so the Ringee call is not looked up from the leg's
session. On answer, `IncomingCall` writes the offer's `callId`, caller number
and contact into the call store; the call screen and the post-call outcome read
them from there.

**The right edge holds one auxiliary surface at a time.** The quick dialer
(`DialerShortcutView`) and the "Trigger AI Voice Agents" rail
(`features/ai-voice-agents/automations`) share it: opening one closes the
other. Closing the quick dialer only hides its keypad — the WebRTC client lives
in the sidebar — so switching panels never ends or unmounts a call. Keep any
new right-edge panel on the same rule. The detail drawers of Meetings,
Activities and Callbacks render through the shared `DrawerEdge`
(`@ringee/frontend-shared/components/ui/side-drawer`), which also moves toasts
to its left while it is open; the history screens take the rule from
`useRightEdge` (`components/history`).

**A manual call starts through `useDial`** (`features/calls/hooks/use.dial.ts`),
wherever it is started from — keypad, contact, callback, recent call, call
detail. It dials in place (the active-call modal opens over the current page),
refuses a second dial while one is starting or live, and asks the one shared
DNC confirmation (`confirmDncCall`). Do not call `useCall().handleCall` from a
new surface, and do not route a "call" button through the call page.

The caller ID is the user's choice in the numbers store, which only the
dialer's number selector used to load — so a call from any other surface went
out from the shared public number. `useDial` loads the numbers
(`ensureNumbersLoaded`) before it dials, `handleCall` reads the selection at
dial time, and a call that will go out from the public number is announced
first (`confirmPublicNumberCall`, which the user can silence per browser).
When the user has no number of the workspace for the destination, the
pre-flight itself sends the call out from the public number (reason
`public_line`, `NUM-006`) and `handleCall` says so with a toast, under the
same silence. The campaign dialer never uses the public number: its caller ID
is resolved server-side.

The full active-call modal keeps contact, script and booking panels mounted
through wrap-up. Call notes use the shared store's `outcomeNote` during both
phases; do not create a second notes draft or replace the workspace on hang-up.
The extension uses the same modal in `compact` mode. Availability and bookings
use the selected Ringee calendar and its connected Google calendar's busy events.
Imported Google events have no Meeting/contact record and never receive voice
follow-up; keep their calendar entries outside booking and confirmation actions.

**A live call is ended by the hang-up button or by the person on the other end,
and by nothing else.** That includes a dialog's corner close: the active-call
modal's `onClose` is the host's hang-up, so its dialogs render
`showCloseButton={false}`. No other control may call `hangup()` — not a disposition,
not a shortcut, not a timer. On a leg the server dialed
(`controlledInboundLegs`), the hang-up button also asks the server to end the
caller (`POST /api/inbound-calls/legs/:callControlId/hangup`): the caller is on
another leg the server bridged, which the browser's own hangup reaches only
through the provider. In the campaign dialer the outcome buttons are live
during the call so the agent can choose while they talk; the choice is saved
when the call ends, and saving it is what advances the session to the next lead.
An outcome that still needs input (a callback without its date) leaves the
session waiting for the agent, which is deliberate.

The campaign workspace places and follows its leg in exactly one place,
`useDialerCallEngine` (mounted by `AgentWorkspace`), tracked by the leg's own
call id in `dialer-call.store`. Do not add a second listener that maps "any
outbound call" onto the attempt — a second leg's hangup used to clear the live
call. A leg that ends before the provider acknowledged it (`trying`) never
reached the server: report it through `POST /dialer/abandon`, or the agent is
left `dialing` (`CMP-013`).

`DispositionPanel` owns the campaign's single outcome and notes draft, rendered
across the outcome band, script and session footer. Notes belong to the lead,
including preview before an attempt exists, and survive hang-up. Booking and
disposition submission share an operation gate: a save cannot advance the lead
while its meeting is being committed. Keep the resolved call id through wrap-up
so bookings still link to that attempt's call.

A campaign session is started by the workspace's own `useDialerSession`, and
by nothing else. A "Start calling" outside it (the Call page's Campaigns tab)
opens `AgentSessionDialog` with `autoStart`: a second `useDialerSession`
would double the heartbeat and the end-on-unmount, and a session started
outside the workspace has nobody to receive its leads. A start that resolves
after the workspace closed is ended on the spot.
