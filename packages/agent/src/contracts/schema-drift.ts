import { z } from "zod";
import * as schemas from "../schemas/index.js";
import { TOOL_CATALOG } from "../tools/catalog.js";

/**
 * DP-005 — drift between the two hand-kept descriptions of the same MCP tools:
 * the backend's `mcp.zod.ts` (what MCP clients receive and what the server
 * validates, recorded in `apps/backend/test/contracts/mcp-tools.baseline.json`)
 * and this package's schemas (what the CLI validates before sending and what
 * the ChatGPT app publishes), plus `TOOL_CATALOG` against the backend's
 * `@McpTool` hints.
 *
 * DP-203 made them one source: the server registers this package's schemas, so
 * the report stays at zero and `schema-drift.test.ts` enforces it. The rule it
 * applied while there were two (the server's definition wins; wording is
 * decided per tool) still labels any difference it finds.
 */

export type JsonSchema = Record<string, unknown>;

export interface ServerTool {
  name: string;
  description: string;
  annotations: Record<string, unknown>;
  inputSchema: JsonSchema;
}

export interface ServerContract {
  tools: ServerTool[];
}

export type DriftKind =
  | "agent-only parameter"
  | "server-only parameter"
  | "required"
  | "constraint"
  | "annotation"
  | "description";

export type Winner = "server" | "agent" | "decide";

export interface DriftItem {
  tool: string;
  kind: DriftKind;
  /** Parameter path inside the tool input, e.g. `leads[].email`. */
  path: string;
  server: string;
  agent: string;
  winner: Winner;
  why: string;
}

export interface DriftResult {
  /** Tool → the exported schema `RingeeClient` parses its input with. */
  clientSchemas: Map<string, string | null>;
  items: DriftItem[];
}

const CLIENT_CALL =
  /this\.call\(\s*"([a-z_]+)",\s*(?:([A-Za-z0-9]+)\.parse\(|\{\s*\})/g;

const HINTS = [
  "readOnlyHint",
  "destructiveHint",
  "idempotentHint",
  "openWorldHint",
] as const;

const LOWER = ["minimum", "exclusiveMinimum", "minLength", "minItems"];
const UPPER = ["maximum", "exclusiveMaximum", "maxLength", "maxItems"];
const COMPARED = [
  "type",
  "enum",
  "const",
  "format",
  "pattern",
  "default",
  "propertyNames",
  ...LOWER,
  ...UPPER,
];

/** Which exported schema `RingeeClient` validates each tool's input with. */
export function clientToolSchemas(
  clientSource: string,
): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const match of clientSource.matchAll(CLIENT_CALL)) {
    map.set(match[1]!, match[2] ?? null);
  }
  return map;
}

/** The JSON Schema MCP would publish for one of this package's schemas. */
export function agentInputSchema(exportName: string | null): JsonSchema {
  if (exportName === null) return { type: "object", properties: {} };
  const schema = (schemas as Record<string, unknown>)[exportName];
  if (!(schema instanceof z.ZodType)) {
    throw new Error(`${exportName} is not a schema exported by ../schemas`);
  }
  return z.toJSONSchema(schema, {
    target: "draft-7",
    io: "input",
  }) as JsonSchema;
}

export function computeDrift(
  server: ServerContract,
  clientSource: string,
): DriftResult {
  const clientSchemas = clientToolSchemas(clientSource);
  const items: DriftItem[] = [];
  const catalog = new Map(TOOL_CATALOG.map((entry) => [entry.tool, entry]));

  for (const tool of [...server.tools].sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const entry = catalog.get(tool.name);
    if (entry) {
      for (const hint of HINTS) {
        const serverValue = tool.annotations[hint];
        const agentValue = entry.annotations[hint];
        if (serverValue === agentValue) continue;
        items.push({
          tool: tool.name,
          kind: "annotation",
          path: hint,
          server: render(serverValue),
          agent: render(agentValue),
          winner: "server",
          why: "MCP clients read the server's hint; the catalog copy must match it",
        });
      }
    }
    if (!clientSchemas.has(tool.name)) continue;
    const agent = agentInputSchema(clientSchemas.get(tool.name) ?? null);
    compareSchemas(tool.name, "", tool.inputSchema, agent, items);
  }
  return { clientSchemas, items };
}

