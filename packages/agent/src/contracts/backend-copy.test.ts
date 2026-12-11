import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { staleBackendCopy, toBackendSource } from "./backend-copy.js";

/**
 * DP-203. The MCP server registers the tools from a generated copy of
 * `src/schemas` and `src/operations` (the backend cannot import this ESM
 * package). A stale copy would publish something other than what this package
 * declares, so it fails here.
 */
const repoRoot = fileURLToPath(new URL("../../../../", import.meta.url));

test("the backend copy of the schemas and operations is fresh", () => {
  assert.deepEqual(
    staleBackendCopy(repoRoot),
    [],
    "Run `pnpm contracts:sync` and commit the result",
  );
});

test("relative imports lose the .js extension CommonJS cannot resolve", () => {
  const out = toBackendSource(
    "packages/agent/src/operations/x.ts",
    [
      'import { z } from "zod";',
      'import { phoneNumber } from "./common.js";',
      'import { A } from "../schemas/index.js";',
      'export * from "./types.js";',
    ].join("\n"),
  );
  assert.match(out, /^\/\/ GENERATED FILE — do not edit\./);
  assert.ok(out.includes('import { z } from "zod";'));
  assert.ok(out.includes('import { phoneNumber } from "./common";'));
  assert.ok(out.includes('import { A } from "../schemas/index";'));
  assert.ok(out.includes('export * from "./types";'));
  assert.ok(!out.includes('.js"'));
});
