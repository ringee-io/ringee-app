import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { TOOL_CATALOG } from "../tools/catalog.js";
import {
  agentInputSchema,
  computeDrift,
  renderDriftReport,
  type ServerContract,
} from "./schema-drift.js";

/**
 * DP-005. The backend records what its MCP server publishes in a baseline it
 * keeps current (`apps/backend/src/mcp/mcp.contract.spec.ts`); this compares
 * that with what this package declares for the same tools.
 *
 * Enforced, because they agree today and nothing else keeps them equal: the
 * tool names, the parameters each side declares, which ones are required, and
 * the trust hints. A parameter only one side has is a flag the CLI cannot send
 * or one the server silently drops.
 *
 * Since DP-203 the server registers this package's schemas (one source), so
 * every kind of difference is enforced: one now means the recorded baseline
 * and the schemas disagree (docs/developer-platform/DRIFT-REPORT.md).
 */
const server = JSON.parse(
  readFileSync(
    new URL(
      "../../../../apps/backend/test/contracts/mcp-tools.baseline.json",
      import.meta.url,
    ),
    "utf8",
  ),
) as ServerContract;
const clientSource = readFileSync(
  new URL("../clients/ringee-client.ts", import.meta.url),
  "utf8",
);
const drift = computeDrift(server, clientSource);

test("the Markdown report escapes backslashes before pipes in table cells", () => {
  const report = renderDriftReport(
    {
      clientSchemas: new Map(),
      items: [
        {
          tool: "example",
          kind: "constraint",
          path: "pattern",
          server: String.raw`\d+\|x`,
          agent: "a|b\\c",
          winner: "server",
          why: "Line one\nLine two",
        },
      ],
    },
    "test snapshot",
  );
  assert.ok(
    report.includes(
      String.raw`| constraint | ` +
        "`pattern`" +
        String.raw` | \\d+\\\|x | a\|b\\c | server | Line one Line two |`,
    ),
  );
});

test("the MCP server, TOOL_CATALOG and RingeeClient name the same tools", () => {
  const serverTools = server.tools.map((tool) => tool.name).sort();
  assert.ok(serverTools.length > 0, "the backend baseline lists the tools");
  assert.deepEqual(TOOL_CATALOG.map((entry) => entry.tool).sort(), serverTools);
  assert.deepEqual([...drift.clientSchemas.keys()].sort(), serverTools);
});

test("RingeeClient validates every tool with a schema this package exports", () => {
  for (const [tool, exportName] of drift.clientSchemas) {
    assert.doesNotThrow(() => agentInputSchema(exportName), tool);
  }
});

test("both sides declare the same parameters, required ones and hints", () => {
  const enforced = new Set([
    "agent-only parameter",
    "server-only parameter",
    "required",
    "annotation",
  ]);
  assert.deepEqual(
    drift.items
      .filter((item) => enforced.has(item.kind))
      .map(
        (item) =>
          `${item.tool} ${item.path}: ${item.kind} (server ${item.server}, agent ${item.agent})`,
      ),
    [],
    "Change both mcp.zod.ts / @McpTool and packages/agent together",
  );
});

test("notices a parameter or hint one side lost (negative check)", () => {
  const changed = structuredClone(server);
  const tool = changed.tools.find((t) => t.name === "search_contacts");
  assert.ok(tool, "search_contacts is needed by this check");
  delete (tool.inputSchema.properties as Record<string, unknown>).limit;
  tool.annotations = { ...tool.annotations, readOnlyHint: false };
  const kinds = computeDrift(changed, clientSource)
    .items.filter((item) => item.tool === "search_contacts")
    .map((item) => `${item.kind} ${item.path}`);
  assert.ok(kinds.includes("agent-only parameter limit"), kinds.join("; "));
  assert.ok(kinds.includes("annotation readOnlyHint"), kinds.join("; "));
});

test("no drift of any kind since the server registers these schemas (DP-203)", (t) => {
  const counts = new Map<string, number>();
  for (const item of drift.items) {
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }
  t.diagnostic(
    `${drift.items.length} differences${[...counts]
      .map(([kind, count]) => `, ${count} ${kind}`)
      .join("")}. Details: docs/developer-platform/DRIFT-REPORT.md`,
  );
  assert.deepEqual(
    drift.items.map((item) => `${item.tool} ${item.path}: ${item.kind}`),
    [],
    "Record the MCP baseline (UPDATE_CONTRACTS=1 pnpm --filter ./apps/backend run test:contracts) after changing a schema in src/schemas",
  );
});
