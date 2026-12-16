/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BadRequestException,
  ForbiddenException,
  ConflictException,
} from "@nestjs/common";
import { Prisma } from "@ringee/database";
import { CampaignConfigService } from "./campaign-config.service";
import { CampaignService } from "../campaign.service";
import { RetryEngine } from "./retry-engine.service";

const ctx = { userId: "user-1", organizationId: "org-1" };
function fixture(
  admin = true,
  writeError?: Error,
  activateDuringWrite = false,
) {
  const campaign = {
    id: "campaign-1",
    organizationId: "org-1",
    status: "draft",
    respectLeadTimezone: false,
    qualificationSettings: null as unknown,
  };
  const writes: unknown[] = [];
  const repo = {
    create: async (
      _userId: string,
      _organizationId: string,
      data: { respectLeadTimezone?: boolean; qualificationSettings?: unknown },
    ) => {
      campaign.respectLeadTimezone = data.respectLeadTimezone ?? false;
      campaign.qualificationSettings = data.qualificationSettings ?? null;
      return campaign;
    },
    findById: async () => ({ ...campaign }),
    update: async (_id: string, data: object, expectedStatuses?: string[]) => {
      if (writeError) throw writeError;
      if (activateDuringWrite) campaign.status = "active";
      if (expectedStatuses && !expectedStatuses.includes(campaign.status))
        throw new Prisma.PrismaClientKnownRequestError("Status changed", {
          code: "P2025",
          clientVersion: "test",
        });
      writes.push(data);
      Object.assign(campaign, data);
      if (
        (data as { qualificationSettings?: unknown }).qualificationSettings ===
        Prisma.DbNull
      )
        campaign.qualificationSettings = null;
      return { ...campaign };
    },
  };
  const service = new CampaignConfigService(
    repo as never,
    {} as never,
    {} as never,
    {} as never,
    { assertPickable: async () => {} } as never,
    {} as never,
    {} as never,
    {
      findByIdForOwner: async (_ctx: unknown, id: string) => ({
        id,
        type: "lead_qualification",
        status: "active",
      }),
    } as never,
    { isWorkspaceAdmin: async () => admin } as never,
  );
  return { service, campaign, writes };
}

