/// <reference types="node" />

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { dayWindow, resolveDashboardRange } from "./dashboard-range";

/**
 * DP-205: the windows `get_call_analytics` and `get_day_activity` read, moved
 * out of the MCP adapter. Without an offset the presets keep the server's
 * clock (unchanged); with one they follow the caller's calendar (AUDIT B-10).
 */
const iso = (window: { start: Date; end: Date } | undefined) =>
  window && {
    start: window.start.toISOString(),
    end: window.end.toISOString(),
  };

describe("resolveDashboardRange", () => {
  it("prefers an explicit from/to window", () => {
    assert.deepEqual(
      iso(
        resolveDashboardRange({
          range: "today",
          from: "2026-12-01T00:00:00-04:00",
          to: "2026-12-02T00:00:00-04:00",
        }),
      ),
      { start: "2026-12-01T04:00:00.000Z", end: "2026-12-02T04:00:00.000Z" },
    );
    assert.throws(
      () => resolveDashboardRange({ from: "nope", to: "nope" }),
      BadRequestException,
    );
  });

  it("is undefined without a window or a known preset", () => {
    assert.equal(resolveDashboardRange({}), undefined);
    assert.equal(resolveDashboardRange({ range: "decade" }), undefined);
  });

  it("computes presets on the caller's calendar when given an offset", () => {
    // 02:30 UTC on Dec 10 is still Dec 9 at -04:00.
    const now = new Date("2026-12-10T02:30:00.000Z");
    const at = (range: string) =>
      iso(resolveDashboardRange({ range, utcOffset: "-04:00" }, now));
    assert.deepEqual(at("today"), {
      start: "2026-12-09T04:00:00.000Z",
      end: "2026-12-10T03:59:59.999Z",
    });
    assert.deepEqual(at("yesterday"), {
      start: "2026-12-08T04:00:00.000Z",
      end: "2026-12-09T03:59:59.999Z",
    });
    assert.deepEqual(at("7d"), {
      start: "2026-12-03T04:00:00.000Z",
      end: "2026-12-10T03:59:59.999Z",
    });
    assert.deepEqual(at("30d"), {
      start: "2026-11-10T04:00:00.000Z",
      end: "2026-12-10T03:59:59.999Z",
    });
    assert.deepEqual(at("this_month"), {
      start: "2026-12-01T04:00:00.000Z",
      end: "2026-12-10T03:59:59.999Z",
    });
    assert.deepEqual(at("last_month"), {
      start: "2026-11-01T04:00:00.000Z",
      end: "2026-12-01T03:59:59.999Z",
    });
  });

  it("handles positive offsets and month boundaries", () => {
    // 23:00 UTC on Jan 31 is already Feb 1 at +05:30.
    const now = new Date("2027-01-31T23:00:00.000Z");
    assert.deepEqual(
      iso(
        resolveDashboardRange(
          { range: "last_month", utcOffset: "+05:30" },
          now,
        ),
      ),
      { start: "2026-12-31T18:30:00.000Z", end: "2027-01-31T18:29:59.999Z" },
    );
  });

  it("keeps the server-clock presets when no offset is given", () => {
    const now = new Date("2026-12-10T15:00:00.000Z");
    const today = resolveDashboardRange({ range: "today" }, now)!;
    assert.equal(today.start.getHours(), 0);
    assert.equal(today.start.getMinutes(), 0);
    assert.equal(today.end.getHours(), 23);
    assert.equal(today.end.getMilliseconds(), 999);
    assert.equal(today.start.getDate(), now.getDate());
    const week = resolveDashboardRange({ range: "7d" }, now)!;
    const days = Math.round(
      (week.end.getTime() + 1 - week.start.getTime()) / 86_400_000,
    );
    assert.equal(days, 7);
  });
});

describe("dayWindow", () => {
  it("is the calendar day at the offset, UTC by default", () => {
    assert.deepEqual(iso(dayWindow("2026-06-02", "-04:00")), {
      start: "2026-06-02T04:00:00.000Z",
      end: "2026-06-03T03:59:59.999Z",
    });
    assert.deepEqual(iso(dayWindow("2026-06-02")), {
      start: "2026-06-02T00:00:00.000Z",
      end: "2026-06-02T23:59:59.999Z",
    });
  });

  it("refuses an impossible date", () => {
    assert.throws(() => dayWindow("2026-13-40", "+00:00"), BadRequestException);
  });
});
