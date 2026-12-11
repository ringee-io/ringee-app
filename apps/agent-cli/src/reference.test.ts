import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { OPERATIONS } from "@ringee-io/agent";
import {
  formattedCliReference,
  REFERENCE_PATH,
  renderCliReference,
} from "./reference.js";

/**
 * DP-206. The CLI reference is generated from the command tree and the
 * operation catalog and committed; it fails here while stale.
 */
const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));

test("the generated CLI reference is fresh", () => {
  assert.equal(
    readFileSync(join(repoRoot, REFERENCE_PATH), "utf8"),
    formattedCliReference(repoRoot),
    "Run `pnpm docs:generate` and commit the result",
  );
});

test("documents every command the catalog names, with its flags", () => {
  const reference = renderCliReference();
  for (const operation of OPERATIONS) {
    const cli = operation.interfaces.cli;
    if (cli.status !== "available") continue;
    for (const command of cli.commands) {
      assert.ok(
        reference.includes(`### \`ringee ${command}`),
        `${operation.id}: ${command}`,
      );
    }
  }
  assert.ok(reference.includes("`-y, --yes`"), "flags are listed");
});

test("names `--yes` only for a command that declares it", () => {
  const reference = renderCliReference();
  const section = (usage: string) =>
    reference.split(`### \`${usage}\``)[1]?.split("\n### ")[0] ?? "";
  // A person's go-ahead, but no flag to pass: these commands take no `--yes`.
  for (const usage of [
    "ringee leads import <jobId> <externalIds...>",
    "ringee sessions update <callSessionId>",
  ]) {
    assert.match(section(usage), /A person confirms first/, usage);
    assert.doesNotMatch(section(usage), /--yes/, usage);
  }
  assert.match(
    section("ringee sessions revoke <callSessionId>"),
    /refuses to run without `--yes`/,
  );
});
