import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConflictException, NotFoundException } from "@nestjs/common";
import { VoiceAgentCallService } from "./voice-agent-call.service";

const ctx = { userId: "caller", organizationId: "org" };
describe("VoiceAgentCallService.cancelQueued (DP-105)", () => {
  it("passes the member restriction to the atomic cancellation", async () => {
    const service = Object.assign(
      Object.create(VoiceAgentCallService.prototype),
      {
        dispatches: {
          cancel: async (
            owner: unknown,
            id: string,
            now: unknown,
            memberUserId: string,
          ) => {
            assert.deepEqual(owner, ctx);
            assert.equal(id, "call");
            assert.ok(now instanceof Date);
            assert.equal(memberUserId, "caller");
            return { result: "cancelled" };
          },
        },
      },
    ) as VoiceAgentCallService;
    assert.deepEqual(
      await service.cancelQueued(ctx, "call", { memberUserId: "caller" }),
      { id: "call", status: "cancelled" },
    );
  });
  for (const status of ["initiating", "cancelled", "expired", "completed"]) {
    it(`refuses a call that is ${status} with the existing conflict code`, async () => {
      const service = Object.assign(
        Object.create(VoiceAgentCallService.prototype),
        {
          dispatches: {
            cancel: async () => ({ result: "not_cancellable", status }),
          },
        },
      ) as VoiceAgentCallService;
      await assert.rejects(
        service.cancelQueued(ctx, "call"),
        (error: unknown) => {
          assert.ok(error instanceof ConflictException);
          assert.equal(
            (error.getResponse() as { code: string }).code,
            "call_not_cancellable",
          );
          return true;
        },
      );
    });
  }
  it("does not reveal a call outside the authorized scope", async () => {
    const service = Object.assign(
      Object.create(VoiceAgentCallService.prototype),
      {
        dispatches: { cancel: async () => ({ result: "not_found" }) },
      },
    ) as VoiceAgentCallService;
    await assert.rejects(service.cancelQueued(ctx, "call"), NotFoundException);
  });
});
