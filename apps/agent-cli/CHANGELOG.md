# Ringee CLI changelog

## 0.4.0 (unreleased)

- Added `ringee call <tool> --input '<JSON object>'` with confirmation checks
  for sensitive and destructive tools and tools without a read-only hint.
- CLI help includes catalog descriptions and MCP tool names for curated commands.
- Older servers' `ok: false` responses now produce a nonzero exit status.
  `--json` keeps the server's refusal object available to scripts.
- Retired UUID connection variables report `410 Gone` and yield to a usable
  saved login or explicit API key.
- Added contact upsert, notes, lists and tags, call detail, callback and
  meeting operations, DNC checks and voice agent discovery. AI voice agent
  starts accept `--idempotency-key`, and queued calls can be cancelled.

See the [CLI quickstart](../../docs/developer-platform/guides/cli.md)
and the [command reference](../../docs/developer-platform/generated/cli.md).
