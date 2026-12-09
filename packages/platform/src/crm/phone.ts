import {
  getCountries,
  parsePhoneNumberFromString,
} from "libphonenumber-js/max";
import { createRequire } from "node:module";
import {
  PHONE_GEO_MOBILE_CALLING_CODES,
  PHONE_TIMEZONE_DATA_VERSION,
  PHONE_TIMEZONE_PREFIXES,
} from "./phone-timezones.data";

export { PHONE_TIMEZONE_DATA_VERSION } from "./phone-timezones.data";

const { version: parserVersion } = createRequire(__filename)(
  "libphonenumber-js/package.json",
) as { version: string };
// A parser or ICU upgrade may change validity/type/zone aliases even when the
// prefix snapshot is unchanged. Never leave those old resolutions stranded.
export const PHONE_TIMEZONE_RESOLUTION_VERSION = `${PHONE_TIMEZONE_DATA_VERSION}:${parserVersion}:${process.versions.icu ?? process.versions.node}:${process.versions.tz ?? "unknown"}`;

export type PhoneTimezoneReason =
  | "invalid_phone_number"
  | "non_geographic_number"
  | "ambiguous_timezone"
  | "unknown_timezone";

export interface PhoneTimezoneResolution {
  readonly phoneNumber: string | null;
  readonly timezone: string | null;
  readonly reason: PhoneTimezoneReason | null;
}

// CLDR aliases from upstream are valid IANA identifiers. Canonicalize them
// once so resolution, the selection filter and Intl use exactly the same IDs.
const canonicalZones = new Map<string, string | null>();
function canonicalTimezone(zone: string): string | null {
  if (!canonicalZones.has(zone)) {
    try {
      canonicalZones.set(
        zone,
        new Intl.DateTimeFormat("en", { timeZone: zone }).resolvedOptions()
          .timeZone,
      );
    } catch {
      canonicalZones.set(zone, null);
    }
  }
  return canonicalZones.get(zone) ?? null;
}
for (const zones of Object.values(PHONE_TIMEZONE_PREFIXES)) {
  for (const zone of zones) canonicalTimezone(zone);
}

// The runtime's maintained ICU country/IANA data is authoritative for countries
// with exactly one zone, and guards against stale approximate country entries
// in phone metadata (e.g. Juba/Nairobi or Tripoli/Bucharest). Node 22 exposes the
// original getter; newer runtimes also expose getTimeZones(). No country-only
// inference is allowed when ICU lists multiple zones.
type LocaleZoneInfo = {
  getTimeZones?: () => string[] | undefined;
  timeZones?: string[];
};
const LocaleInfo = (
  Intl as unknown as { Locale?: new (tag: string) => LocaleZoneInfo }
).Locale;
const countryZones = new Map<string, readonly string[]>();
for (const country of getCountries()) {
  try {
    const locale = LocaleInfo ? new LocaleInfo(`und-${country}`) : undefined;
    const zones = locale?.getTimeZones?.() ?? locale?.timeZones;
    if (!zones?.length) continue;
    const normalized = zones.map(canonicalTimezone);
    if (normalized.some((zone) => zone === null)) continue;
    countryZones.set(country, [...new Set(normalized as string[])]);
  } catch {
    /* Unsupported country data fails closed for the opt-in. */
  }
}
export const PHONE_TIMEZONES: readonly string[] = Object.freeze([
  ...new Set(
    [...canonicalZones.values()].filter(
      (zone): zone is string => zone !== null,
    ),
  ),
]);

const timezoneCache = new Map<string, PhoneTimezoneResolution>();
const TIMEZONE_CACHE_SIZE = 10_000;

/**
 * Geographic estimate from the destination's numbering plan, never its current
 * location. Longest-prefix lookup over Google's timezone metadata (with the
 * sourced upstream corrections recorded in the data generator).
 * No country-wide guess when the data offers multiple zones. Toll-free, VoIP,
 * premium and other non-geographic services cannot identify a lead's location.
 */
