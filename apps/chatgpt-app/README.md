# Ringee ChatGPT App (`@ringee-io/chatgpt-app`)

A polished ChatGPT App for Ringee outbound sales. It does **not** contain
business logic — it proxies to the existing Ringee **backend/MCP** (the single
source of truth) and renders the results as rich, Ringee-styled components.

## Architecture

Three clearly separated layers:

```
src/
  components/        UI — the visual components (no network, no business logic)
    cards/           ContactCard · LeadSearchResults · CallSessionCard ·
                     CallbackCard · MeetingCard · CallOutcomeCard
    ui/ atoms/ states/   primitives, status pills, sensitivity badges, states
    registry.tsx     component name → renderer + demo data
  lib/
    openai.ts        Apps SDK bridge (window.openai: toolOutput, callTool, theme…)
    format.ts mock.ts utils.ts
  server/            MCP client / adapter (the only layer that talks to Ringee)
    ringee-mcp.ts    server-only RingeeClient (from @ringee-io/agent)
    mcp-server.ts    MCP server: proxies tools + attaches component templates
    widget-template.ts  skybridge HTML for each component
    serve.ts         standalone MCP HTTP endpoint for ChatGPT connectors
  app/
    page.tsx         component gallery / design preview ( / )
    render/[component]/  the surface ChatGPT embeds per component
```

Data flow:

```
ChatGPT  →  MCP server (serve.ts)  →  RingeeClient  →  Ringee backend/MCP
                  │                                         (source of truth)
                  └── attaches openai/outputTemplate → renders src/components
```

## Run

### 1. Component gallery (design preview, no backend needed)

```bash
pnpm --filter @ringee-io/chatgpt-app dev   # http://localhost:4202
```

Shows every component with sample data, plus loading/empty/error states and the
full capability catalog. Use it to review and iterate on the UI.

### 2. The MCP endpoint (connects ChatGPT to Ringee)

```bash
# Configure the Ringee connection (same as the agent layer / CLI):
export RINGEE_MCP_URL="https://api.ringee.io/api/mcp/<userId>/sse"
# or RINGEE_BACKEND_URL + RINGEE_USER_ID [+ RINGEE_ORG_ID]
export RINGEE_APP_URL="http://localhost:4202"   # where widgets are served

pnpm --filter @ringee-io/chatgpt-app mcp        # http://localhost:4250/mcp
```

Point a ChatGPT connector or the [MCP Inspector](https://github.com/modelcontextprotocol/inspector)
at `http://localhost:4250/mcp`. Tool calls flow straight through to your Ringee
backend; results come back tagged with the component to render.

### 3. Multi-tenant (every customer, user **and** organization)

> **ChatGPT now connects to the canonical endpoint**, `https://api.ringee.io/api/mcp`
> (MCP-010): the backend serves the same cards there (`pnpm widgets:sync` copies
> this bundle into it), and ChatGPT signs the user in with Ringee's OAuth like
> any other MCP client. This server keeps running for connectors created against
> `chatgpt.ringee.io/mcp` until nobody uses it.

For a published app where each customer signs in with their own Ringee account,
enable OAuth. This server is a protected resource of its own
(`<RINGEE_PUBLIC_URL>/mcp`) whose authorization server is Ringee's Clerk
instance. It holds no verification logic: it opens the backend's OAuth MCP route
(`/api/mcp/chatgpt/sse`) with the caller's token, and the backend's shared
verifier decides.

```bash
export RINGEE_REQUIRE_AUTH="true"
export RINGEE_PUBLIC_URL="https://<this-app-host>"            # the resource is <this>/mcp
export RINGEE_OAUTH_ISSUER="https://<your-clerk-domain>"      # Clerk Frontend API
export RINGEE_OAUTH_SCOPES="openid profile email"             # offline_access is never advertised

# The Ringee API origin the token goes to.
export RINGEE_BACKEND_URL="https://api.ringee.io"
```

How it resolves per request (`src/server/serve.ts`):

1. No bearer token → `401 + WWW-Authenticate` pointing at
   `/.well-known/oauth-protected-resource/mcp`, so ChatGPT runs the OAuth flow.
2. `getRingeeClientForToken` opens `/api/mcp/chatgpt/sse` with the caller's
   token **before anything is answered**. A token the backend refuses is a 401
   with `error="invalid_token"` (ChatGPT refreshes it), an account that may not
   act is a 403, an unreachable backend a 502.
3. The backend (`McpChatgptController` → `McpAccessService`) verifies the Clerk
   OAuth access token — JWT or opaque — maps it to the Ringee user that owns the
   login, applies the same account checks as API keys and runs it in the user's
   active workspace (`switch_workspace`). The token must have been issued for
   this server, or carry no audience at all (Clerk issues those while Include
   Audience is off): one for the canonical endpoint or any other resource is
   refused.

**Clerk settings this needs** (Clerk Dashboard → OAuth applications → Settings):
"Default scopes for dynamic clients" must include `openid` — ChatGPT registers
without asking for it and then requests it, which otherwise fails with
`invalid_scope` ("We couldn't confirm the connection") — and **Include Audience**
on, so tokens name the resource they were issued for.

With auth disabled (local dev) the app keeps using the single env-configured
account (`RINGEE_MCP_URL` / `RINGEE_USER_ID`), on 127.0.0.1 only.

## How the visual components reach ChatGPT

Each tool result carries `openai/outputTemplate: ui://ringee/<Component>`. The
server registers that template as an HTML resource
(`mimeType: text/html;profile=mcp-app`, see `widget-template.ts`) with the
compiled widget **inlined** — no external asset hosting, no cross-origin.

The widget bundle is built by `scripts/build-widgets.mjs`:

```bash
pnpm --filter @ringee-io/chatgpt-app build:widgets   # → dist/widgets/{widget.js,widget.css}
```

- `widgets/entry.tsx` (esbuild) — one bundle that mounts the right card based on
  the resource's `data-component`, reading data from `window.openai.toolOutput`.
- `src/app/globals.css` (Tailwind CLI) — the compiled styles.

`src/server/mcp-server.ts` reads both at startup and inlines them into every
resource. The same components are also browsable standalone at `/render/<Component>`
and in the gallery at `/`.

### Publishing

See [`PUBLISHING.md`](../../PUBLISHING.md) for the full runbook: build widgets →
enable OAuth (`src/server/auth.ts`) → deploy the MCP server over HTTPS
(`Dockerfile`) → submit via ChatGPT developer mode using `app-metadata.json`.

## Design

Tokens are kept in sync with `apps/frontend` (oklch palette, `--radius: 0.625rem`,
shadcn-style primitives) so the app feels native to Ringee. The visual language
distinguishes **read/write**, **sensitive** (credits / magic links) and
**destructive** (delete / revoke) actions everywhere — see the legend on `/`.
