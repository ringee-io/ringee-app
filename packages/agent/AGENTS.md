# packages/agent — MCP / agent tool contract rules

Shared schemas, tool catalog, prompts and rules driving Ringee's agent surfaces:
the MCP server (`apps/backend/src/mcp`), the CLI (`apps/agent-cli`), the ChatGPT
app, and the skills under `.claude/skills` / `.agents/skills`.

## The tool catalog is a public contract

`src/tools/catalog.ts` and `src/schemas/*` define what external assistants can
call. Consumers are outside this repo (Claude, ChatGPT, the CLI on users'
machines) and they cache tool definitions.

- Renaming a tool, dropping a parameter or tightening a schema is **breaking**.
  Add, don't mutate.
- Keep `src/rules/index.ts` and the skill files in step with the schemas — the
  safety rules an assistant follows are part of the contract.
- The backend's `mcp.zod.ts` is what MCP clients receive; this package's
  schemas are what the CLI validates and the ChatGPT app publishes. Until they
  become one source, change a tool's parameters and hints in both:
  `src/contracts/schema-drift.test.ts` fails when they differ, and
  `pnpm --filter @ringee-io/agent run contracts:drift` rewrites
  `docs/developer-platform/DRIFT-REPORT.md` with the remaining wording and
  constraint differences.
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
proof: a personal API key on `/api/mcp` (Streamable HTTP), `/api/mcp/sse` and
the keyed connector URLs `/api/mcp/k/<key>/…` (`MCP-006`), or a Clerk OAuth
token on `/api/mcp/chatgpt/*`. The retired URLs with a user or organization
UUID in the path (`/api/mcp/:id/sse`, `/api/mcp/:userId/:orgId/sse`) answer 410
and grant nothing (`DEBT-005`). Any new tool must resolve and enforce workspace
scope server-side; the schema is not an authorization boundary.

`resolveConfig` (`src/config.ts`) lets environment variables win over a saved
`ringee login`. Keep reading every variable users' scripts and agent harnesses
set: `RINGEE_API_KEY`, `RINGEE_MCP_URL` (a keyed connector URL, or the plain
endpoint together with `RINGEE_API_KEY`) and `RINGEE_BACKEND_URL` +
`RINGEE_USER_ID`. That last pair
still builds a UUID URL, which answers 410, and it wins over a saved login; a
CLI release should warn and prefer the login rather than remove the variables
(`docs/developer-platform/COMPATIBILITY.md` §5.2). The CLI's MCP
`clientInfo.name` is `ringee-cli`; the backoffice uses it to tell CLI usage from
other MCP clients (`MCP-008`).
