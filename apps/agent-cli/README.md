# ringee CLI (`ringee`)

Operate Ringee from the terminal. The CLI is a thin front-end over
[`@ringee-io/agent`](../../packages/agent), which talks to the Ringee
backend/MCP — the single source of truth.

## Install

```bash
# Global binary
npm i -g ringee      # then: ringee --help

# Or run without installing
npx ringee --help
```

Runtime requires Node ≥ 20. The published binary is self-contained except for
its npm dependencies (`@modelcontextprotocol/sdk`, `zod`, `commander`), which
the installer pulls in automatically.

## Log in

```bash
ringee login
```

`ringee login` prints a one-time code (e.g. `WDJB-MJHT`) and opens the Ringee
dashboard's `/cli/authorize` page in your browser. Check that the browser shows the
same code, pick the workspace to start in, and click **Authorize** — the
terminal is logged in a second later. It saves a personal API key to
`~/.config/ringee/credentials.json` (owner-only, `0600`; `$XDG_CONFIG_HOME`,
`%APPDATA%` on Windows, or `$RINGEE_CONFIG_DIR` are honored).

- **Over SSH / no browser:** `ringee login --no-browser` prints the URL to open
  on any device; `/cli/authorize` without a code lets you type it in.
- **CI or scripts:** `echo "$RINGEE_KEY" | ringee login --with-token`, or skip
  the file entirely and export `RINGEE_API_KEY`.
- Each login shows up as **CLI · \<your computer\>** under Settings →
  Connectors → API keys, where it can be revoked.

```bash
ringee whoami                 # account, workspace and key this terminal uses
ringee workspace              # list workspaces (active one marked)
ringee workspace use personal # or an organization id / exact name
ringee logout                 # revoke this terminal's key and delete it locally
```

## Use from an agent harness (Claude Code, OpenClaw, Hermes…)

Any agent that can run shell commands can drive Ringee through this CLI: install
it (globally or via `npx`), give it an API key, and have the agent call
`ringee … --json` so it can parse structured output.

```bash
npm i -g ringee
export RINGEE_API_KEY="ringee_sk_…"      # Settings → Connectors → API keys
ringee config check                       # confirm connectivity
ringee contacts search acme --json        # machine-readable for the agent
```

