/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException, HttpStatus } from "@nestjs/common";
import { SharedCallRateLimitGuard } from "./shared-call-rate-limit.guard";

function build(
  redis: {
    isReady?: () => boolean;
    incrementWithExpiry?: (key: string, seconds: number) => Promise<number>;
  } = {},
) {
  const keys: string[] = [];
  const headers: Record<string, string> = {};
  const guard = new SharedCallRateLimitGuard({
    isReady: redis.isReady ?? (() => true),
    incrementWithExpiry: async (key: string, seconds: number) => {
      keys.push(key);
      return redis.incrementWithExpiry
        ? redis.incrementWithExpiry(key, seconds)
        : 1;
    },
  } as never);
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ ip: "203.0.113.7", headers: {}, socket: {} }),
      getResponse: () => ({
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
      }),
    }),
  } as never;
  return { guard, context, keys, headers };
}

describe("SharedCallRateLimitGuard (CALL-017)", () => {
  it("counts per client address and refuses past the limit", async () => {
    const ok = build({ incrementWithExpiry: async () => 300 });
    assert.equal(await ok.guard.canActivate(ok.context), true);
    assert.deepEqual(ok.keys, ["ringee:call-share:rl:ip:203.0.113.7"]);

    const over = build({ incrementWithExpiry: async () => 301 });
    await assert.rejects(over.guard.canActivate(over.context), (error) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), HttpStatus.TOO_MANY_REQUESTS);
      return true;
    });
    assert.equal(over.headers["Retry-After"], "60");
  });

  it("lets the request through at once while Redis is down, sending nothing", async () => {
    const down = build({ isReady: () => false });
    assert.equal(await down.guard.canActivate(down.context), true);
    assert.deepEqual(down.keys, []);
  });

  it("does not wait for a counter that never answers", async () => {
    const hung = build({ incrementWithExpiry: () => new Promise(() => {}) });
    const started = Date.now();
    assert.equal(await hung.guard.canActivate(hung.context), true);
    assert.ok(Date.now() - started < 2_000);
  });

  it("lets the request through when the counter fails", async () => {
    const failing = build({
      incrementWithExpiry: async () => {
        throw new Error("redis down");
      },
    });
    assert.equal(await failing.guard.canActivate(failing.context), true);
  });
});
