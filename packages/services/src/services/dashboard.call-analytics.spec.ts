/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { AgentFilterTooBroadError } from "@ringee/database";
import { DashboardService } from "./dashboard.service";

/**
 * The analytics behind `get_call_analytics` and `query_call_analytics`: an AI
 * voice agent filter counts callbacks by who places them (CALL-016), and a
 * period with more of them than one request tells apart is refused with the
 * same answer the Callbacks screen gives.
 */
describe("DashboardService.getCallAnalytics", () => {
  it("asks for a shorter period instead of guessing whose callbacks they are", async () => {
    const service = new DashboardService(
      {
        getKpis: async () => {
          throw new AgentFilterTooBroadError();
        },
        getOutcomeFunnel: async () => [],
        getCallsByOutcome: async () => [],
      } as never,
      {} as never,
      {} as never,
      {} as never,
    );
    await assert.rejects(
      service.getCallAnalytics(
        { userId: "user-1", organizationId: "org-1" },
        true,
        { aiAgent: { kind: "any" } },
      ),
      (error: unknown) =>
        error instanceof BadRequestException &&
        /Choose a shorter period/.test(error.message),
    );
  });
});
