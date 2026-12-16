# Ringee CLI changelog

## 0.4.0 (2026-12-15)

- Added `ringee call <tool> --input '<JSON object>'`. A tool in the local
  catalog follows its catalog policy: it needs `--yes` when that policy asks
  for confirmation or marks it sensitive or destructive. Any other tool needs
  `--yes` unless the server advertises it as read-only and not destructive.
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
