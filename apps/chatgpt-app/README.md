# Ringee ChatGPT App (`@ringee-io/chatgpt-app`)

The visual cards ChatGPT shows for Ringee tool results — contacts, leads, call
sessions, callbacks, meetings, outcomes and more. There is no ChatGPT server
here: ChatGPT connects to the Ringee API's MCP endpoint,
`https://api.ringee.io/api/mcp` (OAuth 2.1, `MCP-010`), like any other MCP
client, and the API serves these cards with the card tools' results.

## Layout

```
widgets/entry.tsx    bundle entry: mounts the card named by `data-component`
src/
  components/        the cards (no network, no business logic)
    cards/           ContactCard · LeadSearchResults · CallSessionCard ·
                     CallbackCard · MeetingCard · CallOutcomeCard · …
    ui/ atoms/ states/   primitives, status pills, sensitivity badges, states
    registry.tsx     component name → renderer + demo data
  lib/
    openai.ts        Apps SDK bridge (window.openai: toolOutput, callTool, theme…)
    format.ts mock.ts utils.ts
  app/
    page.tsx         card gallery ( / )
    render/[component]/  one card on its own
scripts/
  build-widgets.mjs         builds dist/widgets/{widget.js,widget.css}
  sync-backend-widgets.mjs  copies the bundle into the backend
```

## How the cards reach ChatGPT

```
ChatGPT ──OAuth──► api.ringee.io/api/mcp ──► tool result + openai/outputTemplate
                                                └─ ui://ringee/<Component>
                                                   (this bundle, inlined)
```

`pnpm widgets:sync` (from the repo root) builds the bundle and copies it into
`apps/backend/src/generated/chatgpt-widgets`. The backend inlines it into each
card's HTML resource (`text/html;profile=mcp-app`, see
`apps/backend/src/mcp/mcp.chatgpt-cards.ts`), and
`packages/agent/src/operations/chatgpt-app.ts` lists the tools ChatGPT renders
as cards. A backend test fails while the copy is stale, so **after changing a
card, run `pnpm widgets:sync` and commit the copy**.

## Run the gallery

```bash
pnpm dev:chatgpt-app   # http://localhost:4202
```

Shows every card with sample data, plus loading/empty/error states and the
capability catalog. No backend needed.

## Publishing

See [`PUBLISHING.md`](../../PUBLISHING.md) §3: the Clerk OAuth settings ChatGPT
needs, and the OpenAI submission from `app-metadata.json`.

## Design

Tokens are kept in sync with `apps/frontend` (oklch palette, `--radius: 0.625rem`,
shadcn-style primitives) so the app feels native to Ringee. The visual language
distinguishes **read/write**, **sensitive** (credits / magic links) and
**destructive** (delete / revoke) actions everywhere — see the legend on `/`.
