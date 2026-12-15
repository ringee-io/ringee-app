# CLI quickstart

Install the `ringee` CLI with npm on Node.js 20 or later.

```bash
npm install -g ringee
ringee login
```

Match the code shown in your terminal with the one in your browser, select the
workspace and authorize the login. Over SSH, use `ringee login --no-browser`
and open the displayed URL on another device. The CLI saves a personal API key
for that terminal.

```bash
ringee whoami
ringee workspace list
ringee contacts search acme --json
```

For CI, set `RINGEE_API_KEY` from a secret store. Create that personal key from
**Settings → Connectors → API keys** in the dashboard. Use `ringee config check`
to verify the MCP connection. Run `ringee logout` to revoke a saved terminal login.

## Generic tool invocation

The source CLI adds `ringee call`. From a Ringee checkout with dependencies
installed, try it with a read tool.

```bash
pnpm ringee call search_contacts --input '{"query":"acme","limit":5}' --json
```

Use `--input` for a JSON object with the tool's arguments. Pass `--yes` after
confirming a sensitive or destructive action, or an operation with a catalog
confirmation requirement. A tool absent from the local catalog needs
`--yes` unless the server explicitly marks it read-only. Include any
confirmation fields the tool schema requires in the JSON itself.

Use `--json` to consume command results in scripts. The source CLI exits 1
on a refusal, including on older servers that report it as `ok: false`.
With the published CLI 0.3.0, [also check the JSON result for a refusal](errors.md#mcp-and-cli).

[CLI reference](../generated/cli.md) ·
[MCP tools and inputs](../generated/mcp-tools.md) · [Errors](errors.md)
