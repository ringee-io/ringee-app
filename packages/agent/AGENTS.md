# packages/agent — MCP / agent tool contract rules

Shared schemas, tool catalog, prompts and rules driving Ringee's agent surfaces:
the MCP server (`apps/backend/src/mcp`), the CLI (`apps/agent-cli`), the ChatGPT
app, and the skills under `.claude/skills` / `.agents/skills`.

## The tool catalog is a public contract

`src/operations/*`, `src/schemas/*` and the `TOOL_CATALOG` view derived from
them (`src/tools/catalog.ts`) define what external assistants can call. Consumers are outside this repo (Claude, ChatGPT, the CLI on users'
machines) and they cache tool definitions.

- Renaming a tool, dropping a parameter or tightening a schema is **breaking**.
  Add, don't mutate.
- Keep `src/rules/index.ts` and the skill files in step with the schemas — the
  safety rules an assistant follows are part of the contract.
- Every tool has a `title`. Its description and its parameters' say what the tool
  does, what it needs and when it applies; they never tell the model how to
  behave or to call another tool. Ringee declares this to Claude's Connectors
  Directory (`docs/product/CLAUDE_CONNECTOR_DIRECTORY.md`) and
  `mcp.contract.spec.ts` checks it. That guidance belongs in the server
  instructions (`apps/backend/src/mcp/mcp.settings.ts`), `src/rules` and the
  skills.
- `src/operations` is the operation catalog (DP-202): every programmable
  operation once, with its contracts, policy and availability on the Public
  API, MCP and the CLI. An MCP tool's name, description, input shape and hints
  are declared there and in `src/schemas` only: the backend registers them with
  `@McpTool(catalogTool(name))` from a generated CommonJS copy in
  `apps/backend/src/generated/agent-contracts` (it cannot import this ESM
  package). After changing a schema or an operation, run `pnpm contracts:sync`
  and record the MCP baseline
  (`UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts`);
  `src/contracts/backend-copy.test.ts` fails while the copy is stale, and the
  baseline gate refuses a breaking change. `TOOL_CATALOG` is derived from the
  catalog; do not edit it by hand.
- Give each exclusion a non-empty reason and each deferral a decision and
  reason. Add new public routes and curated CLI command paths to the owning
  operation. Run `pnpm parity:check` after regenerating the contracts and docs.
- Tests: `pnpm --filter @ringee-io/agent run test`.

## Safety rules encoded here are real

These exist because the tools act on live workspaces:

- Phone numbers are E.164 (`schemas/common.ts` — `E164_REGEX`). Datetimes are
  ISO-8601 with an offset.
- Destructive tools (contact delete, session revoke) require explicit
  double-confirmation; never make one auto-confirmable to smooth a flow.
- Credit-spending actions (lead reveal / import) must be confirmed by a human
  before running.
- Ids come from other tool results. A tool must never accept an id the assistant
  invented.

Do not relax any of these to make an agent flow shorter.

## Server side

The MCP transport, session handling and workspace resolution live in
`apps/backend/src/mcp`. The routes are `@Public()` and each carries its own
proof: `POST /api/mcp` (Streamable HTTP, the canonical endpoint) takes a
personal API key or an OAuth access token issued for it (`MCP-010`);
`/api/mcp/sse` and the keyed connector URLs `/api/mcp/k/<key>/…` take a
personal API key (`MCP-006`). `POST /api/mcp/directory` is the address listed in
Claude's Connectors Directory (`MCP-011`): `src/operations/claude-directory.ts`
lists the tools it serves, and a new tool has to be added there or excluded with
a reason. `src/operations/chatgpt-app.ts` lists the tools
ChatGPT renders as cards on the canonical endpoint. The retired URLs with a user or organization
UUID in the path (`/api/mcp/:id/sse`, `/api/mcp/:userId/:orgId/sse`) answer 410
and grant nothing (`DEBT-005`). Any new tool must resolve and enforce workspace
scope server-side; the schema is not an authorization boundary.

`resolveConfig` (`src/config.ts`) lets environment variables win over a saved
`ringee login`. Keep reading every variable users' scripts and agent harnesses
set: `RINGEE_API_KEY`, `RINGEE_MCP_URL` (a keyed connector URL, or the plain
endpoint together with `RINGEE_API_KEY`) and `RINGEE_BACKEND_URL` +
`RINGEE_USER_ID`. That last pair
still builds a UUID URL, which answers 410, and it wins over a saved login; a
source CLI wrapper now warns and prefers explicit API keys or a saved login
(`docs/developer-platform/COMPATIBILITY.md` §5.2). The CLI's MCP
`clientInfo.name` is `ringee-cli`; the backoffice uses it to tell CLI usage from
other MCP clients (`MCP-008`).
