# Retry an AI voice agent start safely

Generate and store one caller-supplied idempotency key per intended call before
the first request. Reuse it if a response is lost or the request times out.
Keys are 1–255 characters and accept letters, digits and `._:@/+=~-`.

| Interface  | Pass the key                                                               |
| ---------- | -------------------------------------------------------------------------- |
| Public API | `Idempotency-Key` header on `POST /api/v1/ai-voice-agents/{agentId}/calls` |
| MCP        | `idempotencyKey` argument to `start_ai_voice_agent_call`                   |
| Source CLI | `--idempotency-key` on `ringee voice-agents call`                          |

Public API keys are scoped to the authenticated integration. MCP and CLI
keys are scoped to the authenticated user and active workspace. Use the same
interface and credential scope when retrying. Keep the agent, destination and
input values the same. The original call keeps its variables and metadata on
replay even if you send different values.

- A queued start returns REST `202` with `status: "queued"`. Poll the call's
  result using its returned ID.
- A successful replay returns the original call ID. REST returns `200` with
  `Idempotent-Replayed: true`. Keyed REST and MCP/CLI results carry
  `idempotent_replayed: true` on replay.
- Reusing a key for another agent or destination returns REST `422`. Assign
  a new key only for a different intended call.
- `idempotency_key_failed`, `idempotency_key_cancelled` and
  `idempotency_key_expired` report a prior attempt that stopped before dialing.
  The `expired` code means the queued call reached its deadline. Ringee keeps
  the key bound to the original attempt, so retries with that key return the
  same refusal. Create a new key only when you deliberately start a fresh
  attempt.
- A replay that still reports `created` can be ambiguous. Check the original
  call before deciding to submit another.

[OpenAPI reference](../generated/openapi.json) · [MCP tools](../generated/mcp-tools.md) ·
[CLI reference](../generated/cli.md)
