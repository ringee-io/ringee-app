import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

test("legacy UUID variables warn and yield to usable credentials (DP-504)", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ringee-cli-config-"));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const env = {
    ...process.env,
    RINGEE_CONFIG_DIR: dir,
    RINGEE_MCP_URL: "",
    RINGEE_API_KEY: "",
    RINGEE_BACKEND_URL: "https://retired.example.invalid",
    RINGEE_USER_ID: "legacy-user",
  };
  const resolve = (overrides: Partial<typeof env> = {}) => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        `import { resolveConfig } from "./src/client.ts";
         const { source, mcpUrl } = resolveConfig();
         console.log(JSON.stringify({ source, mcpUrl }));`,
      ],
      { env: { ...env, ...overrides }, encoding: "utf8", timeout: 10_000 },
    );
    assert.equal(result.status, 0, result.stderr);
    return { config: JSON.parse(result.stdout), stderr: result.stderr };
  };

  const legacy = resolve();
  assert.match(legacy.stderr, /410 Gone/);
  assert.equal(legacy.config.source, "env:RINGEE_USER_ID");
  writeFileSync(
    join(dir, "credentials.json"),
    JSON.stringify({
      apiKey: "stub-saved-key",
      backendUrl: "https://saved.example.invalid",
    }),
  );
  const login = resolve();
  assert.match(login.stderr, /410 Gone.*saved login/);
  assert.deepEqual(login.config, {
    source: "login",
    mcpUrl: "https://saved.example.invalid/api/mcp",
  });
  const key = resolve({ RINGEE_API_KEY: "stub-explicit-key" });
  assert.match(key.stderr, /Using RINGEE_API_KEY/);
  assert.equal(key.config.source, "env:RINGEE_API_KEY");
  const explicit = resolve({
    RINGEE_MCP_URL: "https://explicit.example.invalid/api/mcp",
  });
  assert.equal(explicit.stderr, "");
  assert.equal(explicit.config.source, "env:RINGEE_MCP_URL");
});
