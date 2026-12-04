import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UnauthorizedException } from "@nestjs/common";
import { CallController } from "./call.controller";

const COST_EVENT = {
  data: {
    event_type: "call.cost",
    payload: { call_control_id: "v3:leg-1", total_cost: "0.0140" },
  },
  meta: { attempt: 2 },
};

function setup(verified = true) {
  const handled: unknown[] = [];
  const controller = new CallController(
    {
      handleTelephonyEvent: async (event: unknown) => {
        handled.push(event);
      },
      findByControlId: async () => null,
    } as never,
    { onCallCompleted: async () => undefined } as never,
    { verify: () => verified } as never,
    {
      normalize: (event: { event_type: string; payload: object }) => ({
        type: event.event_type,
        callControlId: "v3:leg-1",
        payload: event.payload,
      }),
    } as never,
  );
  const req = { rawBody: Buffer.from(JSON.stringify(COST_EVENT)) };
  return { controller, handled, req };
}

describe("CallController failover delivery", () => {
  /**
   * Telnyx redelivers to the failover URL whatever the primary did not take.
   * Acknowledged unprocessed, every `call.cost` that landed there was a call
   * nobody paid for.
   */
  it("handles the redelivered event exactly as the primary would", async () => {
    const { controller, handled, req } = setup();

    const result = await controller.handleTelnyxFailover(
      req as never,
      "signature",
      "1796406502",
      COST_EVENT,
    );

    assert.deepEqual(result, { received: true });
    assert.equal(handled.length, 1);
    assert.equal((handled[0] as { type: string }).type, "call.cost");
  });

  it("still refuses an event whose signature does not verify", async () => {
    const { controller, handled, req } = setup(false);

    await assert.rejects(
      controller.handleTelnyxFailover(
        req as never,
        "forged",
        "1796406502",
        COST_EVENT,
      ),
      UnauthorizedException,
    );
    assert.deepEqual(handled, []);
  });
});