function compareSchemas(
  tool: string,
  path: string,
  server: JsonSchema,
  agent: JsonSchema,
  items: DriftItem[],
): void {
  const at = path || "(input)";
  const push = (item: Omit<DriftItem, "tool">) => items.push({ tool, ...item });

  const serverUnion = union(server);
  const agentUnion = union(agent);
  if (serverUnion || agentUnion) {
    const a = stripText(serverUnion ?? server);
    const b = stripText(agentUnion ?? agent);
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      push({
        kind: "constraint",
        path: at,
        server: render(a),
        agent: render(b),
        winner: "server",
        why: "different accepted values; the server's union is the enforced contract",
      });
    }
    compareText(at, server, agent, push);
    return;
  }

  for (const keyword of COMPARED) {
    const s = server[keyword];
    const g = agent[keyword];
    if (JSON.stringify(s) === JSON.stringify(g)) continue;
    push({
      kind: "constraint",
      path: `${at} ${keyword}`,
      server: render(s),
      agent: render(g),
      winner: "server",
      why: direction(keyword, s, g),
    });
  }

  const serverProps = (server.properties ?? {}) as Record<string, JsonSchema>;
  const agentProps = (agent.properties ?? {}) as Record<string, JsonSchema>;
  const serverRequired = new Set((server.required ?? []) as string[]);
  const agentRequired = new Set((agent.required ?? []) as string[]);
  const names = [
    ...new Set([...Object.keys(serverProps), ...Object.keys(agentProps)]),
  ].sort();
  for (const name of names) {
    const child = path ? `${path}.${name}` : name;
    const s = serverProps[name];
    const g = agentProps[name];
    if (!s) {
      push({
        kind: "agent-only parameter",
        path: child,
        server: "absent",
        agent: agentRequired.has(name) ? "required" : "optional",
        winner: "decide",
        why: "the CLI/ChatGPT can send it and the server's validation drops it: add it to the server (additive) or remove it from the agent schema",
      });
      continue;
    }
    if (!g) {
      push({
        kind: "server-only parameter",
        path: child,
        server: serverRequired.has(name) ? "required" : "optional",
        agent: "absent",
        winner: "server",
        why: "MCP clients can send it; the CLI and ChatGPT cannot",
      });
      continue;
    }
    if (serverRequired.has(name) !== agentRequired.has(name)) {
      push({
        kind: "required",
        path: child,
        server: serverRequired.has(name) ? "required" : "optional",
        agent: agentRequired.has(name) ? "required" : "optional",
        winner: "server",
        why: serverRequired.has(name)
          ? "the server already refuses a call without it"
          : "MCP clients may omit it; making it required would break them",
      });
    }
    compareSchemas(tool, child, s, g, items);
  }

  const serverItems = server.items as JsonSchema | undefined;
  const agentItems = agent.items as JsonSchema | undefined;
  if (serverItems || agentItems) {
    compareSchemas(
      tool,
      `${path}[]`,
      serverItems ?? {},
      agentItems ?? {},
      items,
    );
  }
  if (path) compareText(at, server, agent, push);
}

function compareText(
  at: string,
  server: JsonSchema,
  agent: JsonSchema,
  push: (item: Omit<DriftItem, "tool">) => void,
) {
  if ((server.description ?? null) === (agent.description ?? null)) return;
  push({
    kind: "description",
    path: at,
    server: render(server.description),
    agent: render(agent.description),
    winner: "decide",
    why: "wording: Claude reads the server's, ChatGPT and the CLI help read the agent's",
  });
}

