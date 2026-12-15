# MCP quickstart

1. Open **Integrations → Connectors** in the Ringee dashboard and choose
   **Create connection URL**. Copy the URL when it is shown and store it as
   a secret.
2. Add Ringee as a remote MCP server in your client and paste the connection
   URL. Use the URL ending in `/sse` for an SSE client. A Streamable HTTP
   client can use the same keyed URL with the trailing `/sse` removed.
3. Load the tool list. Call `list_workspaces` with `{}` to check the active
   workspace, then call `search_contacts` with `{"query":"acme","limit":5}`.
   Check the workspace before running an operation or switching with
   `switch_workspace`.

Clients that send headers can connect to `https://api.ringee.io/api/mcp` over
Streamable HTTP with `Authorization: Bearer <personal API key>`. Generate the
personal key under **Settings → Connectors → API keys**. A connector URL
contains a revocable personal key that acts as its user in their active workspace.
For a `410 Gone` on an older UUID URL, create a fresh connection URL and update
the client configuration.

On the current source server, tool results still carry the JSON text block.
Read the result from `structuredContent` when present or parse the JSON text.
Treat `isError: true` or a JSON result with `ok: false` as a refusal. Older
servers may omit the `isError` flag.

[MCP tool reference](../generated/mcp-tools.md) ·
[Errors](errors.md) · [Idempotency](idempotency.md)
