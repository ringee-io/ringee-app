import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LOAD_BALANCER_IDLE_TIMEOUT_MS,
  applyHttpServerTimeouts,
} from "./http-server-timeouts";

describe("applyHttpServerTimeouts", () => {
  /**
   * The load balancer, not Node, has to be the side that closes an idle
   * connection: the other way round it answers 502 for a request sent on a
   * connection Node just closed, and a provider webhook is lost.
   */
  it("keeps idle connections longer than the load balancer does", () => {
    const server = { keepAliveTimeout: 5_000, headersTimeout: 60_000 };
    applyHttpServerTimeouts(server);

    assert.ok(server.keepAliveTimeout > LOAD_BALANCER_IDLE_TIMEOUT_MS);
    assert.ok(server.headersTimeout > server.keepAliveTimeout);
  });
});
