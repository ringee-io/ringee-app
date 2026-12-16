# Error handling

## Public API

Read the HTTP status and the response body. Most errors carry `statusCode`,
`message` and `error`. Some also carry a machine-readable `code`. Validation
messages can be a string or an array. Check each operation in the
[OpenAPI reference](../generated/openapi.json) for its error responses.

| Status | Meaning and handling                                                                                                                                                                |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `400`  | Correct an invalid request. For contact creation, a duplicate can also return `400`.                                                                                                |
| `401`  | Check the Custom Integration key and whether the integration is enabled.                                                                                                            |
| `403`  | Check whether the credential has access to the operation.                                                                                                                           |
| `404`  | Check the resource ID, its workspace and whether the route is deployed.                                                                                                             |
| `409`  | Inspect `code` on operations that send it. `call_not_cancellable` means the call is no longer queued. Keyed start conflicts are covered in the [idempotency guide](idempotency.md). |
| `422`  | Correct the request. For keyed starts, this can indicate that the key was used with a different agent or destination.                                                               |
| `429`  | For API pacing, wait for the `Retry-After` interval. Dispatch capacity refusals can include `retryAfterMs` in the body.                                                             |

## MCP and CLI

Treat `isError: true` or a JSON result with `ok: false` as a tool refusal.
Older servers may return `ok: false` and `error` in the JSON text without
setting `isError`. Read the JSON object from `structuredContent` when available
or parse the text block. An error can also carry a `code`, for example
`validation_failed`, `forbidden`, `not_found`, `insufficient_credits` or
`call_not_cancellable`. Input validation and protocol failures can use the
MCP error response instead.

Since 0.4.0 the CLI reports failures on stderr and exits 1. With `--json`, its
generic `ringee call` prints Ringee's refusal object on stdout when
the server supplies one. Curated commands also preserve legacy `ok: false`
objects on stdout when an older server returns them as tool results.
With CLI 0.3.0 or earlier, also check JSON stdout for `ok: false`. That release
can exit 0 when an older server omits `isError`.

[Public API reference](../generated/openapi.json) ·
[MCP tools](../generated/mcp-tools.md) · [CLI reference](../generated/cli.md)
