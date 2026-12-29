import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { CampaignService } from "../campaign.service";
import { CampaignConfigService } from "./campaign-config.service";
import { OutboundAnalyticsService } from "./outbound-analytics.service";
import { fromIntegrationKey, type OwnershipContext } from "@ringee/platform";

const ctx = { userId: "caller", organizationId: "org" };
const summary = {
  totalAttempts: 17,
  connected: 8,
  conversions: 2,
  avgHandleTimeSec: 60,
  uniqueLeadsDialed: 15,
  contactRate: 8 / 17,
  conversionRate: 2 / 17,
};
const leadsByStatus = [{ status: "pending", count: 3 }];
const analyticsResults = {
  getCampaignSummary: { ...summary, leadsByStatus },
  getAgentPerformance: [
    {
      agentUserId: "agent",
      attempts: 11,
      connected: 6,
      totalTalkSec: 240,
      conversions: 1,
      contactRate: 6 / 11,
    },
  ],
  getDispositionDistribution: [
    { dispositionCode: "qualified", count: 7, percentage: 70 },
  ],
  getDispositionsByAgent: [
    { agentUserId: "agent", dispositionCode: "qualified", count: 5 },
  ],
  getHourlyCallVolume: [{ hour: 9, attempts: 13, connected: 4 }],
};

function fixture(
  options: {
    admin?: boolean;
    assigned?: boolean;
    member?: boolean;
    organizationId?: string;
    missing?: boolean;
  } = {},
) {
  const effects: string[] = [];
  const campaign = options.missing
    ? null
    : {
        id: "campaign",
        organizationId: options.organizationId ?? "org",
        status: "active",
      };
  const campaigns = Object.assign(Object.create(CampaignService.prototype), {
    organizations: {
      isWorkspaceAdmin: async () => options.admin ?? true,
      isWorkspaceMember: async () => options.member ?? true,
    },
    campaignRepo: { findById: async () => campaign },
    campaignMemberRepo: { isMember: async () => options.assigned ?? true },
    campaignLeadRepo: {
      findByIdWithContact: async (id: string, campaignId = "campaign") =>
        id === "lead" && campaignId === "campaign"
          ? { id, campaignId, status: "pending" }
          : null,
      deleteById: async () => {
        effects.push("delete");
      },
      findExistingContactIds: async () => [],
    },
    leadWrites: {
      releaseLeadsIfRunning: async () => {
        effects.push("add");
      },
    },
  }) as CampaignService;
  const config = Object.assign(Object.create(CampaignConfigService.prototype), {
    organizations: { isWorkspaceAdmin: async () => options.admin ?? true },
    campaignRepo: {
      findById: async () => campaign,
      updateStatus: async (_id: string, status: string) => {
        effects.push("transition");
        return { ...campaign, status };
      },
    },
  }) as CampaignConfigService;
  const read =
    <T>(result: T) =>
    async () => {
      effects.push("analytics");
      return result;
    };
  const analytics = new OutboundAnalyticsService(
    {
      getCampaignSummary: read(summary),
      getAgentPerformance: read(analyticsResults.getAgentPerformance),
      getDispositionDistribution: read(
        analyticsResults.getDispositionDistribution,
      ),
      getDispositionsByAgent: read(analyticsResults.getDispositionsByAgent),
      getHourlyCallVolume: read(analyticsResults.getHourlyCallVolume),
    } as never,
    { countByStatus: read(leadsByStatus) } as never,
    campaigns,
    {
      isWorkspaceAdmin: async () => options.admin ?? true,
      isWorkspaceMember: async () => options.member ?? true,
    } as never,
  );
  return { campaigns, config, analytics, effects };
}

const writes = {
  addLeadsManually: (
    f: ReturnType<typeof fixture>,
    owner: OwnershipContext = ctx,
  ) => f.campaigns.addLeadsManually(owner, "campaign", []),
  deleteLead: (f: ReturnType<typeof fixture>, owner: OwnershipContext = ctx) =>
    f.campaigns.deleteLead(owner, "campaign", "lead"),
  transitionStatus: (
    f: ReturnType<typeof fixture>,
    owner: OwnershipContext = ctx,
  ) => f.config.transitionStatus(owner, "campaign", "paused"),
};

