import type { Server } from "node:http";

/**
 * How long the load balancer in front of the API keeps an idle connection open
 * (ringee-infra, the ALB's `idle_timeout`). The server's own keep-alive must
 * stay above it — see {@link applyHttpServerTimeouts}.
 */
export const LOAD_BALANCER_IDLE_TIMEOUT_MS = 120_000;

/**
 * Keep idle connections open longer than the load balancer does.
 *
 * The ALB reuses a kept-alive connection to the task for later requests. Node
 * closes an idle one after 5 s by default, so a request the ALB sends down a
 * connection Node is closing at that moment fails with a 502 that never reaches
 * the application. Telnyx webhooks were lost that way: 127 ALB 502s between
 * 2026-11-06 and 2026-12-03, `call.cost` among them. Holding connections longer
 * than the ALB makes the ALB the side that closes them.
 *
 * `headersTimeout` must exceed `keepAliveTimeout`, or Node can drop a
 * connection while the next request's headers are still arriving.
 */
export function applyHttpServerTimeouts(
  server: Pick<Server, "keepAliveTimeout" | "headersTimeout">,
): void {
  server.keepAliveTimeout = LOAD_BALANCER_IDLE_TIMEOUT_MS + 5_000;
  server.headersTimeout = server.keepAliveTimeout + 1_000;
}
