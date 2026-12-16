# Setting up the Ringee plugin

The plugin ships no credentials of its own. Everything it does goes through the
**Ringee MCP**, so the one thing you must provide is **your Ringee connection
URL**.

## 1. Get your Ringee connection URL

In the Ringee dashboard: **Integrations → Connectors → Create connection URL**, then
copy the URL shown there. It carries a new API key, so it is shown once:

```text
https://api.ringee.io/api/mcp/k/ringee_sk_…/sse
```

> **Treat this URL like a password.** It authenticates by itself — anyone holding
> it can read and act on your Ringee data. Don't paste it into shared docs, issues
> or screenshots. If it leaks, revoke its key under **Integrations → Connectors → API
> keys**. The older URLs with your user or organization id in them were retired
> and answer `410`.

**Outside the plugin you need no URL with a key in it.** The server is
`https://api.ringee.io/api/mcp`: clients that support MCP sign-in (ChatGPT,
claude.ai, Claude Code) sign you in with your Ringee account — for example
`claude mcp add --transport http ringee https://api.ringee.io/api/mcp`, then
`/mcp` → **Authenticate** — and clients configured with a header send an API key
from **Integrations → Connectors → API keys** as `Authorization: Bearer <key>`.

## 2. Connect it

**Claude Code** — run `/plugin`, open **Ringee**, and paste the URL into
**Ringee MCP URL**. It is stored in your OS keychain, not in the repo. Then
restart the session (or run `/reload-plugins`) so the `ringee` MCP server starts.

**claude.ai** — plugins carry their MCP with them; if you are connecting Ringee
manually instead, go to **Integrations → Connectors → Add custom connector**, enter
`https://api.ringee.io/api/mcp` and sign in with Ringee. The endpoint must be
reachable from the public internet — a `localhost` URL will not work.

## 3. Verify

Ask Claude:

```text
List my Ringee workspaces
```

That calls `list_workspaces`. If you get your workspaces back, the connection is
live. If you get nothing, check in order:

| Symptom                      | Cause                                                                     |
| ---------------------------- | ------------------------------------------------------------------------- |
| No Ringee tools at all       | Plugin disabled, or the session predates the config — restart Claude Code |
| Connection/401 errors        | Wrong, truncated or revoked URL — create a new one in the dashboard       |
| `410` "URL was retired"      | An old URL with ids in it — create a connection URL (step 1)              |
| Tools work but data is empty | You're on the wrong workspace — see below                                 |

## 4. Workspaces

The connection acts as you, in your **active workspace**. To move between your
personal workspace and an organization, use `switch_workspace` (after
`list_workspaces`) rather than editing the URL by hand. The switch takes effect on
the **next** request.

## What you get once connected

Skills: `ringee` (the hub), `ringee-prospect`, `ringee-contacts`,
`ringee-session`, `ringee-followup`, `ringee-flow`.

Sensitive actions (spending provider credits on lead reveals, minting call-session
magic links) and destructive ones (deleting a contact, revoking a session) always
ask for explicit confirmation first — that is enforced by the skills themselves.