describe("campaign local-timezone configuration", () => {
  it("requires a caller ID or selected pool for qualification activation instead of unrelated inventory", async () => {
    const campaign = {
      id: "campaign",
      organizationId: ctx.organizationId,
      status: "draft",
      qualificationSettings: { agentId: "agent" },
      numberPurchasedId: null,
      callerIdId: null,
      externalNumberId: null,
      rotationNumberIds: [] as string[],
      _count: { leads: 1 },
    };
    let inventoryReads = 0;
    const service = Object.assign(
      Object.create(CampaignConfigService.prototype),
      {
        getCampaignWithAuth: async () => ({ ...campaign }),
        organizations: { isWorkspaceAdmin: async () => true },
        dispositionService: {
          listByCampaign: async () => [{ id: "disposition" }],
        },
        numberPurchasedRepo: {
          findOne: async () => {
            inventoryReads++;
            return { id: "unselected" };
          },
        },
        leadQueueService: { queueAllPending: async () => {} },
        campaignRepo: {
          updateStatus: async (_id: string, status: string) => {
            campaign.status = status;
            return { ...campaign };
          },
        },
      },
    ) as CampaignConfigService;
    await assert.rejects(
      service.transitionStatus(ctx, campaign.id, "active"),
      /caller ID or caller-ID pool/,
    );
    assert.equal(campaign.status, "draft");
    campaign.rotationNumberIds = ["pool-number"];
    assert.equal(
      (await service.transitionStatus(ctx, campaign.id, "active")).status,
      "active",
    );
    assert.equal(inventoryReads, 0);
  });
  it("refuses a mode edit if activation wins during validation", async () => {
    const h = fixture(true, undefined, true);
    h.campaign.status = "paused";
    h.campaign.qualificationSettings = { agentId: "existing" };
    await assert.rejects(
      h.service.updateSettings(ctx, h.campaign.id, {
        qualificationSettings: null,
      }),
      ConflictException,
    );
    assert.deepEqual(h.campaign.qualificationSettings, { agentId: "existing" });
    assert.equal(h.writes.length, 0);
  });
  it("caps qualification retries at the campaign cap while preserving the human rule cap", async (t) => {
    const now = Date.parse("2026-11-30T18:00:00Z");
    t.mock.timers.enable({ apis: ["Date"], now });
    const lead = {
      id: "lead",
      status: "dialing",
      nextCallAt: null as Date | null,
      lockedBy: "session" as string | null,
      lockedAt: new Date(now) as Date | null,
    };
    const retry = new RetryEngine(
      {
        findByCampaignAndCategory: async () => ({
          maxAttempts: 5,
          delayMinutes: 10,
        }),
      } as never,
      {
        updateStatus: async (id: string, status: string, data: object) => {
          if (id === lead.id) Object.assign(lead, { status }, data);
        },
      } as never,
      { getCampaignById: async () => ({}) } as never,
    );
    const defaults = { maxAttempts: 3, retryDelayMin: 10 };
    assert.equal(
      (await retry.planRetry(ctx, "campaign", "no_contact", 3, defaults))
        .status,
      "exhausted",
    );
    assert.equal(
      await retry.evaluateRetry("campaign", "lead", "no_contact", 3, defaults),
      "retried",
    );
    assert.equal(lead.status, "queued");
    assert.equal(lead.nextCallAt?.getTime(), now + 10 * 60_000);
    assert.equal(lead.lockedBy, null);
    assert.equal(lead.lockedAt, null);
  });
  it("authorizes a qualification retry plan before reading its rule", async () => {
    let reads = 0;
    const retry = new RetryEngine(
      {
        findByCampaignAndCategory: async () => {
          reads++;
          return null;
        },
      } as never,
      {} as never,
      {
        getCampaignById: async (c: { organizationId: string }) => {
          if (c.organizationId !== ctx.organizationId)
            throw new ForbiddenException();
          return {};
        },
      } as never,
    );
    await assert.rejects(
      retry.planRetry(
        { ...ctx, organizationId: "other-org" },
        "campaign",
        "no_contact",
        1,
        { maxAttempts: 3, retryDelayMin: 10 },
      ),
      ForbiddenException,
    );
    assert.equal(reads, 0);
    assert.equal(
      (
        await retry.planRetry(ctx, "campaign", "no_contact", 1, {
          maxAttempts: 3,
          retryDelayMin: 10,
        })
      ).status,
      "queued",
    );
    assert.equal(reads, 1);
  });
  it("validates classification enum types without coercion and persists qualification in the initial insert", async () => {
    const config = {
      agentId: "11111111-1111-4111-8111-111111111111",
      completion: "meeting",
      statuses: ["unqualified"],
      excludePreviouslyQualified: true,
      requalify: false,
      consentConfirmed: true,
    };
    for (const invalid of [
      { ...config, completion: ["meeting"] },
      { ...config, statuses: [["unqualified"]] },
    ]) {
      const h = fixture();
      await assert.rejects(
        h.service.createCampaign(ctx, {
          name: "Invalid",
          qualificationSettings: invalid,
        } as never),
        BadRequestException,
      );
      assert.equal(h.writes.length, 0);
    }
    const h = fixture();
    await h.service.createCampaign(ctx, {
      name: "Qualification",
      qualificationSettings: config,
    } as never);
    assert.equal(h.writes.length, 0);
    assert.equal(
      (h.campaign.qualificationSettings as { agentId: string }).agentId,
      config.agentId,
    );
  });
  it("reports the qualification number constraint as a reloadable conflict without swallowing other errors", async () => {
    const known = new Prisma.PrismaClientKnownRequestError("constraint", {
      clientVersion: "test",
      code: "P2004",
      meta: { database_error: "Campaign_qualification_ringee_number" },
    });
    const unknown = new Prisma.PrismaClientUnknownRequestError(
      '23514: violates check constraint "Campaign_qualification_ringee_number"',
      { clientVersion: "test" },
    );
    for (const error of [known, unknown]) {
      const h = fixture(true, error);
      await assert.rejects(
        h.service.updateSettings(ctx, h.campaign.id, { name: "Changed" }),
        ConflictException,
      );
    }
    const other = new Error("Other database failure");
    const h = fixture(true, other);
    await assert.rejects(
      h.service.updateSettings(ctx, h.campaign.id, { name: "Changed" }),
      (error) => error === other,
    );
  });
  it("requires administrator authority even when clearing qualification settings", async () => {
    const member = fixture(false);
    await assert.rejects(
      member.service.updateSettings(ctx, member.campaign.id, {
        qualificationSettings: null,
      }),
      ForbiddenException,
    );
    assert.equal(member.writes.length, 0);
    const admin = fixture();
    admin.campaign.qualificationSettings = { agentId: "existing" };
    await admin.service.updateSettings(ctx, admin.campaign.id, {
      qualificationSettings: null,
    });
    assert.equal(admin.writes.length, 1);
    assert.equal(admin.campaign.qualificationSettings, null);
  });
  it("defaults to disabled for new campaigns and leaves omitted updates alone", async () => {
    const { service, campaign, writes } = fixture();
    assert.equal(
      (await service.createCampaign(ctx, { name: "Existing schedule" }))
        .respectLeadTimezone,
      false,
    );
    assert.equal(writes.length, 0);
    campaign.respectLeadTimezone = true;
    await service.updateSettings(ctx, campaign.id, { name: "Renamed" });
    assert.equal(campaign.respectLeadTimezone, true);
    assert.deepEqual(writes, [{ name: "Renamed" }]);
  });

  it("persists enabled at creation and permits enabling/disabling while active", async () => {
    const { service, campaign, writes } = fixture();
    assert.equal(
      (
        await service.createCampaign(ctx, {
          name: "Local",
          respectLeadTimezone: true,
        })
      ).respectLeadTimezone,
      true,
    );
    assert.equal(
      writes.length,
      0,
      "the checkbox is persisted in the initial insert",
    );
    campaign.status = "active";
    assert.equal(
      (
        await service.updateSettings(ctx, campaign.id, {
          respectLeadTimezone: false,
        })
      ).respectLeadTimezone,
      false,
    );
    assert.equal(
      (
        await service.updateSettings(ctx, campaign.id, {
          respectLeadTimezone: true,
        })
      ).respectLeadTimezone,
      true,
    );
  });

  it("rejects non-booleans on both validated creates and untyped settings requests", async () => {
    for (const value of ["true", "false", 1, 0, null, {}, []]) {
      const { service, writes } = fixture();
      const dto = { name: "Bad setting", respectLeadTimezone: value } as never;
      await assert.rejects(
        service.createCampaign(ctx, dto),
        BadRequestException,
      );
      await assert.rejects(
        service.updateSettings(ctx, "campaign-1", dto),
        BadRequestException,
      );
      assert.equal(writes.length, 0);
    }
  });

  it("keeps workspace boundaries and the settings allowlist", async () => {
    const { service, writes } = fixture();
    await assert.rejects(
      service.updateSettings(
        { ...ctx, organizationId: "other-org" },
        "campaign-1",
        { respectLeadTimezone: true },
      ),
      ForbiddenException,
    );
    await assert.rejects(
      service.createCampaign(
        { userId: "personal" },
        { name: "Personal", respectLeadTimezone: true },
      ),
      ForbiddenException,
    );
    await service.updateSettings(ctx, "campaign-1", {
      respectLeadTimezone: true,
      organizationId: "other-org",
      phoneTimezone: "UTC",
    } as never);
    assert.deepEqual(writes, [{ respectLeadTimezone: true }]);
  });
});

