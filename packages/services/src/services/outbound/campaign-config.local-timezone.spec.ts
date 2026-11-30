/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import { CampaignConfigService } from "./campaign-config.service";
import { CampaignService } from "../campaign.service";

const ctx = { userId: "user-1", organizationId: "org-1" };
function fixture() {
  const campaign = {
    id: "campaign-1",
    organizationId: "org-1",
    status: "draft",
    respectLeadTimezone: false,
  };
  const writes: unknown[] = [];
  const repo = {
    create: async (
      _userId: string,
      _organizationId: string,
      data: { respectLeadTimezone?: boolean },
    ) => {
      campaign.respectLeadTimezone = data.respectLeadTimezone ?? false;
      return campaign;
    },
    findById: async () => ({ ...campaign }),
    update: async (_id: string, data: object) => {
      writes.push(data);
      Object.assign(campaign, data);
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
  );
  return { service, campaign, writes };
}

describe("campaign local-timezone configuration", () => {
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
