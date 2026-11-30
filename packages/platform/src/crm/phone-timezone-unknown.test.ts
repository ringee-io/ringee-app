import { describe, it, expect, vi } from "vitest";

// Simulate a partially missing snapshot and a zone unsupported by this runtime.
// Both cases must defer a valid number, never fall back to the campaign/UTC zone.
vi.mock("./phone-timezones.data", () => ({
  PHONE_TIMEZONE_DATA_VERSION: "incomplete-test-metadata",
  PHONE_GEO_MOBILE_CALLING_CODES: [],
  PHONE_TIMEZONE_PREFIXES: {
    "1212": ["Etc/Unknown"],
    "1312": ["America/Chicago"],
  },
}));

import { resolvePhoneTimezone } from "./phone";

describe("unavailable phone time zone metadata", () => {
  it("defers a valid number without a geographic mapping", () => {
    expect(resolvePhoneTimezone("+12135551234")).toEqual({
      phoneNumber: "+12135551234",
      timezone: null,
      reason: "unknown_timezone",
    });
  });
  it("uses maintained country data when the validated country has exactly one IANA zone", () => {
    expect(resolvePhoneTimezone("+33142345678").timezone).toBe("Europe/Paris");
  });
  it("defers a valid number whose mapped IANA zone is unsupported", () => {
    expect(resolvePhoneTimezone("+12125551234")).toEqual({
      phoneNumber: "+12125551234",
      timezone: null,
      reason: "unknown_timezone",
    });
  });
  it("continues resolving numbers covered by the remaining metadata", () => {
    expect(resolvePhoneTimezone("+13125551234").timezone).toBe(
      "America/Chicago",
    );
  });
});