Sensitive/destructive actions still require explicit flags (`--yes`,
`--confirm-phone`) — see [Safety](#safety) — so an autonomous agent cannot spend
credits, mint magic links, or delete data without an intentional flag.

## Configure

The source CLI resolves connections in this order.

1. `RINGEE_MCP_URL` — an explicit MCP URL (plus `RINGEE_API_KEY` if set)
2. `RINGEE_API_KEY` (+ `RINGEE_BACKEND_URL`, default `https://api.ringee.io`)
3. the credentials saved by `ringee login`
4. `RINGEE_BACKEND_URL` + `RINGEE_USER_ID` (+ `RINGEE_ORG_ID`) — retired UUID URL

For `RINGEE_MCP_URL`, use a connector URL created in the dashboard under
Integrations → Connectors (`https://api.ringee.io/api/mcp/k/<key>/sse`; it
carries a personal API key), or the plain endpoint together with
`RINGEE_API_KEY`. Old URLs with a user or organization ID in the path
(`/api/mcp/<userId>/sse`) answer `410 Gone`. The source CLI warns when the
retired variable pair is set and uses an available API key or saved login.
If you're using the published 0.3.0 release, unset `RINGEE_USER_ID` and
`RINGEE_ORG_ID` to use your API key or saved login. `ringee config show`
prints which source is in use. `ringee config check` connects and lists the tools.

## Run

In-repo (no build needed):

```bash
pnpm ringee contacts search acme          # root convenience script
pnpm dev:agent-cli config check
```

Built / global binary:

```bash
pnpm build:agent-cli                     # bundles to dist/index.js
node apps/agent-cli/dist/index.js --help  # or `ringee` once linked on PATH
```

## Commands

See the [generated command reference](../../docs/developer-platform/generated/cli.md)
for source commands and the [CLI quickstart](../../docs/developer-platform/guides/cli.md)
for generic tool invocation.

```
ringee login [--no-browser | --with-token]
ringee logout
ringee whoami
ringee workspace [list] | workspace use <personal|orgId|name>

ringee contacts search <query>
ringee contacts get <contactId>
ringee contacts create --phone +E164 [--name ... --email ...]
ringee contacts update <contactId> [--email ...]
ringee contacts delete <contactId> --confirm-phone +E164 --yes   # destructive

ringee leads search [--title ... --country ... --industry ...]   # returns jobId
ringee leads reveal <jobId> <externalId> [--phone] --yes         # sensitive (credits)
ringee leads import <jobId> <externalId...>

ringee sessions create --contact <id> [--title ...] --yes        # sensitive (magic link)
ringee sessions get <callSessionId>
ringee sessions update <callSessionId> [--title ... --expires ...]
ringee sessions revoke <callSessionId> --yes                     # destructive

ringee calls list [--contact <id> --campaign <id|none> --outcome ... --from ... --to ...]
ringee outcomes log <callId> <outcome> [--note ...]
ringee callbacks list [--status scheduled|due|completed|missed|cancelled]
ringee callbacks create <contactId> <ISO-8601> [--note ...]
ringee meetings schedule <contactId> <ISO-8601> [--title ... --duration ...]

# Campaigns (organization workspaces; writes are org-admin only)
ringee campaigns list [--status active --search ...]
ringee campaigns get <campaignId>
ringee campaigns status <campaignId> <draft|active|paused|completed>
ringee campaigns leads <campaignId> [--status pending]
ringee campaigns add-lead <campaignId> --phone +E164 --name "Jane Doe" [--email ...]
ringee campaigns import-leads <campaignId> <leads.json>
ringee campaigns delete-lead <campaignId> <leadId> --yes          # destructive
ringee campaigns analytics <campaignId> [--from ... --to ... --hourly --no-agents]

# Analytics (the dashboard overview) and a single day
ringee analytics calls [--range 30d --campaign none --outcome sale --include kpis agents]
ringee analytics day <YYYY-MM-DD> [--offset -04:00 --campaign none]

# Do-not-call list
ringee dnc list [--search 415]
ringee dnc add +E164... [--reason "asked not to be called"]
ringee dnc remove +E164 --yes                                     # destructive

# AI pipeline analyses (org admins)
ringee pipelines list
ringee pipelines results <pipeline> [--campaign <id> | --org | --personal] [--status pending]

# AI voice agents
ringee voice-agents list
ringee voice-agents create-qualification --name "Sales qualification" --template bant
ringee voice-agents update-qualification <agentId> --config qualification.json
ringee voice-agents qualifications --min-score 80 --status completed
ringee voice-agents call <agentId> --to +E164 [--from <numberId>] [--var name=value] [--idempotency-key <key>] --yes
ringee voice-agents cancel-call <callId> --yes
ringee voice-agents call-result <callId>

ringee config show | check
ringee tools | flow | prompt          # knowledge helpers (no connection)
```

Add `--json` to any command for raw machine-readable output.

Qualification configuration requires organization administrator authority.
Creating or updating an agent does not place calls. The dashboard offers the
visual question and scoring builder; the CLI accepts its complete configuration
JSON. See the [qualification guide](../../docs/developer/LEAD_QUALIFICATION_API.md)
for templates, result fields and webhook events.

`--campaign none` (on `calls list`, `analytics calls`, `analytics day`) isolates
calls made **outside** any campaign — the manual dialer, extension, call
sessions and SDK. Analytics rates are already percentages (0-100).

## Safety

Sensitive and destructive actions require explicit flags so the CLI never
spends credits, mints magic links, or deletes data by accident:

- `leads reveal` and `sessions create/update` need `--yes`.
- `sessions revoke` needs `--yes`.
- `contacts delete` needs both `--confirm-phone <storedPhone>` and `--yes`.
- `campaigns delete-lead` needs `--yes` (the lead's call attempts and campaign
  callbacks go with it; the contact and its call history survive).
- `dnc remove` needs `--yes` — it makes a suppressed number callable again.
- `voice-agents call` needs `--yes` — it places a real, billed phone call.
- Reuse `--idempotency-key` when retrying the same agent call. The server scopes
  it to your user and active workspace; a new call needs a new key. The optional
  flag and `cancel-call` are available from source and await the next CLI release.
- `voice-agents cancel-call` requires `--yes` and only withdraws a queued call;
  it cannot hang up a call that has already been dialed.