export function resolvePhoneTimezone(raw: string): PhoneTimezoneResolution {
  if (!raw || raw.length > 128) {
    return {
      phoneNumber: null,
      timezone: null,
      reason: "invalid_phone_number",
    };
  }
  const cached = timezoneCache.get(raw);
  if (cached) return cached;
  const phoneNumber = normalizePhoneE164(raw);
  const parsed = phoneNumber
    ? parsePhoneNumberFromString(phoneNumber)
    : undefined;
  let timezone: string | null = null;
  let reason: PhoneTimezoneReason | null = null;
  if (!parsed?.isValid()) {
    reason = "invalid_phone_number";
  } else {
    const type = parsed.getType();
    if (
      type !== "FIXED_LINE" &&
      type !== "FIXED_LINE_OR_MOBILE" &&
      type !== "MOBILE"
    ) {
      reason = "non_geographic_number";
    } else {
      const regionalZones = parsed.country
        ? countryZones.get(parsed.country)
        : undefined;
      if (!regionalZones?.length) {
        reason = "unknown_timezone";
      } else if (regionalZones.length === 1) {
        timezone = regionalZones[0];
      } else {
        const geographic =
          type !== "MOBILE" ||
          PHONE_GEO_MOBILE_CALLING_CODES.includes(parsed.countryCallingCode);
        const digits = geographic
          ? parsed.number.slice(1)
          : parsed.countryCallingCode;
        let matches: readonly string[] = [];
        let matchedLength = 0;
        for (let length = digits.length; length > 0; length--) {
          const entry = PHONE_TIMEZONE_PREFIXES[digits.slice(0, length)];
          if (entry) {
            matches = entry;
            matchedLength = length;
            break;
          }
        }
        const zones = [
          ...new Set(matches.map((zone) => canonicalZones.get(zone))),
        ];
        if (!zones.length || zones.some((zone) => !zone))
          reason = "unknown_timezone";
        else if (
          matchedLength <= parsed.countryCallingCode.length ||
          zones.length !== 1
        )
          reason = "ambiguous_timezone";
        else if (!regionalZones.includes(zones[0]!))
          reason = "unknown_timezone";
        else timezone = zones[0] ?? null;
      }
    }
  }
  const result = Object.freeze({
    phoneNumber: parsed?.isValid() ? parsed.number : null,
    timezone,
    reason,
  });
  if (timezoneCache.size >= TIMEZONE_CACHE_SIZE)
    timezoneCache.delete(timezoneCache.keys().next().value!);
  timezoneCache.set(raw, result);
  return result;
}

/**
 * Server-side E.164 normalization, used for CRM matching and any place the
 * backend has to reconcile a phone number it did not dial itself.
 *
 * libphonenumber is authoritative: it knows real numbering plans, so a number
 * normalized here agrees with what the browser dialer
 * (`@ringee/dialer-core/phone`) considers dialable. Previously this was a
 * regex that accepted any 6–15 digits, which meant the two could disagree — a
 * number the matcher accepted was not necessarily callable.
 *
 * The lenient path is KEPT as a fallback rather than removed. CRM records hold
 * plenty of numbers libphonenumber cannot parse (extensions, partial
 * international prefixes, country-less local numbers), and those rows already
 * matched against each other under the old behaviour. Tightening to
 * "valid or nothing" would silently stop syncing them, so an unparseable input
 * still gets the digits-only treatment it used to get.
 */

const DIGITS_ONLY = /[^\d+]/g;

/** Digit-count bounds for the fallback path, per E.164. */
const MIN_DIGITS = 6;
const MAX_DIGITS = 15;

/** `x22`, `ext 22`, `ext. 22`, `#22`, and the RFC 3966 `;ext=22`. */
const EXTENSION_MARKERS = [";ext=", "extension", "ext.", "ext", "x", "#"];

function isAsciiDigit(charCode: number): boolean {
  return charCode >= 48 && charCode <= 57;
}

function isWhitespace(character: string): boolean {
  return character.trim() === "";
}

/**
 * Strip a trailing extension in one pass. This intentionally avoids a regular
 * expression: CRM phone values are untrusted and can be arbitrarily long.
 */
