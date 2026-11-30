import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

// Pin an upstream commit so updates are reproducible and reviewable. The optional
// local source arguments let the generator run offline after downloading them.
const [revision, mapFile, utilFile, licenseFile] = process.argv.slice(2);
if (!/^[a-f0-9]{40}$/.test(revision ?? "")) {
  throw new Error(
    "Usage: update-phone-timezones.mjs <upstream commit SHA> [map.txt PhoneNumberUtil.java LICENSE]",
  );
}
const base = `https://raw.githubusercontent.com/google/libphonenumber/${revision}`;
async function source(path, local) {
  if (local) return readFile(local, "utf8");
  const response = await fetch(`${base}/${path}`);
  if (!response.ok)
    throw new Error(`Upstream download failed: ${response.status}`);
  return response.text();
}
const [map, util, license] = await Promise.all([
  source("resources/timezones/map_data.txt", mapFile),
  source(
    "java/libphonenumber/src/com/google/i18n/phonenumbers/PhoneNumberUtil.java",
    utilFile,
  ),
  source("LICENSE", licenseFile),
]);
const prefixes = {};
for (const line of map.split(/\r?\n/)) {
  if (!line || line.startsWith("#")) continue;
  const [prefix, zones] = line.split("|");
  if (!/^\d{1,15}$/.test(prefix) || !zones || prefixes[prefix]) {
    throw new Error("Invalid or duplicate upstream time zone prefix");
  }
  prefixes[prefix] = zones.split("&");
}
if (Object.keys(prefixes).length < 2000)
  throw new Error("Incomplete upstream data");
// Sourced correction to upstream's 689 overlay entry. NANPA PL-519 places it
// in the same Central Florida rate centers as 407 (Eastern time). Keep this
// auditable here rather than silently editing generated mappings. Remove once
// upstream is fixed. Source: Florida PSC's archived NANPA planning letter:
// https://www.psc.state.fl.us/library/filings/2018/06206-2018/06206-2018.pdf
if (
  !prefixes["1689"] ||
  prefixes["1689"].length !== 1 ||
  !["America/Chicago", "America/New_York"].includes(prefixes["1689"][0])
) {
  throw new Error("Review the upstream 689 correction before updating");
}
prefixes["1689"] = ["America/New_York"];
// Unalaska publishes 907-581 numbers and observes Alaska time, not Hawaii's
// fixed UTC-10. America/Anchorage supplies current Alaska standard/DST rules.
// https://www.unalaska.gov/community/page/frequently-asked-questions
// https://data.iana.org/time-zones/tzdb/northamerica (Alaska / Unalaska)
if (
  !prefixes["1907581"] ||
  prefixes["1907581"].length !== 1 ||
  !["Pacific/Honolulu", "America/Anchorage"].includes(prefixes["1907581"][0])
) {
  throw new Error("Review the upstream Unalaska correction before updating");
}
prefixes["1907581"] = ["America/Anchorage"];
// CNA assigns these exchanges to Dawson Creek, Fort St. John and Chetwynd,
// which use fixed UTC-7 (America/Dawson_Creek), rather than Edmonton's rules.
// Correct only these exchanges; leave Alberta's Edmonton mappings unchanged.
// https://cnac.ca/data/COCodeStatus_NPA250.htm
// https://data.iana.org/time-zones/tzdb/northamerica (America/Dawson_Creek)
for (const prefix of ["1250782", "1250784", "1250785", "1250787", "1250788"]) {
  if (
    !prefixes[prefix] ||
    prefixes[prefix].length !== 1 ||
    !["America/Edmonton", "America/Dawson_Creek"].includes(prefixes[prefix][0])
  ) {
    throw new Error(
      "Review the upstream Dawson Creek correction before updating",
    );
  }
  prefixes[prefix] = ["America/Dawson_Creek"];
}
// Australia's 07 area spans Queensland and the NSW border. Its broad upstream
// Sydney fallback is unsafe; retain longer verified entries and add 07 49 for
// Biloela, Emerald, Gladstone, Mackay and Rockhampton (Queensland, UTC+10).
// https://www.ituob.org/issues/985-en/ (ACMA's Australian numbering plan)
// https://data.iana.org/time-zones/tzdb/australasia (Australia/Brisbane)
if (
  !prefixes["617"] ||
  prefixes["617"].length !== 1 ||
  prefixes["617"][0] !== "Australia/Sydney" ||
  (prefixes["61749"] &&
    (prefixes["61749"].length !== 1 ||
      prefixes["61749"][0] !== "Australia/Brisbane"))
) {
  throw new Error("Review the upstream Queensland correction before updating");
}
prefixes["617"] = ["Australia/Brisbane", "Australia/Sydney"];
prefixes["61749"] = ["Australia/Brisbane"];
// Follow upstream's isNumberGeographical policy for mobile numbers; do not
// mistake a mobile network prefix for a geographic area code.
const geoMobileCodes = [
  ...util.matchAll(
    /geoMobileCountries(?:WithoutMobileAreaCodes)?\.add\((\d+)\)/g,
  ),
].map((match) => match[1]);
if (geoMobileCodes.length < 4)
  throw new Error("Upstream mobile policy changed");
const geographicMobileCodes = [...new Set(geoMobileCodes)].sort();
// Hash effective inputs after local corrections. Source formatting, ordering
// and online/offline loading must not change the cache version.
const digest = createHash("sha256")
  .update(
    JSON.stringify([
      Object.entries(prefixes)
        .sort(([a], [b]) => a.localeCompare(b, "en"))
        .map(([prefix, zones]) => [prefix, [...new Set(zones)].sort()]),
      geographicMobileCodes,
    ]),
  )
  .digest("hex");
const output = fileURLToPath(
  new URL("../src/crm/phone-timezones.data.ts", import.meta.url),
);
const notices = fileURLToPath(new URL("../third-party/", import.meta.url));
await mkdir(notices, { recursive: true });
await writeFile(`${notices}/libphonenumber-LICENSE.txt`, license);
await writeFile(
  output,
  `/**
 * Copyright (C) 2012 The Libphonenumber Authors. Apache-2.0.
 * See packages/platform/third-party/libphonenumber-LICENSE.txt.
 * Generated from google/libphonenumber ${revision}; do not edit mappings.
 * Ringee applied local mapping corrections; see scripts/update-phone-timezones.mjs.
 * Source: ${base}/resources/timezones/map_data.txt
 */
export const PHONE_TIMEZONE_DATA_VERSION = ${JSON.stringify(revision + ":6:" + digest)};
export const PHONE_GEO_MOBILE_CALLING_CODES: readonly string[] = ${JSON.stringify(geographicMobileCodes)};
export const PHONE_TIMEZONE_PREFIXES: Readonly<Record<string, readonly string[]>> = ${JSON.stringify(prefixes, null, 2)};
`,
);
console.log(
  `Generated ${Object.keys(prefixes).length} phone time zone prefixes at ${revision}`,
);
