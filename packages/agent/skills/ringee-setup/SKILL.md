---
name: ringee-setup
description: Connect the Ringee MCP so the other Ringee skills work — sign in with Ringee from ChatGPT, Claude or another assistant, or use an API key, configure the client, verify the connection, and pick the right workspace. Use when Ringee tools are missing, return connection/401 errors, or the user is installing Ringee for the first time.
---

# Ringee setup

Get the user connected to the **Ringee MCP**. Everything else in this plugin
depends on it. Do not attempt any other Ringee action until `list_workspaces`
succeeds.

The server is always the same URL:

```text
https://api.ringee.io/api/mcp
```

## Diagnose first

Call `list_workspaces`. Then:

- **It works** → connected. Report the active workspace and stop; do not walk the
  user through setup they don't need.
- **No Ringee tools exist** → the connector is missing, off, or the session
  predates the config. Go to step 1.
- **401 `invalid_token`, or the client asks to sign in again** → the sign-in
  expired or was revoked. Reconnect the connector (step 2) and sign in again.
- **401 "This API key has been revoked"** → create a new key (step 1).
- **410 "This Ringee connection URL was retired"** → an old URL with ids in it.
  Replace it: step 1.
- **403 about the phone number** → the user must verify their phone in the
  Ringee dashboard first.
- **Other connection / 401 / 404 errors** → the key or URL is wrong or
  truncated. Go to step 1.
- **Works but the data looks empty or foreign** → wrong workspace. Go to
  "Workspaces".

## 1. Choose how to sign in

**Recommended — sign in with Ringee (OAuth).** ChatGPT, claude.ai, Claude Code
and other assistants that support MCP sign-in only need the server URL above.
The client opens Ringee's sign-in page, the user approves the assistant, and
nothing secret is copied anywhere.

**An API key**, for clients configured with a header (Cursor, Windsurf, VS Code,
scripts). In the Ringee dashboard: **Integrations → Connectors → API keys → Create
API key**, named after the client ("Cursor on my laptop"). Keys start with
`ringee_sk_`, are shown once, and can be revoked one by one from the same
screen.

**A connection URL**, only for a client that can take neither (the Ringee
plugin's "Ringee MCP URL" field): **Integrations → Connectors → Create connection
URL**. It carries a new API key in the URL, so it is revocable like any key.

**Keys and connection URLs are credentials.** Never ask the user to paste either
into the chat, and never echo one back if they do. They belong in the client's
config only. A leaked one is revoked from the API keys list.

## 2. Configure

- **ChatGPT** — **Settings → Apps → Create** (developer mode), server URL
  `https://api.ringee.io/api/mcp`, authentication **OAuth**, then **Connect**
  and sign in with Ringee.
- **claude.ai** — **Integrations → Connectors → Add custom connector** with the
  server URL, then **Connect** and sign in with Ringee.
- **Claude Code** — the user runs:

  ```bash
  claude mcp add --transport http ringee https://api.ringee.io/api/mcp
  ```

  then `/mcp` → **ringee** → **Authenticate** to sign in. With an API key
  instead, add `--header "Authorization: Bearer <their key>"`.

- **Claude Code, with the plugin** — `/plugin` → **Ringee** → paste a connection
  URL into **Ringee MCP URL** (stored in the OS keychain), then reload.
- **Cursor, Windsurf, VS Code and other MCP clients** — server URL
  `https://api.ringee.io/api/mcp`; sign in when the client offers it, or set the
  header `Authorization: Bearer <key>`. The dashboard shows a ready-to-paste
  JSON block after creating a key.
- **A terminal or shell-running agent** — `npm i -g ringee && ringee login`
  opens the browser to authorize the terminal; no key to copy.

You cannot set this for the user — it is entered through their client. Give the
exact commands and clicks, and wait.

## 3. Verify

Call `list_workspaces` again and report which workspace is active. Then point at
the next step: `ringee` for the hub, or `ringee-flow` for the full outbound run.

## Workspaces

Every way of signing in acts as the user; requests run in the user's **active
workspace**. Move between personal and organization with `switch_workspace`
(after `list_workspaces`) — never hand-edit a URL. The switch applies on the
**next** request, so re-read before acting on the new workspace.

## Rules

1. Never invent, guess, or reconstruct an API key or MCP URL. Both come from the
   dashboard.
2. Never print, log, or repeat a key or a connection URL, in full or in part.
3. If setup fails twice, stop and point the user at `SETUP.md` in the plugin
   rather than looping through the same steps again.
