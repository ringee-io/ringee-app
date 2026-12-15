import {
  MCP_TOOLS,
  type McpToolDefinition,
  type Operation,
} from "../operations/index.js";
import type { Sensitivity } from "../types/index.js";

/**
 * MCP tool annotations (trust hints) surfaced to clients like ChatGPT and
 * Claude. Mirrors the MCP spec `ToolAnnotations`. OpenAI's Apps SDK requires
 * `readOnlyHint`, `openWorldHint` and `destructiveHint` to be explicit.
 */
export interface ToolAnnotations {
  /** True when the tool only reads and never modifies state. */
  readOnlyHint: boolean;
  /** True when the tool may perform irreversible/destructive updates. */
  destructiveHint: boolean;
  /** True when repeating the call with the same args has no extra effect. */
  idempotentHint: boolean;
  /** True when the tool reaches an external ("open world") system. */
  openWorldHint: boolean;
}

/**
 * Canonical catalog of everything the agent layer can do. Each entry maps a
 * human-friendly *action* to the real MCP tool it calls on the Ringee backend.
 *
 * This is the single source of truth shared by the CLI, the Claude Skills, the
 * slash commands and the ChatGPT App so confirmation rules, naming and the
 * component to render stay consistent everywhere.
 */
export interface ToolDescriptor {
  /** Canonical, dotted action id used across interfaces. */
  action: string;
  /** Real MCP tool name on the Ringee backend (the source of truth). */
  tool: string;
  /** Short human title. */
  title: string;
  /** One-line summary. */
  summary: string;
  sensitivity: Sensitivity;
  /** True when the action spends enrichment-provider credits. */
  consumesCredits?: boolean;
  /** True when the human must confirm before the agent may run it. */
  requiresConfirmation?: boolean;
  /** Example invocation of the `ringee` CLI. */
  cli: string;
  /** ChatGPT App component used to render the result, when applicable. */
  component?: string;
  /** MCP trust hints exposed to ChatGPT/Claude on the registered tool. */
  annotations: ToolAnnotations;
}

/**
 * A view of the operation catalog (`../operations`): one descriptor per MCP
 * tool, in catalog order. It used to be written by hand next to the
 * backend's own copy of the same facts; both now come from the operations
 * (DP-202, DP-203), so a tool's hints, confirmation and CLI example are
 * declared once.
 */
export const TOOL_CATALOG: ToolDescriptor[] = MCP_TOOLS.map(
  ({ operation, tool }) => toDescriptor(operation, tool),
);

function toDescriptor(
  operation: Operation,
  tool: McpToolDefinition,
): ToolDescriptor {
  const { policy } = operation;
  const cli = operation.interfaces.cli;
  if (cli.status !== "available" || !cli.example) {
    throw new Error(`${operation.id} owns an MCP tool but has no CLI example`);
  }
  const destructive = tool.annotations.destructiveHint;
  return {
    action: tool.action ?? operation.id,
    tool: tool.name,
    title: operation.title,
    summary: operation.summary,
    sensitivity: destructive ? "destructive" : policy.sensitivity,
    ...(policy.billing === "ringee_credits" ||
    policy.billing === "provider_credits"
      ? { consumesCredits: true }
      : {}),
    ...(destructive || policy.confirmation !== "none"
      ? { requiresConfirmation: true }
      : {}),
    cli: tool.cliExample ?? cli.example,
    ...(operation.ui?.component ? { component: operation.ui.component } : {}),
    annotations: { ...tool.annotations },
  };
}

export const TOOL_BY_NAME: Record<string, ToolDescriptor> = Object.fromEntries(
  TOOL_CATALOG.map((t) => [t.tool, t]),
);

export const TOOL_BY_ACTION: Record<string, ToolDescriptor> = {
  ...Object.fromEntries(TOOL_CATALOG.map((t) => [t.action, t])),
  // Legacy agent action for the same get_contact tool.
  "contacts.get": TOOL_BY_NAME.get_contact!,
};

export function getTool(actionOrTool: string): ToolDescriptor | undefined {
  return TOOL_BY_ACTION[actionOrTool] ?? TOOL_BY_NAME[actionOrTool];
}

export function toolsBySensitivity(level: Sensitivity): ToolDescriptor[] {
  return TOOL_CATALOG.filter((t) => t.sensitivity === level);
}
