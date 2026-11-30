import { describe, it, expect } from "vitest";
import {
  normalizePhoneE164,
  phoneMatchesSuffix,
  phoneNationalNumber,
  phoneSuffix,
  resolvePhoneTimezone,
  PHONE_TIMEZONES,
} from "./phone";

describe("resolvePhoneTimezone", () => {
  it.each([
    ["+1 212 555 1234", "America/New_York"],
    ["+1 312 555 1234", "America/Chicago"],
    ["+1 303 555 1234", "America/Denver"],
    ["+1 213 555 1234", "America/Los_Angeles"],
    ["+1 809 555 1234", "America/Santo_Domingo"],
    ["+1 407 555 1234", "America/New_York"],
    ["+1 689 555 1234", "America/New_York"],
    ["+1 907 581 2833", "America/Anchorage"],
    ["+1 250 782 1234", "America/Dawson_Creek"],
    ["+1 250 784 1234", "America/Dawson_Creek"],
    ["+1 250 785 1234", "America/Dawson_Creek"],
    ["+1 250 787 1234", "America/Dawson_Creek"],
    ["+1 250 788 1234", "America/Dawson_Creek"],
    ["+1 780 555 1234", "America/Edmonton"],
    ["+1 808 555 1234", "Pacific/Honolulu"],
    ["+44 20 7946 0123", "Europe/London"],
    ["+33 1 42 34 56 78", "Europe/Paris"],
    ["+213 21 12 34 56", "Africa/Algiers"],
    ["+211 912 345 678", "Africa/Juba"],
    ["+218 21 234 5678", "Africa/Tripoli"],
    ["+44 7911 123456", "Europe/Guernsey"],
    ["+81 3 1234 5678", "Asia/Tokyo"],
    ["+91 98765 43210", "Asia/Calcutta"],
    ["+61 2 9374 4000", "Australia/Sydney"],
    ["+61 7 4922 1234", "Australia/Brisbane"],
    ["+61 7 3100 1234", "Australia/Brisbane"],
    ["+61 7 3030 1234", "Australia/Brisbane"],
    ["+55 11 91234 5678", "America/Sao_Paulo"],
  ])("resolves %s to the geographic estimate %s", (phone, expected) => {
    const result = resolvePhoneTimezone(phone);
    expect(result.timezone).toBe(expected);
    expect(result.reason).toBeNull();
    expect(result.phoneNumber).toMatch(/^\+[1-9]\d{6,14}$/);
    expect(PHONE_TIMEZONES).toContain(expected);
  });

  it("uses geographic prefixes within an area code instead of choosing the country's zone", () => {
    expect(resolvePhoneTimezone("+12082531234").timezone).toBe(
      "America/Denver",
    );
    expect(resolvePhoneTimezone("+12085551234").reason).toBe(
      "ambiguous_timezone",
    );
    expect(resolvePhoneTimezone("+61412345678").reason).toBe(
      "ambiguous_timezone",
    );
    expect(resolvePhoneTimezone("+541143211234").reason).toBe(
      "ambiguous_timezone",
    );
  });

  it("defers unverified 07 prefixes instead of falling back to Sydney", () => {
    expect(resolvePhoneTimezone("+61755501234")).toMatchObject({
      timezone: null,
      reason: "ambiguous_timezone",
    });
  });

  it.each(["+18005551234", "+448001234567", "+445612345678"])(
    "defers a non-geographic destination %s",
    (phone) => {
      expect(resolvePhoneTimezone(phone).timezone).toBeNull();
      expect(resolvePhoneTimezone(phone).reason).toBe("non_geographic_number");
    },
  );

  it.each([
    "",
    "garbage",
    "123456",
    "+999123456789",
    "+1212555",
    "1".repeat(1000),
  ])("fails closed for an invalid destination %s", (phone) => {
    expect(resolvePhoneTimezone(phone).timezone).toBeNull();
    expect(resolvePhoneTimezone(phone).reason).toBe("invalid_phone_number");
  });

  it("caches by destination, and a changed number gets a new resolution", () => {
    const ny = resolvePhoneTimezone("+12125551234");
    expect(resolvePhoneTimezone("+12125551234")).toBe(ny);
    expect(resolvePhoneTimezone("+12135551234").timezone).toBe(
      "America/Los_Angeles",
    );
    expect(resolvePhoneTimezone("+1 212 555 1234 ext 22").phoneNumber).toBe(
      "+12125551234",
    );
  });

  it("only exposes time zones understood by the runtime's IANA data", () => {
    for (const timezone of PHONE_TIMEZONES)
      expect(
        () => new Intl.DateTimeFormat("en", { timeZone: timezone }),
      ).not.toThrow();
  });
});