function stripExtensionSuffix(value: string): string {
  let cursor = value.length;

  while (cursor > 0 && isWhitespace(value[cursor - 1])) cursor -= 1;

  const digitsEnd = cursor;
  while (cursor > 0 && isAsciiDigit(value.charCodeAt(cursor - 1))) cursor -= 1;
  if (cursor === digitsEnd) return value;

  const digitsStart = cursor;
  while (cursor > 0 && isWhitespace(value[cursor - 1])) cursor -= 1;

  const markerEnd = cursor;
  for (const marker of EXTENSION_MARKERS) {
    // RFC 3966 does not allow whitespace between `;ext=` and its digits.
    if (marker === ";ext=" && markerEnd !== digitsStart) continue;

    const markerStart = markerEnd - marker.length;
    if (markerStart < 0) continue;
    if (value.slice(markerStart, markerEnd).toLowerCase() !== marker) continue;

    let suffixStart = markerStart;
    while (suffixStart > 0 && isWhitespace(value[suffixStart - 1])) {
      suffixStart -= 1;
    }
    return value.slice(0, suffixStart);
  }

  return value;
}

function lenientE164(cleaned: string): string | null {
  if (cleaned.startsWith("+")) {
    const digits = cleaned.slice(1).replace(DIGITS_ONLY, "");
    if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null;
    return `+${digits}`;
  }
  const digits = cleaned.replace(/\D/g, "");
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return null;
  return `+${digits}`;
}

export function normalizePhoneE164(
  raw: string | null | undefined,
  /**
   * Region used to resolve a number with no country code. Defaults to `US`,
   * matching `DEFAULT_REGION` in `@ringee/dialer-core/phone`.
   */
  region: string = "US",
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Drop a trailing extension BEFORE either path. libphonenumber handles one
  // itself when the number is valid, but the lenient fallback only strips
  // punctuation — so "555-2671 ext 22" used to come back as "+555267122", a
  // number that is then dialled and persisted as if it were real.
  const phonePart = stripExtensionSuffix(trimmed);

  const parsed = parsePhoneNumberFromString(
    phonePart,
    region as Parameters<typeof parsePhoneNumberFromString>[1],
  );
  if (parsed?.isValid()) return parsed.number;

  return lenientE164(phonePart.replace(/[\s()\-.]/g, ""));
}

/**
 * A stored number as a dial places it: E.164 when the value itself says which
 * country it is in, otherwise null.
 *
 * - `+` and the number, formatted or not (`+1 (415) 555-2671`).
 * - An international access prefix standing for the `+` (`00…`, `011…`).
 * - Eleven digits starting with `1`: a North American number written with its
 *   country code but without the `+` (`14155552671`, `1-415-555-2671`). US
 *   lead lists routinely store numbers this way.
 *
 * A national number without its country code is never given one. Unlike
 * {@link normalizePhoneE164}, which reads it as American to match CRM records,
 * a dial must not reach a country the number never named: `5512345678` is
 * Mexico City dialed from Mexico and New Jersey dialed from the US.
 */
export function dialableE164(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 64) return null;
  let international = trimmed.replace(/^(?:00|011)(?=\s*\d)/, "+");
  if (!international.startsWith("+")) {
    const digits = international.replace(/[\s()\-.]/g, "");
    if (!/^1\d{10}$/.test(digits)) return null;
    international = `+${digits}`;
  }
  const parsed = parsePhoneNumberFromString(international, { extract: false });
  return parsed?.isPossible() ? parsed.number : null;
}

/**
 * The national significant number of an E.164 value: area code plus local
 * number, without the country code or a trunk prefix (`+14155552671` →
 * `4155552671`, `+447911123456` → `7911123456`). Some CRMs index phones the
 * way they are dialled locally — HubSpot's searchable phone properties drop
 * the country code — so a lookup has to send this form. Null when
 * libphonenumber cannot parse the value.
 */
export function phoneNationalNumber(e164: string): string | null {
  const parsed = parsePhoneNumberFromString(e164);
  return parsed?.nationalNumber ? String(parsed.nationalNumber) : null;
}

export function phoneSuffix(e164: string, length = 9): string {
  const digits = e164.replace(/\D/g, "");
  return digits.slice(-length);
}

export function phoneMatchesSuffix(a: string, b: string, length = 9): boolean {
  return phoneSuffix(a, length) === phoneSuffix(b, length);
}