describe("campaign lead schedule visibility", () => {
  it("returns local deferral reasons without changing statuses, outcomes or retry dates", async (t) => {
    t.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2026-11-30T23:00:00Z"),
    });
    const campaign = {
      id: "campaign-1",
      organizationId: ctx.organizationId,
      respectLeadTimezone: true,
      timezone: "America/New_York",
      workStartMin: 540,
      workEndMin: 1020,
      workDays: [1, 2, 3, 4, 5],
    };
    const rows = [
      "+12125551234",
      "+18005551234",
      "+12085551234",
      "invalid",
      "+12135551234",
    ].map((phone, index) => ({
      id: `lead-${index}`,
      status: "queued",
      attempts: 0,
      nextCallAt: "2026-11-30T00:00:00Z",
      lastAttempt: null,
      contact: { phoneNumber: phone },
    }));
    const result = { data: rows, meta: { total: rows.length } };
    const before = structuredClone(rows);
    const service = new CampaignService(
      { findById: async () => campaign } as never,
      { findByCampaign: async () => result } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { isWorkspaceAdmin: async () => true } as never,
    );
    const displayed = await service.getLeads(ctx, campaign.id);
    assert.deepEqual(
      displayed.data.map(
        (lead) =>
          (lead as unknown as { callingSchedule: { reason: string | null } })
            .callingSchedule.reason,
      ),
      [
        "outside_lead_calling_window",
        "non_geographic_number",
        "ambiguous_timezone",
        "invalid_phone_number",
        null,
      ],
    );
    assert.deepEqual(
      displayed.data.map(
        ({
          callingSchedule: _schedule,
          ...lead
        }: (typeof displayed.data)[number] & { callingSchedule?: unknown }) =>
          lead,
      ),
      before,
    );
    campaign.respectLeadTimezone = false;
    assert.equal(
      await service.getLeads(ctx, campaign.id),
      result,
      "the old response remains intact when disabled",
    );
  });
});
