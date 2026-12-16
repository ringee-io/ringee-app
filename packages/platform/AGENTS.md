# packages/platform — adapter & cross-cutting rules

Everything Ringee needs from the outside world, plus shared primitives (auth,
Redis, realtime, DTOs, crypto, Temporal client). This package is the **only**
place a third-party SDK may be imported (ESLint `ARCH-001`).

## Provider adapters

Each provider gets a folder with an interface and an implementation:

| Concern                    | Interface / registry                        | Implementation                                |
| -------------------------- | ------------------------------------------- | --------------------------------------------- |
| Telephony (commands)       | `telephony/interfaces/telephony.service.ts` | `telephony/telnyx/`                           |
| Telephony (inbound events) | `telephony/interfaces/telephony.event.ts`   | `telephony/telnyx/telnyx.event.normalizer.ts` |
| Payments                   | `stripe/stripe.service.ts`                  | Stripe SDK                                    |
| Auth                       | `auth/clerk/`                               | Clerk                                         |
| Storage                    | `upload/upload.interface.ts`                | `cloudflare.storage` / `local.storage`        |
| Email                      | `email/email.interface.ts`                  | `resend.provider` / `empy.provider`           |
| CRM                        | `crm/provider.ts` + `crm/registry.ts`       | `crm/providers/*`                             |
| Enrichment                 | `enrichment/provider.ts` + registry         | `enrichment/providers/*`                      |
| AI                         | `ai-agents/ai-provider.registry.ts`         | `ai-agents/providers/*`                       |

When adding a provider capability:

1. Add it to the interface first, then implement it in the adapter.
2. Return Ringee-shaped values. Do not return the SDK's own objects, and do not
   re-export provider enums for the domain to switch on.
3. If the provider cannot answer, say so explicitly (`null`) rather than guessing
   — `isCallAlive` is the reference for this.
4. **Telnyx's write verbs are not uniform — check the reference, do not pattern
   match.** An assistant is updated with `POST /ai/assistants/{id}`, but an
   insight is updated with `PUT /ai/conversations/insights/{id}`. Using POST
   there answers `404 Resource not found` for a resource that plainly exists,
   which is indistinguishable from a deleted id and cost a whole feature once:
   the agent re-sync failed, so a knowledge base that had finished indexing was
   never attached to the assistant. `TelnyxClient` logs the method and path of
   every failed request — that log line is how you tell the two apart.
5. When the provider **fails**, describe the failure with `describeTelnyxError`
   before you store it or show it. `TelnyxClient` rethrows the provider's JSON
   body as an `HttpException`, and Nest only copies a _string_ response onto
   `.message` — so reading `error.message` on an object body yields the literal
   `"Http Exception"`. That placeholder has already reached a user once, stored
   verbatim on an agent row.

`TelephonyService` is a dispatcher with a single `telnyx` case today. Keep new
work behind it; that switch is where a second carrier plugs in.

Inbound events are the mirror image: `TelnyxEventNormalizer` translates carrier
webhooks into `TelephonyEvent`, and the domain switches on `TelephonyEventType`.
A new carrier writes a normalizer — it does not touch `CallService`. Event
_bodies_ are still provider-shaped behind `event.payload`; lift a field into the
normalized event rather than adding another cast downstream.

## Auth primitives

`auth/ownership.types.ts` is the tenancy contract for the whole product:
`createOwnershipContext`, `buildOwnershipFilter`, `buildOwnershipData`,
`resolveMemberFilter`, `createDashboardContext`. Do not write a second filter
helper — fix this one.

`auth/execution-context.ts` adds who is acting on top of it (DP-201): one
factory per credential (`fromIntegrationKey`, `fromPersonalKey`,
`fromOAuthUser`, `fromClerkUser`) encoding today's rules — principal,
authority, member scope, source. It is additive: existing services keep taking
`toOwnershipContext(ctx)`, a plain two-field copy, so nothing they spread into a
query or persist carries the extra fields. `source` is attribution, never
authorization.

There is no JWT guard in this package. Authentication is Clerk
(`ClerkAuthGuard`, in the backend); a previous unused `AuthGuard` with a
hard-coded secret was removed. Do not reintroduce one without configuration.

`auth/oauth-access-token.ts` is the provider-neutral contract for OAuth access
tokens presented to the MCP endpoint (`MCP-010`), with the RFC 8707 resource
helpers; `auth/clerk/clerk-oauth-access-token.verifier.ts` implements it for
Clerk (JWT `at+jwt` via the instance's keys, opaque `oat_` via the Backend API).
The issuer comes from the publishable key, so it needs no extra configuration.
It does not check the audience: the endpoint that received the token does.

## Secrets and signatures

- Read configuration through `@ringee/configuration`, never `process.env` for a
  credential.
- Verification helpers already exist and are canonical: `TelnyxWebhookVerifier`
  (Ed25519), `custom-integrations/webhook-signing.util` (HMAC, constant-time),
  `custom-integrations/api-key.util` (hash + `timingSafeEqual`),
  `sdk/publishable-key` (signed, revocable via key prefix).
- Compare secrets with `timingSafeEqual`. Store hashes, never plaintext tokens.
- Fail closed when a key is missing or a signature does not verify.

## Custom Integrations

`custom-integrations/event-spec.ts` is the contract _and_ the validator. Inbound
payloads are checked against it by `inbound-payload.ts`, and the frontend's
Documentation tab renders the same array — so a field only exists once it is in
the spec, and one that is missing from it comes back to the sender as an ignored
field. Add the field there first, then read it in the service.

A documented `type` drives the check: `"object"` and `"number"` are enforced as
such, anything containing `uuid` is validated as one **and is fatal when
malformed** (an id changes what an event does, so it is never dropped quietly),
and everything else is a string.

## Temporal

`temporal/contracts.ts` must stay **import-free** — it is pulled into the
workflow sandbox. `OrchestratorService` is how the rest of the system starts
durable work.
