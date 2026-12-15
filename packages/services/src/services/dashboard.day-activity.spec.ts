/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { OwnershipContext } from "@ringee/platform";
import { DashboardService } from "./dashboard.service";

/**
 * DP-205: one calendar day of a workspace, composed in the service (it was in
 * the MCP adapter). The member scope reaches both the call and the callback
 * reads, and the window follows the requested offset.
 */
const ctx: OwnershipContext = { userId: "user-1", organizationId: "org-1" };

function build() {
  const reads: Array<{ kind: string; owner: unknown; options: any }> = [];
  const calls = [
    { id: "c1", outcome: "sale" },
    { id: "c2", outcome: "sale" },
    { id: "c3", outcome: null },
  ];
  const service = new DashboardService(
    {} as never,
    {
      listByOwnerPaginated: async (owner: unknown, options: unknown) => {
        reads.push({ kind: "calls", owner, options });
        return { data: calls, total: 7, page: 1, totalPages: 3 };
      },
    } as never,
    {
      listForOwner: async (owner: unknown, options: unknown) => {
        reads.push({ kind: "callbacks", owner, options });
        return { data: [], meta: { total: 0 } };
      },
    } as never,
    {
      listMeetings: async (owner: unknown, options: unknown) => {
        reads.push({ kind: "meetings", owner, options });
        return { data: [], meta: { total: 0 } };
      },
    } as never,
  );
  return { service, reads };
}

describe("DashboardService.getDayActivity", () => {
  it("narrows calls and callbacks to the member and reads the day's window", async () => {
    const { service, reads } = build();
    const day = await service.getDayActivity(ctx, {
      date: "2026-06-02",
      utcOffset: "-04:00",
      memberUserId: "user-1",
    });
    assert.equal(day.window.start.toISOString(), "2026-06-02T04:00:00.000Z");
    const callRead = reads.find((r) => r.kind === "calls")!;
    assert.equal(callRead.options.userId, "user-1");
    assert.equal(callRead.options.limit, 50);
    assert.equal(callRead.options.includePublicRecordings, true);
    assert.equal(callRead.options.dateFrom, "2026-06-02T04:00:00.000Z");
    assert.equal(callRead.options.dateTo, "2026-06-03T03:59:59.999Z");
    const callbackRead = reads.find((r) => r.kind === "callbacks")!;
    assert.equal(callbackRead.options.userId, "user-1");
    assert.equal(callbackRead.options.viewerMemberId, "user-1");
    assert.deepEqual(callbackRead.owner, ctx);
  });

  it("counts the returned calls by outcome", async () => {
    const { service } = build();
    const day = await service.getDayActivity(ctx, { date: "2026-06-02" });
    assert.deepEqual(day.calls.outcomeCounts, { sale: 2, no_outcome: 1 });
    assert.equal(day.calls.total, 7);
  });

  it('maps campaignId "none" to calls outside any campaign', async () => {
    const { service, reads } = build();
    await service.getDayActivity(ctx, {
      date: "2026-06-02",
      campaignId: "none",
    });
    const options = reads.find((r) => r.kind === "calls")!.options;
    assert.equal(options.excludeCampaignCalls, true);
    assert.equal(options.campaignId, undefined);
  });

  it("skips callbacks and meetings when not asked for", async () => {
    const { service, reads } = build();
    const day = await service.getDayActivity(ctx, {
      date: "2026-06-02",
      includeCallbacks: false,
      includeMeetings: false,
    });
    assert.equal(day.callbacks, null);
    assert.equal(day.meetings, null);
    assert.deepEqual(
      reads.map((r) => r.kind),
      ["calls"],
    );
  });
});
