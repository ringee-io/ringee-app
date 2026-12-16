import { readFileSync, writeFileSync } from "node:fs";
import {
  computeDrift,
  renderDriftReport,
  type ServerContract,
} from "./schema-drift.js";

/** Writes docs/developer-platform/DRIFT-REPORT.md (DP-005). */
const root = new URL("../../../../", import.meta.url);
const baseline = "apps/backend/test/contracts/mcp-tools.baseline.json";
const client = "packages/agent/src/clients/ringee-client.ts";
const output = "docs/developer-platform/DRIFT-REPORT.md";

const result = computeDrift(
  JSON.parse(readFileSync(new URL(baseline, root), "utf8")) as ServerContract,
  readFileSync(new URL(client, root), "utf8"),
);
writeFileSync(
  new URL(output, root),
  renderDriftReport(result, `\`${baseline}\` and \`${client}\``),
);
console.log(`${result.items.length} differences written to ${output}`);
