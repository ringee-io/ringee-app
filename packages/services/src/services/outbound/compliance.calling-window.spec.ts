/// <reference types="node" />
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ComplianceService,
  eligibleLeadTimezones,
  evaluateLeadCallingWindow,
  type CampaignCallingWindow,
} from "./compliance.service";

const schedule: CampaignCallingWindow = {
  timezone: "America/New_York",
  respectLeadTimezone: true,
  workStartMin: 9 * 60,
  workEndMin: 17 * 60,
  workDays: [1, 2, 3, 4, 5],
};
const at = (
  instant: string,
  phone = "+12125551234",
  override: Partial<CampaignCallingWindow> = {},
) =>
  evaluateLeadCallingWindow(
    { ...schedule, ...override },
    phone,
    new Date(instant),
  );

describe("campaign calling windows", () => {
  it("preserves configured-zone scheduling when the checkbox is absent/disabled", () => {
    const service = new ComplianceService({} as never, {} as never);
    for (const respectLeadTimezone of [undefined, false]) {
      const campaign = { ...schedule, respectLeadTimezone };
      assert.equal(
        service.isWithinCallingWindow(
          campaign,
          new Date("2026-11-30T13:59:59Z"),
        ),
        false,
      );
      assert.equal(
        service.isWithinCallingWindow(
          campaign,
          new Date("2026-11-30T14:00:00Z"),
        ),
        true,
      );
      assert.equal(
        service.isWithinCallingWindow(
          campaign,
          new Date("2026-11-30T21:59:59Z"),
        ),
        true,
      );
      assert.equal(
        service.isWithinCallingWindow(
          campaign,
          new Date("2026-11-30T22:00:00Z"),
        ),
        false,
      );
      assert.equal(
        service.isWithinCallingWindow(
          campaign,
          new Date("2026-11-29T15:00:00Z"),
        ),
        false,
      );
    }
  });

  it("uses one campaign's hours independently across its destinations", () => {
    const phones = [
      "+12125551234",
      "+13125551234",
      "+13035551234",
      "+12135551234",
      "+18095551234",
      "+442079460123",
    ];
    assert.deepEqual(
      phones.map((phone) => at("2026-11-30T14:00:00Z", phone).eligible),
      [true, false, false, false, true, true],
    );
    assert.equal(
      at("2026-11-30T23:00:00Z", "+12135551234").eligible,
      true,
      "campaign-zone hours are not an additional restriction",
    );
    assert.equal(at("2026-11-30T23:00:00Z").eligible, false);
  });

  it("observes the local weekday across UTC midnight and the date line", () => {
    assert.equal(
      at("2026-11-30T00:00:00Z", "+81312345678").eligible,
      true,
      "Monday 09:00 Tokyo",
    );
    assert.equal(
      at("2026-11-30T00:00:00Z", "+12135551234").eligible,
      false,
      "Sunday 16:00 Los Angeles",
    );
    assert.equal(
      at("2026-12-04T23:30:00Z", "+12135551234").eligible,
      true,
      "Friday LA",
    );
    assert.equal(
      at("2026-12-04T23:30:00Z", "+81312345678").eligible,
      false,
      "Saturday Tokyo",
    );
  });

  it("includes the opening minute and excludes the closing minute", () => {
    assert.equal(at("2026-11-30T13:59:59Z").eligible, false);
    assert.equal(at("2026-11-30T14:00:00Z").eligible, true);
    assert.equal(at("2026-11-30T21:59:59Z").eligible, true);
    assert.equal(at("2026-11-30T22:00:00Z").eligible, false);
    assert.equal(
      at("2026-11-30T05:00:00Z", undefined, { workStartMin: 0, workEndMin: 60 })
        .eligible,
      true,
      "midnight is 00, not 24",
    );
  });

  it("handles US and European daylight saving transitions and a non-DST destination", () => {
    assert.equal(at("2026-03-06T14:00:00Z").eligible, true);
    assert.equal(at("2026-03-09T13:00:00Z").eligible, true);
    assert.equal(at("2026-11-02T13:00:00Z").eligible, false);
    assert.equal(at("2026-11-02T14:00:00Z").eligible, true);
    assert.equal(at("2026-03-27T09:00:00Z", "+442079460123").eligible, true);
    assert.equal(at("2026-03-30T08:00:00Z", "+442079460123").eligible, true);
    for (const date of ["2026-03-06", "2026-03-09", "2026-11-02"]) {
      assert.equal(at(`${date}T13:00:00Z`, "+18095551234").eligible, true);
    }
  });

  it("handles missing and repeated local hours using the actual instant", () => {
    const window = { workStartMin: 90, workEndMin: 150, workDays: [0] };
    assert.equal(at("2026-03-08T06:30:00Z", undefined, window).eligible, true);
    assert.equal(
      at("2026-03-08T07:00:00Z", undefined, window).eligible,
      false,
      "02:00 does not occur",
    );
    assert.equal(at("2026-11-01T05:30:00Z", undefined, window).eligible, true);
    assert.equal(
      at("2026-11-01T06:30:00Z", undefined, window).eligible,
      true,
      "both 01:30 occurrences are inside the same window",
    );
  });

  it("fails closed for empty hours/days and unresolved phone time zones", () => {
    assert.equal(
      at("2026-11-30T15:00:00Z", undefined, { workDays: [] }).eligible,
      false,
    );
    assert.equal(
      at("2026-11-30T15:00:00Z", undefined, {
        workStartMin: 600,
        workEndMin: 600,
      }).eligible,
      false,
    );
    for (const [phone, reason] of [
      ["+12085551234", "ambiguous_timezone"],
      ["+18005551234", "non_geographic_number"],
      ["bad", "invalid_phone_number"],
    ]) {
      assert.deepEqual(at("2026-11-30T15:00:00Z", phone), {
        eligible: false,
        timezone: null,
        reason,
      });
    }
  });

  it("keeps the existing rejection of inverted/overnight hours consistent in selection and display", () => {
    const inverted = {
      ...schedule,
      workStartMin: 22 * 60,
      workEndMin: 2 * 60,
      workDays: [1],
    };
    const now = new Date("2026-12-01T04:00:00Z");
    assert.equal(
      evaluateLeadCallingWindow(inverted, "+12125551234", now).eligible,
      false,
    );
    assert.equal(
      eligibleLeadTimezones(inverted, now).includes("America/New_York"),
      false,
    );
  });

  it("accepts the last local minute when an existing schedule ends at 1440", () => {
    const allDay = {
      ...schedule,
      workStartMin: 0,
      workEndMin: 1440,
      workDays: [1],
    };
    const now = new Date("2026-12-01T04:59:00Z");
    assert.equal(
      evaluateLeadCallingWindow(allDay, "+12125551234", now).eligible,
      true,
    );
    assert.equal(
      eligibleLeadTimezones(allDay, now).includes("America/New_York"),
      true,
    );
  });

  it("uses Algeria's own non-DST zone in both winter and summer", () => {
    for (const date of ["2026-01-07", "2026-07-01"]) {
      assert.equal(at(`${date}T07:30:00Z`, "+21321123456").eligible, false);
      assert.equal(at(`${date}T08:00:00Z`, "+21321123456").eligible, true);
      assert.equal(at(`${date}T16:00:00Z`, "+21321123456").eligible, false);
    }
  });

  it("closes an Unalaska lead at 17:00 Alaska time in winter and summer", () => {
    for (const [before, closed] of [
      ["2026-01-06T01:59:59Z", "2026-01-06T02:00:00Z"],
      ["2026-07-07T00:59:59Z", "2026-07-07T01:00:00Z"],
    ]) {
      assert.equal(at(before, "+19075812833").eligible, true);
      assert.equal(at(closed, "+19075812833").eligible, false);
    }
  });

  it("uses current IANA country data for South Sudan and Libya instead of approximate phone-country zones", () => {
    for (const phone of ["+211912345678", "+218212345678"]) {
      assert.equal(at("2026-07-01T06:30:00Z", phone).eligible, false);
      assert.equal(at("2026-07-01T07:00:00Z", phone).eligible, true);
      assert.equal(at("2026-07-01T15:00:00Z", phone).eligible, false);
    }
  });

  it("invalidates the per-minute open-zone cache when settings or local time change", () => {
    const before = new Date("2026-11-30T13:59:59Z");
    const opening = new Date("2026-11-30T14:00:00Z");
    assert.equal(
      eligibleLeadTimezones(schedule, before).includes("America/New_York"),
      false,
    );
    assert.equal(
      eligibleLeadTimezones(schedule, opening).includes("America/New_York"),
      true,
    );
    assert.equal(
      eligibleLeadTimezones({ ...schedule, workDays: [] }, opening).length,
      0,
    );
    assert.equal(
      eligibleLeadTimezones(
        { ...schedule, workStartMin: 600 },
        opening,
      ).includes("America/New_York"),
      false,
    );
    assert.equal(
      eligibleLeadTimezones(schedule, opening).includes("America/New_York"),
      true,
    );
  });
});
