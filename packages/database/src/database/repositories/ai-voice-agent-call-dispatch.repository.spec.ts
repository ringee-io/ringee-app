import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiVoiceAgentCallDispatchRepository } from "./ai-voice-agent-call-dispatch.repository";

describe("queued call cancellation scope (DP-105)", () => {
  it("reports the persisted status when dispatch wins after the ownership read", async () => {
    let status = "queued";
    const reads: unknown[] = [];
    let dispatchWrites = 0;
    const tx = {
      aiVoiceAgentCall: {
        findFirst: async (query: unknown) => {
          reads.push(query);
          return { id: "call", status };
        },
        updateMany: async () => {
          status = "created";
          return { count: 0 };
        },
      },
      aiVoiceAgentCallDispatch: {
        updateMany: async () => {
          dispatchWrites++;
        },
      },
    };
    const repository = new AiVoiceAgentCallDispatchRepository({
      $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
    } as never);
    assert.deepEqual(
      await repository.cancel(
        { userId: "caller", organizationId: "org" },
        "call",
        new Date(),
        "member",
      ),
      { result: "not_cancellable", status: "created" },
    );
    assert.deepEqual(reads, [
      {
        where: { id: "call", organizationId: "org", userId: "member" },
        select: { id: true, status: true },
      },
      {
        where: { id: "call", organizationId: "org", userId: "member" },
        select: { status: true },
      },
    ]);
    assert.equal(dispatchWrites, 0);
  });

  for (const organizationId of ["org", null]) {
    for (const memberUserId of ["member", undefined]) {
      it(`checks workspace ${organizationId ?? "personal"} and member ${memberUserId ?? "all"} before mutating`, async () => {
        const reads: unknown[] = [];
        let writes = 0;
        const tx = {
          aiVoiceAgentCall: {
            findFirst: async (query: unknown) => {
              reads.push(query);
              return null;
            },
            updateMany: async () => {
              writes++;
              return { count: 1 };
            },
          },
          aiVoiceAgentCallDispatch: {
            updateMany: async () => {
              writes++;
            },
          },
        };
        const repository = new AiVoiceAgentCallDispatchRepository({
          $transaction: async (run: (client: typeof tx) => unknown) => run(tx),
        } as never);
        assert.deepEqual(
          await repository.cancel(
            { userId: "caller", organizationId },
            "foreign-call",
            new Date(),
            memberUserId,
          ),
          { result: "not_found" },
        );
        assert.deepEqual(reads, [
          {
            where: {
              id: "foreign-call",
              ...(organizationId
                ? { organizationId }
                : { userId: "caller", organizationId: null }),
              ...(organizationId && memberUserId
                ? { userId: memberUserId }
                : {}),
            },
            select: { id: true, status: true },
          },
        ]);
        assert.equal(writes, 0);
      });
    }
  }
});