describe("normalizePhoneE164", () => {
  it("keeps a valid international number as-is", () => {
    expect(normalizePhoneE164("+14155552671")).toBe("+14155552671");
    expect(normalizePhoneE164("+34 600 123 456")).toBe("+34600123456");
    expect(normalizePhoneE164("  +14155552671  ")).toBe("+14155552671");
  });

  it("resolves a country-less number against the default region", () => {
    // The old regex produced "+4155552671" — a different, wrong number.
    expect(normalizePhoneE164("(415) 555-2671")).toBe("+14155552671");
    expect(normalizePhoneE164("415-555-2671")).toBe("+14155552671");
  });

  it("honours an explicit region", () => {
    expect(normalizePhoneE164("600 123 456", "ES")).toBe("+34600123456");
  });

  it("drops an extension instead of appending it to the number", () => {
    // The old regex returned "+1415555267122".
    expect(normalizePhoneE164("+1 415 555 2671 ext 22")).toBe("+14155552671");
  });

  it("still normalizes unparseable-but-plausible CRM values", () => {
    // Kept lenient on purpose: CRM records hold numbers libphonenumber cannot
    // parse, and they matched each other under the previous behaviour.
    expect(normalizePhoneE164("555-2671")).toBe("+5552671");
    expect(normalizePhoneE164("123456")).toBe("+123456");
  });

  it("drops an extension from an unparseable number too", () => {
    // The lenient fallback used to fold the extension into the digits and
    // return "+555267122" — a number that is then dialled and stored.
    expect(normalizePhoneE164("555-2671 ext 22")).toBe("+5552671");
    expect(normalizePhoneE164("555-2671 ext.22")).toBe("+5552671");
    expect(normalizePhoneE164("555-2671 extension 22")).toBe("+5552671");
    expect(normalizePhoneE164("555-2671x22")).toBe("+5552671");
    expect(normalizePhoneE164("555-2671#22")).toBe("+5552671");
    expect(normalizePhoneE164("555-2671;ext=22")).toBe("+5552671");
  });

  it("handles long untrusted input in linear time", () => {
    const padding = " ".repeat(100_000);
    expect(normalizePhoneE164(`555-2671${padding}ext 22`)).toBe("+5552671");
  });

  it("rejects empty and out-of-range input", () => {
    expect(normalizePhoneE164(null)).toBeNull();
    expect(normalizePhoneE164(undefined)).toBeNull();
    expect(normalizePhoneE164("")).toBeNull();
    expect(normalizePhoneE164("   ")).toBeNull();
    expect(normalizePhoneE164("12345")).toBeNull();
  });
});

describe("phoneNationalNumber", () => {
  it("drops the country code and keeps the area code", () => {
    expect(phoneNationalNumber("+14155552671")).toBe("4155552671");
    expect(phoneNationalNumber("+18095551234")).toBe("8095551234");
    expect(phoneNationalNumber("+34600123456")).toBe("600123456");
  });

  it("drops the trunk prefix a local UK number is written with", () => {
    expect(phoneNationalNumber("+447911123456")).toBe("7911123456");
  });

  it("returns null for a value libphonenumber cannot parse", () => {
    expect(phoneNationalNumber("not a number")).toBeNull();
  });
});

describe("phoneSuffix / phoneMatchesSuffix", () => {
  it("matches numbers that differ only by prefix", () => {
    expect(phoneSuffix("+14155552671")).toBe("155552671");
    expect(phoneMatchesSuffix("+14155552671", "4155552671")).toBe(true);
    expect(phoneMatchesSuffix("+14155552671", "+14155559999")).toBe(false);
  });
});
