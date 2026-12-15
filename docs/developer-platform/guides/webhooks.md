# Receive Custom Integration webhooks

In your workspace, open **Integrations → Custom Integrations** and select the
integration. In **Outbound**, enter your HTTPS receiver URL, select the events
to receive and save. The dashboard can send a test delivery and shows the
recorded attempts.

The webhook signing secret is shown once, when you create the integration.
Store it then: the integration's page does not show it again. If it is lost,
choose **Regenerate signing secret** in the integration's **Settings**, which
shows a new secret once. Every delivery attempt after that, including retries
of earlier events, is signed with the new secret, so update your receivers to
use it.

## Verify every delivery

Before parsing JSON or acting on an event, verify `Ringee-Signature`, which
has the form `t=<unix seconds>,v1=<hex signature>`. Ringee also sends
`Ringee-Timestamp` with the same timestamp.

1. Read the timestamp and the `v1` signature from the signature header.
   Reject a malformed header and timestamps outside your replay window.
   The published Ringee n8n node accepts a five-minute difference.
2. Use HMAC-SHA256 with the webhook signing secret over the timestamp,
   a period and the exact raw request body bytes. Parse the received
   signature from hex and compare the bytes in constant time.
3. Parse the verified JSON. The envelope has `event`, `eventId`,
   `occurredAt`, `workspaceId`, `integrationId` and `data`.

Ringee retries failed deliveries with backoff. Each attempt gets a fresh
signature and the same `eventId`. Store the verified payload and its unique
`eventId` together in a durable write before returning 2xx. Return 2xx for a
retry whose event you have already stored. Process the stored event from a
worker that can resume unfinished work after a crash.

A `call.completed` event can arrive before the recording or analysis is ready.
Use `recording.ready` or read the relevant call after processing completes.

[Event names and payloads](../../../packages/platform/src/custom-integrations/event-spec.ts) ·
[Signature contract tests](../../../packages/platform/src/custom-integrations/webhook-contract.test.ts) ·
[Public API](public-api.md)
