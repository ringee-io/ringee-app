/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { McpFunc } from "./mcp.func";

const ctx = { userId: "user-1", organizationId: "org-1" };
describe("MCP campaign local schedule visibility", () => {
  it("includes the optional flag with the existing schedule, defaulting old rows to false", async () => {
    const campaign = {
      id: "campaign",
      name: "Local",
      status: "active",
      timezone: "America/New_York",
      workStartMin: 540,
      workEndMin: 1020,
      workDays: [1, 2, 3, 4, 5],
      respectLeadTimezone: true as boolean | undefined,
    };
    const service = Object.assign(Object.create(McpFunc.prototype), {
      isOrgAdmin: async () => true,
      campaignService: { getForClient: async () => campaign },
    }) as McpFunc;
    const result = JSON.parse(
      (await service.getCampaign(ctx, { campaignId: campaign.id }))[0].text,
    );
    assert.deepEqual(result.workingHours, {
      timezone: "America/New_York",
      respectLeadTimezone: true,
      start: "09:00",
      end: "17:00",
      days: [1, 2, 3, 4, 5],
    });
    campaign.respectLeadTimezone = undefined;
    assert.equal(
      JSON.parse(
        (await service.getCampaign(ctx, { campaignId: campaign.id }))[0].text,
      ).workingHours.respectLeadTimezone,
      false,
    );
  });

  it("preserves the service's lead deferral reason without changing existing status fields", async () => {
    const callingSchedule = {
      eligible: false,
      timezone: null,
      reason: "ambiguous_timezone",
    };
    const service = Object.assign(Object.create(McpFunc.prototype), {
      isOrgAdmin: async () => true,
      campaignService: {
        getLeadsForClient: async () => ({
          data: [
            { id: "lead", status: "queued", attempts: 0, callingSchedule },
          ],
          meta: { total: 1, page: 1, limit: 10, totalPages: 1 },
        }),
      },
    }) as McpFunc;
    const result = JSON.parse(
      (await service.listCampaignLeads(ctx, { campaignId: "campaign" }))[0]
        .text,
    );
    assert.deepEqual(result.leads[0].callingSchedule, callingSchedule);
    assert.equal(result.leads[0].status, "queued");
    assert.equal(result.leads[0].attempts, 0);
  });
});
