/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpException, HttpStatus } from "@nestjs/common";
import { DemoRequestRateLimitGuard } from "./demo-request-rate-limit.guard";

function build(count: number | Error, ready = true) {
  const counted: Array<{ key: string; seconds: number }> = [];
  const guard = new DemoRequestRateLimitGuard({
    isReady: () => ready,
    incrementWithExpiry: async (key: string, seconds: number) => {
      counted.push({ key, seconds });
      if (count instanceof Error) throw count;
      return count;
    },
  } as never);
  const context = {
    switchToHttp: () => ({
      getRequest: () => ({ ip: "203.0.113.7", headers: {}, socket: {} }),
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as never;
  return { guard, context, counted };
}

describe("DemoRequestRateLimitGuard (LIFE-004)", () => {
  it("lets one client address send thirty requests an hour, and no more", async () => {
    const last = build(30);
    assert.equal(await last.guard.canActivate(last.context), true);
    assert.deepEqual(last.counted, [
      { key: "ringee:demo-request:rl:ip:203.0.113.7", seconds: 3600 },
    ]);

    const over = build(31);
    await assert.rejects(over.guard.canActivate(over.context), (error) => {
      assert.ok(error instanceof HttpException);
      assert.equal(error.getStatus(), HttpStatus.TOO_MANY_REQUESTS);
      return true;
    });
  });

  it("keeps the form open while Redis is down: it paces, it admits nobody", async () => {
    for (const { guard, context } of [
      build(31, false),
      build(new Error("connection lost")),
    ]) {
      assert.equal(await guard.canActivate(context), true);
    }
  });

  it("is built by Nest with the dependency of the guard it extends", () => {
    const [redis] = Reflect.getMetadata(
      "design:paramtypes",
      DemoRequestRateLimitGuard,
    ) as Array<{ name: string }>;
    assert.equal(redis.name, "RedisService");
  });
});
