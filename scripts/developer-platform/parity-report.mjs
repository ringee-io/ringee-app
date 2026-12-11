#!/usr/bin/env node
/**
 * DP-007 — prints the parity coverage of docs/developer-platform/parity-manifest.json
 * (the same tables as PARITY-MATRIX.md) and checks that every MCP tool, public
 * route and CLI command the manifest names exists:
 *
 * - MCP tools: in the recorded MCP baseline (apps/backend/test/contracts).
 * - Public routes: in the public API contract fixture, or a /v1 route of a
 *   public controller.
 * - CLI commands: declared in apps/agent-cli/src/commands.
 *
 * It exits 0 whatever the coverage. `--strict` exits 1 when a named tool,
 * route or command does not exist; CI runs it strict since DP-207. The
 * manifest is generated from the operation catalog (`pnpm docs:generate`).
 * `--json` prints the numbers as JSON; `--manifest=<path>` reads another
 * manifest (to try a change before making it).
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  computeCoverage,
  INTERFACES,
  LABEL,
  percent,
} from "./parity-coverage.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const read = (path) => readFileSync(join(root, path), "utf8");
const args = new Set(process.argv.slice(2));

const manifestArg = process.argv.find((arg) => arg.startsWith("--manifest="));
const manifest = JSON.parse(
  manifestArg
    ? readFileSync(resolve(manifestArg.slice("--manifest=".length)), "utf8")
    : read("docs/developer-platform/parity-manifest.json"),
);
const operations = manifest.operations;
const AVAILABLE = new Set(["ok", "partial"]);

const { perInterface, overall } = computeCoverage(operations);

// ── Names that must exist ─────────────────────────────────────────────────

const mcpTools = new Set(
  JSON.parse(
    read("apps/backend/test/contracts/mcp-tools.baseline.json"),
  ).tools.map((tool) => tool.name),
);

/** `METHOD /path`, with every path parameter written as `:param`. */
const routeKey = (method, path) =>
  `${method.toUpperCase()} ${path.replace(/:\w+/g, ":param")}`;
const publicRoutes = new Set(
  JSON.parse(
    read("apps/backend/test/contracts/public-api.contract.json"),
  ).routes.map((route) => routeKey(route.method, route.path)),
);

/** Command paths declared with commander: `program.command("x")` starts a group. */
function cliCommands() {
  const dir = "apps/agent-cli/src/commands";
  const commands = new Set();
  for (const file of readdirSync(join(root, dir))) {
    if (!file.endsWith(".ts")) continue;
    const source = read(`${dir}/${file}`);
    let group = null;
    for (const match of source.matchAll(/\.command\(\s*"([\w-]+)/g)) {
      const before = source.slice(0, match.index).trimEnd();
      if (before.endsWith("program")) {
        group = match[1];
        commands.add(group);
      } else if (group) {
        commands.add(`${group} ${match[1]}`);
      }
    }
  }
  return commands;
}
const cli = cliCommands();

const problems = [];
for (const o of operations) {
  for (const iface of INTERFACES) {
    const cell = o[iface];
    for (const name of cell.names ?? []) {
      const exists =
        iface === "mcp"
          ? mcpTools.has(name)
          : iface === "cli"
            ? cli.has(name)
            : publicRoutes.has(
                routeKey(
                  name.split(" ")[0],
                  name.split(" ").slice(1).join(" "),
                ),
              );
      if (!exists)
        problems.push(`${o.id} ${LABEL[iface]}: "${name}" not found`);
    }
    if (AVAILABLE.has(cell.mark) && !(cell.names?.length || cell.note)) {
      problems.push(`${o.id} ${LABEL[iface]}: available but names nothing`);
    }
  }
}
const namedTools = new Set(operations.flatMap((o) => o.mcp.names ?? []));
for (const tool of mcpTools) {
  if (!namedTools.has(tool)) problems.push(`MCP tool ${tool} is in no row`);
}

// ── Output ────────────────────────────────────────────────────────────────

if (args.has("--json")) {
  console.log(JSON.stringify({ perInterface, overall, problems }, null, 2));
} else {
  const out = [];
  out.push("## Parity coverage (DP-007)", "");
  out.push(
    "| Interface | Eligible now | Available | Consistent | Missing | Deferred | Excluded | Availability incl. deferred |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const r of perInterface) {
    out.push(
      `| ${r.interface} | ${r.eligible} | ${r.available} (${r.availability}) | ${r.consistent} (${r.consistency}) | ${r.missing} | ${r.deferred} | ${r.excluded} | ${r.availabilityIncludingDeferred} |`,
    );
  }
  out.push(
    "",
    `- Operations inventoried: ${overall.operations}; eligible on at least one interface now: ${overall.eligibleNow}`,
    `- Pairs eligible now: ${overall.pairsEligible}; available ${overall.pairsAvailable} (${percent(overall.pairsAvailable, overall.pairsEligible)}), consistent ${overall.pairsConsistent} (${percent(overall.pairsConsistent, overall.pairsEligible)})`,
    `- Available on every interface where eligible: ${overall.availableEverywhereEligible} of ${overall.eligibleNow} (${percent(overall.availableEverywhereEligible, overall.eligibleNow)}); consistent: ${overall.consistentEverywhereEligible} (${percent(overall.consistentEverywhereEligible, overall.eligibleNow)})`,
    `- Eligible on all three: ${overall.eligibleOnAllThree}; available on all three ${overall.availableOnAllThree} (${percent(overall.availableOnAllThree, overall.eligibleOnAllThree)}), consistent on all three ${overall.consistentOnAllThree} (${percent(overall.consistentOnAllThree, overall.eligibleOnAllThree)})`,
    `- One implementation: ${overall.oneImplementation} of ${overall.availableOps} available operations (${percent(overall.oneImplementation, overall.availableOps)})`,
    `- Excluded everywhere: ${overall.excludedEverywhere}; deferred wherever not excluded: ${overall.deferredEverywhere}; sensitive: ${overall.sensitive}`,
    `- Status: ${Object.entries(overall.statusTotals)
      .map(([status, n]) => `${n} ${status.toLowerCase()}`)
      .join(", ")}`,
    "",
  );
  if (problems.length) {
    out.push(`### Names that do not exist (${problems.length})`, "");
    out.push(...problems.map((p) => `- ${p}`), "");
  } else {
    out.push(
      "Every MCP tool, public route and CLI command the manifest names exists, and every MCP tool is in a row.",
      "",
    );
  }
  console.log(out.join("\n"));
}

if (args.has("--strict") && problems.length) process.exit(1);
