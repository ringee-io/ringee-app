import { Injectable } from "@nestjs/common";
import type { ExecutionContext } from "@ringee/platform";
import type {
  AssistantTool,
  AssistantToolOutcome,
  AssistantToolsPort,
  AssistantToolValidation,
} from "@ringee/services";
import { z } from "zod";
import {
  MCP_TOOLS,
  type McpToolDefinition,
  type Operation,
} from "../generated/agent-contracts/operations";
import { parseToolInput } from "../mcp/mcp.tool-runner";
import { McpToolsRepository } from "../mcp/mcp.tools.repository";

/**
 * The operations the assistant leaves out, and why. Any other tool the catalog
 * gains is offered to it as soon as it exists, under its own policy.
 */
export const ASSISTANT_EXCLUDED_TOOLS: Readonly<Record<string, string>> = {
  switch_workspace:
    "The assistant works only in the workspace that is open in the dashboard.",
  list_workspaces:
    "The assistant works only in the workspace that is open in the dashboard.",
  search_leads: "Finding leads is AI Agents; the assistant links to it.",
  reveal_lead: "Unlocking leads is AI Agents; the assistant links to it.",
  import_leads_as_contacts:
    "Importing leads is AI Agents; the assistant links to it.",
};

/**
 * The assistant's tools are the MCP server's (MCP-012): the same catalog entry,
 * the same function, the same refusals. This adapter only describes them for
 * the model and always checks the input against the tool's own schema first.
 */
@Injectable()
export class McpAssistantTools implements AssistantToolsPort {
  private readonly tools: readonly AssistantTool[] = MCP_TOOLS.filter(
    ({ tool }) => !(tool.name in ASSISTANT_EXCLUDED_TOOLS),
  ).map(({ operation, tool }) => describe(operation, tool));

  constructor(private readonly registry: McpToolsRepository) {}

  list(): readonly AssistantTool[] {
    return this.tools;
  }

  validate(name: string, input: unknown): AssistantToolValidation {
    const entry = this.offered(name);
    if (!entry) return { ok: false, error: "There is no such action." };
    return parseToolInput(entry.data.zod, input);
  }

  async run(
    execution: ExecutionContext,
    name: string,
    input: unknown,
  ): Promise<AssistantToolOutcome> {
    const valid = this.validate(name, input);
    if (!valid.ok) return { ok: false, result: { error: valid.error } };
    const { structured, content, refused } = await this.registry.exec(
      execution,
      name,
      valid.input,
    );
    return {
      ok: !refused,
      result: structured ?? {
        answer: content.map((block) => block.text).join("\n"),
      },
    };
  }

  private offered(name: string) {
    return name in ASSISTANT_EXCLUDED_TOOLS
      ? undefined
      : this.registry.find(name);
  }
}

function describe(
  { id, policy }: Operation,
  tool: McpToolDefinition,
): AssistantTool {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: slimSchema(
      z.toJSONSchema(z.object(tool.input), { target: "draft-7", io: "input" }),
    ),
    readOnly: tool.annotations.readOnlyHint,
    destructive: tool.annotations.destructiveHint,
    takesConfirmFlag: "confirm" in tool.input,
    voiceAgents: id.startsWith("voiceAgents."),
    policy: {
      workspace: policy.workspace,
      authority: policy.authority,
      confirmation: policy.confirmation,
      billing: policy.billing,
    },
  };
}

/**
 * The published schema without what only costs tokens: the regular expressions
 * behind `format: uuid` and `date-time`, and the bounds of a safe integer. The
 * input is checked against the full schema whatever the model was shown.
 */
function slimSchema(schema: unknown): Record<string, unknown> {
  return slim(schema) as Record<string, unknown>;
}

function slim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(slim);
  if (!value || typeof value !== "object") return value;
  const node = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.entries(node).flatMap(([key, item]) =>
      key === "$schema" ||
      (key === "pattern" && typeof node.format === "string") ||
      ((key === "maximum" || key === "minimum") &&
        Math.abs(Number(item)) === Number.MAX_SAFE_INTEGER)
        ? []
        : [[key, slim(item)]],
    ),
  );
}
