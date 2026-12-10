import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AiVoiceAgentCallDispatchRepository } from "./ai-voice-agent-call-dispatch.repository";

describe("queued call cancellation scope (DP-105)", () => {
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