function direction(keyword: string, server: unknown, agent: unknown): string {
  if (LOWER.includes(keyword) || UPPER.includes(keyword)) {
    if (server === undefined)
      return "only the agent limits it: the CLI refuses values the server accepts";
    if (agent === undefined)
      return "only the server limits it: the CLI sends values the server refuses";
    const agentStricter = LOWER.includes(keyword)
      ? (agent as number) > (server as number)
      : (agent as number) < (server as number);
    return agentStricter
      ? "the agent is stricter: the CLI refuses values the server accepts"
      : "the agent is looser: the CLI sends values the server refuses";
  }
  if (keyword === "enum") {
    const s = new Set((server as unknown[] | undefined) ?? []);
    const g = new Set((agent as unknown[] | undefined) ?? []);
    const onlyServer = [...s].filter((v) => !g.has(v));
    const onlyAgent = [...g].filter((v) => !s.has(v));
    return [
      onlyServer.length ? `server-only values: ${onlyServer.join(", ")}` : "",
      onlyAgent.length
        ? `agent-only values (the server refuses them): ${onlyAgent.join(", ")}`
        : "",
    ]
      .filter(Boolean)
      .join("; ");
  }
  if (keyword === "default") {
    return "an omitted value means something different to each side";
  }
  return "different validation; the server's is the enforced one";
}

function union(schema: JsonSchema): JsonSchema[] | null {
  const list = (schema.anyOf ?? schema.oneOf) as JsonSchema[] | undefined;
  return Array.isArray(list) ? list : null;
}

/** The schema without the words an assistant reads, for comparing validation. */
function stripText(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripText);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== "description" && key !== "title")
        .map(([key, child]) => [key, stripText(child)]),
    );
  }
  return value;
}

function render(value: unknown): string {
  if (value === undefined) return "—";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
}

/** The report written to docs/developer-platform/DRIFT-REPORT.md. */
export function renderDriftReport(
  result: DriftResult,
  generatedFrom: string,
): string {
  const byKind = new Map<DriftKind, number>();
  for (const item of result.items) {
    byKind.set(item.kind, (byKind.get(item.kind) ?? 0) + 1);
  }
  const tools = [...new Set(result.items.map((i) => i.tool))].sort();
  const escape = (text: string) =>
    text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
  const lines = [
    "# Schema and catalog drift report (DP-005)",
    "",
    "Generated by `pnpm --filter @ringee-io/agent run contracts:drift` from",
    `${generatedFrom}. Do not edit by hand; regenerate it.`,
    "",
    "It compares the MCP server's tool schemas (the recorded baseline, which",
    "MCP clients receive and the server enforces) with `packages/agent/src/schemas`",
    "(which the CLI validates before sending and the ChatGPT app publishes),",
    "and `TOOL_CATALOG` hints with the server's `@McpTool` hints.",
    "",
    "**One source since DP-203.** The server registers this package's schemas",
    "and takes its tool definitions from the operation catalog, so this report",
    "stays at zero. A difference means the recorded baseline and the schemas",
    "disagree: record the baseline after changing a schema. (Before DP-203 the",
    "rule was: the server's definition wins; wording is decided per tool.)",
    "",
    "## Summary",
    "",
    "| Kind | Differences |",
    "| --- | --- |",
    ...[...byKind.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([kind, count]) => `| ${kind} | ${count} |`),
    `| **Total** | **${result.items.length}** across ${tools.length} tools |`,
    "",
    "## Differences by tool",
    "",
  ];
  for (const tool of tools) {
    lines.push(`### \`${tool}\``, "");
    lines.push(
      "| Kind | Where | Server | Agent | Keep | Why |",
      "| --- | --- | --- | --- | --- | --- |",
    );
    for (const item of result.items.filter((i) => i.tool === tool)) {
      lines.push(
        `| ${item.kind} | \`${escape(item.path)}\` | ${escape(item.server)} | ${escape(item.agent)} | ${item.winner} | ${escape(item.why)} |`,
      );
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}
