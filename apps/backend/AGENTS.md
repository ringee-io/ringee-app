# apps/backend — API layer rules

NestJS REST API. Global prefix `/api`, raw body enabled, `ClerkAuthGuard`
registered as `APP_GUARD` in `app.module.ts`.

## Controllers stay thin

Authenticate → build the ownership context → delegate to `@ringee/services` →
shape the response. No business logic, no Prisma queries, no provider calls.

```ts
@Get()
async list(@CurrentUser() user: CurrentUserData) {
  return this.someService.list(createOwnershipContext(user));
}
```

No controller injects a repository or `PrismaService`; keep it that way. If a
handler needs data that no service exposes, add the method to the owning service
— together with its workspace check — rather than reaching past it.

## Public API routes

Declare each Custom Integration `/api/v1` method and path in the same operation
catalog used for MCP. Use the router path without the global `/api` prefix and
keep parameter names in sync with the consumer contract. The parity gate
checks Nest's registered routes against the catalog. The Dialer SDK has its
own contract under `/api/v1/sdk`.

## MCP tools

A tool's name, description, input schema and hints come from the operation
catalog in `packages/agent/src/operations`: write
`@McpTool(catalogTool("tool_name"))` and change the tool there (then
`pnpm contracts:sync`). `apps/backend/src/generated/agent-contracts` is the
generated CommonJS copy the backend compiles; never edit it. Handlers receive
`(ctx, input, executionContext)`: pass `ctx` (the plain ownership context) to
existing services. Business composition belongs in the owning service, not in
`McpFunc` (DP-205).

The dashboard's assistant runs these same tools (`MCP-012`), through `runTool`
(`mcp.tool-runner.ts`). A new one is offered to it at once, under its catalog
policy, so a policy that is too loose there reaches a chat too. Leave a tool out
in `ASSISTANT_EXCLUDED_TOOLS` with the reason, and give it a step and a card in
`services/assistant` (`assistant-steps.ts`, `AssistantCardsService`): without
them the person only reads "Looked it up" or "Saved it".

## Authorization

Every route is authenticated by default. The layers, in order:

| Need                                       | Use                                                             |
| ------------------------------------------ | --------------------------------------------------------------- |
| Any signed-in user                         | nothing — the global guard covers it                            |
| Org admins only (freelancers unrestricted) | `@OrgAdminOnly()`; `@AllowOrgMember()` to re-open one handler   |
| Ringee staff                               | `@SuperAdminOnly()` (email allowlist)                           |
| Dialer SDK agent                           | `@Public()` + `SdkSessionGuard`                                 |
| MCP agent (API key or OAuth, `MCP-010`)    | `@Public()` + `McpAuthGuard` (`PersonalApiKeyGuard`: keys only) |
| Unauthenticated                            | `@Public()` — and prove authorization another way               |

`@Public()` removes the only authentication on a route. Every public route must
carry its own proof: a verified provider signature, a hashed magic-link token, an
SDK session, or an API key. Never add `@Public()` for convenience.

`resolveMemberFilter(user, memberId)` is the canonical rule for member-scoped
list endpoints: an org member is always forced to their own `userId`, regardless
of the `memberId` they ask for.

## Webhooks

Verify the signature **before** anything else and fail closed:

- Telnyx (`call`, `messaging`, `desk-phone`) — `TelnyxWebhookVerifier` over
  `req.rawBody`, Ed25519 + timestamp tolerance. Then normalize with
  `TelnyxEventNormalizer` before handing off: the domain takes `TelephonyEvent`,
  not a carrier payload.
- TriggerLoop (`/internal/triggerloop/webhook`) — `TRIGGERLOOP_API_KEY` in
  `x-triggerloop-api-key`, compared constant-time, failing closed. Same key
  this backend sends when calling TriggerLoop.
- Stripe — `stripeService.validateWebhook(req.rawBody, signature, secret)`.
- Clerk — raw body registered in `main.ts` for `/webhooks/clerk`.
- Custom Integrations inbound — HMAC via `packages/platform/src/custom-integrations`.

Never reconstruct the signed payload from the parsed body when `rawBody` is
available. Handlers must be replay-safe: the same event delivered twice must not
charge, dial, or emit twice.

A provider's failover URL receives the same event when the primary did not take
it, so it runs the same handler (`/api/call/webhook/failover`); an endpoint that
only logs silently drops charges. Most failed primary deliveries are ALB 502s:
keep `applyHttpServerTimeouts` in `main.ts`, so Node's keep-alive outlives the
load balancer's idle timeout. See `docs/engineering/TELEPHONY.md` (Webhook
delivery).

## CORS and origins

`main.ts` holds a static credentialed allowlist; `sdkCors` handles the dynamic,
non-credentialed SDK preflight and is registered first. Add SDK origins through
the integration's `allowedOrigins`, not by widening the static list.

## Long-running work

The API process does not do slow work inline. Start a Temporal workflow via
`OrchestratorService`. There are three deliberate exceptions:

- `DialerOrchestrationService.startPolling()`, started from
  `AppModule.onApplicationBootstrap` in every API instance and never in the
  worker — see the comment in `app.module.ts` before touching it.
- The review of a demo request (`LIFE-004`), because its visitor is waiting for
  the answer. The website and the AI have a deadline, an instance runs three
  at a time, and what does not finish goes to the workflow.
- The assistant's turns (`AssistantTurnService`), because the person is reading
  the answer as it is written. A turn has three minutes and a lease in Redis, so
  a conversation has one at a time on any instance; a shutdown ends the running
  ones, charged and written down.

SSE events go through `SSEBridgeService`, which relays them between API
instances over Redis (`RealtimeBusService`): the instance that emits (the dialer
loop, a webhook, a chat's turn) is often not the one holding the stream.
Never push to an SSE stream through a process-local channel.
