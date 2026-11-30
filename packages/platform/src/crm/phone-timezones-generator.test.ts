import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

it("versions effective mappings and mobile policy identically online and offline", () => {
  const root = mkdtempSync(join(tmpdir(), "ringee-phone-timezones-"));
  try {
    mkdirSync(join(root, "scripts"));
    mkdirSync(join(root, "src/crm"), { recursive: true });
    const script = join(root, "scripts/update-phone-timezones.mjs");
    copyFileSync(resolve("scripts/update-phone-timezones.mjs"), script);
    const revision = "a".repeat(40);
    const mapFile = join(root, "map_data.txt");
    const utilFile = join(root, "PhoneNumberUtil.java");
    const licenseFile = join(root, "LICENSE");
    const lines = [
      ...Array.from({ length: 2000 }, (_, i) => `${990000 + i}|Etc/UTC`),
      "1689|America/Chicago",
      "1907581|Pacific/Honolulu",
      ...[782, 784, 785, 787, 788].map((n) => `1250${n}|America/Edmonton`),
      "617|Australia/Sydney",
    ];
    const policy = [1, 52, 54, 55].map(
      (code) => `geoMobileCountries.add(${code});`,
    );
    writeFileSync(mapFile, lines.join("\n"));
    writeFileSync(utilFile, policy.join("\n"));
    writeFileSync(licenseFile, "Test license");
    // Exercise the online code path without network access or moving upstream.
    const preload = join(root, "fetch-upstream.mjs");
    writeFileSync(
      preload,
      `import { readFile } from "node:fs/promises";
globalThis.fetch = async (url) => new Response(await readFile(
  new URL(new URL(url).pathname.split("/").at(-1), import.meta.url), "utf8"
));`,
    );
    const generate = (online = false) => {
      execFileSync(
        process.execPath,
        online
          ? ["--import", preload, script, revision]
          : [script, revision, mapFile, utilFile, licenseFile],
        { timeout: 5_000 },
      );
      const output = readFileSync(
        join(root, "src/crm/phone-timezones.data.ts"),
        "utf8",
      );
      const version = output.match(/PHONE_TIMEZONE_DATA_VERSION = "([^"]+)"/);
      expect(version).not.toBeNull();
      return { version: version![1], output };
    };
    const baseline = generate();
    expect(generate(true)).toEqual(baseline);
    expect(baseline.version).toMatch(/^[a-f0-9]{40}:6:[a-f0-9]{64}$/);

    writeFileSync(mapFile, [...lines].reverse().join("\r\n") + "\r\n");
    writeFileSync(utilFile, [...policy].reverse().join("\r\n"));
    expect(generate().version).toBe(baseline.version);

    // An upstream correction already applied locally changes no effective data.
    writeFileSync(
      mapFile,
      lines.join("\n").replace("America/Chicago", "America/New_York"),
    );
    expect(generate().version).toBe(baseline.version);

    writeFileSync(
      mapFile,
      lines.join("\n").replace("990000|Etc/UTC", "990000|Europe/London"),
    );
    expect(generate().version).not.toBe(baseline.version);

    writeFileSync(mapFile, lines.join("\n"));
    writeFileSync(
      utilFile,
      [...policy, "geoMobileCountries.add(7);"].join("\n"),
    );
    expect(generate().version).not.toBe(baseline.version);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