describe("campaign write authority in the owning service (DP-102)", () => {
  for (const [name, invoke] of Object.entries(writes)) {
    it(`${name}: refuses members without an adapter, even when assigned`, async () => {
      const f = fixture({ admin: false, assigned: true });
      await assert.rejects(invoke(f), ForbiddenException);
      assert.deepEqual(f.effects, []);
    });
    it(`${name}: permits an administrator in the campaign workspace`, async () => {
      const f = fixture();
      const result = await invoke(f);
      assert.deepEqual(
        result,
        name === "transitionStatus"
          ? { id: "campaign", organizationId: "org", status: "paused" }
          : name === "deleteLead"
            ? { success: true }
            : {
                success: true,
                summary: {
                  totalRows: 0,
                  contactsCreated: 0,
                  leadsAdded: 0,
                  duplicatesSkipped: 0,
                  invalidRows: 0,
                  errors: [],
                },
              },
      );
    });
    for (const scenario of ["foreign", "personal", "missing"] as const) {
      it(`${name}: refuses a ${scenario} campaign before writing`, async () => {
        const f = fixture({
          organizationId: scenario === "foreign" ? "other" : undefined,
          missing: scenario === "missing",
        });
        await assert.rejects(
          invoke(
            f,
            scenario === "personal"
              ? { ...ctx, organizationId: undefined }
              : ctx,
          ),
        );
        assert.deepEqual(f.effects, []);
      });
    }
  }
});

describe("programmable campaign access", () => {
  const integration = fromIntegrationKey({
    ...ctx,
    integrationId: "integration",
  });

  it("lets integration keys read the workspace and requires a current admin for writes", async () => {
    const f = fixture({ admin: false, member: false, assigned: false });
    assert.equal(
      (await f.campaigns.getForClient(integration, "campaign")).id,
      "campaign",
    );
    await assert.rejects(
      f.campaigns.getForClient(ctx, "campaign"),
      ForbiddenException,
    );
    await assert.rejects(
      f.campaigns.addLeadsManually(integration, "campaign", []),
      ForbiddenException,
    );
    assert.deepEqual(f.effects, []);
  });

  it("opens a lead inside a campaign the person may open, and nowhere else", async () => {
    const f = fixture({ admin: false });
    const lead = await f.campaigns.findLeadForClient(ctx, "campaign", "lead");
    assert.equal(lead.id, "lead");
    await assert.rejects(
      f.campaigns.findLeadForClient(ctx, "campaign", "of-another-campaign"),
      NotFoundException,
    );
    await assert.rejects(
      fixture({ admin: false, assigned: false }).campaigns.findLeadForClient(
        ctx,
        "campaign",
        "lead",
      ),
      ForbiddenException,
    );
  });

  it("checks a person's campaign assignment before an analytics read", async () => {
    const f = fixture({ admin: false, assigned: false });
    await assert.rejects(
      f.analytics.getCampaignReport(ctx, "campaign", {}),
      ForbiddenException,
    );
    assert.deepEqual(f.effects, []);
    const result = await f.analytics.getCampaignReport(
      integration,
      "campaign",
      { includeAgents: false },
    );
    assert.equal(result.summary.totalAttempts, 17);
    assert.equal(result.agents, undefined);
  });

  it("answers the same way for a foreign and a missing campaign", async () => {
    for (const options of [
      { organizationId: "elsewhere" },
      { missing: true },
    ]) {
      const f = fixture(options);
      await assert.rejects(
        f.campaigns.getForClient(integration, "campaign"),
        NotFoundException,
      );
      await assert.rejects(
        f.campaigns.addLeadsManually(integration, "campaign", []),
        NotFoundException,
      );
      assert.deepEqual(f.effects, []);
    }
  });
});

describe("campaign analytics authorize inside every service entry point (DP-102)", () => {
  const methods = [
    "getCampaignSummary",
    "getAgentPerformance",
    "getDispositionDistribution",
    "getDispositionsByAgent",
    "getHourlyCallVolume",
  ] as const;
  for (const method of methods) {
    for (const admin of [true, false]) {
      it(`${method}: permits ${admin ? "admins" : "assigned members"}`, async () => {
        const f = fixture({ admin });
        assert.deepEqual(
          await f.analytics[method](ctx, "campaign"),
          analyticsResults[method],
        );
      });
    }
    for (const options of [
      { admin: false, assigned: false },
      { admin: false, member: false },
      { organizationId: "other" },
      { missing: true },
    ]) {
      it(`${method}: refuses ${JSON.stringify(options)} before querying`, async () => {
        const f = fixture(options);
        await assert.rejects(f.analytics[method](ctx, "campaign"));
        assert.deepEqual(f.effects, []);
      });
    }
    it(`${method}: refuses a personal workspace`, async () => {
      const f = fixture();
      await assert.rejects(
        f.analytics[method]({ userId: ctx.userId }, "campaign"),
        ForbiddenException,
      );
      assert.deepEqual(f.effects, []);
    });
  }

  it("reports a missing campaign through the existing service error", async () => {
    const f = fixture({ missing: true });
    await assert.rejects(
      f.analytics.getCampaignSummary(ctx, "campaign"),
      NotFoundException,
    );
  });
});
