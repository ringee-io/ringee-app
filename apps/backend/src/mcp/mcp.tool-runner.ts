import { HttpException } from "@nestjs/common";
import type { ExecutionContext, OwnershipContext } from "@ringee/platform";
import { z, type ZodRawShape } from "zod";
import type { McpFunc } from "./mcp.func";
import { surfaceContent, type McpSurface } from "./mcp.directory";
import type { McpToolEntry } from "./mcp.tools";

export type ToolContent = Array<{ type: "text"; text: string }>;

/** What running one tool gave, whoever asked for it. */
export interface ToolRun {
  content: ToolContent;
  /** The JSON object the content carries, when it is exactly one (DP-204). */
  structured: Record<string, unknown> | null;
  /** The tool said no: `ok: false`, or a business exception (MCP-009). */
  refused: boolean;
  /** It was refused by an exception: the tool itself answered nothing. */
  threw: boolean;
}

/** Domain refusals keep their JSON text contract and also fail at protocol level. */
function isRefusal(content: Array<{ type: string; text?: string }>): boolean {
  return content.some((block) => {
    if (block.type !== "text" || !block.text) return false;
    try {
      const value: unknown = JSON.parse(block.text);
      return (
        !!value &&
        typeof value === "object" &&
        "ok" in value &&
        value.ok === false
      );
    } catch {
      return false;
    }
  });
}

/**
 * The JSON object a tool's single text block carries, as `structuredContent`
 * (DP-204): clients that read structured results get exactly what the text
 * says, and the text itself stays byte-for-byte what it was. Null when the
 * text is not one JSON object.
 */
function structuredOf(
  content: Array<{ type: string; text?: string }>,
): Record<string, unknown> | null {
  if (content.length !== 1) return null;
  const [block] = content;
  if (block?.type !== "text" || !block.text) return null;
  try {
    const value: unknown = JSON.parse(block.text);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function exceptionContent(error: HttpException): ToolContent {
  const response = error.getResponse();
  const body =
    typeof response === "object" ? (response as Record<string, unknown>) : {};
  const message = body.message ?? response;
  const codes: Record<number, string> = {
    400: "validation_failed",
    401: "unauthorized",
    402: "insufficient_credits",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    422: "validation_failed",
    429: "rate_limited",
    503: "unavailable",
  };
  return [
    {
      type: "text" as const,
      text: JSON.stringify(
        {
          ok: false,
          error: Array.isArray(message) ? message.join("; ") : String(message),
          code:
            typeof body.code === "string"
              ? body.code
              : (codes[error.getStatus()] ?? "operation_failed"),
        },
        null,
        2,
      ),
    },
  ];
}

/**
 * Runs one tool. The MCP server and the dashboard's assistant both come
 * through here (MCP-012), so an operation has one implementation and one way
 * of refusing. `input` must already have passed the tool's own schema: the MCP
 * SDK does it for its clients and `parseToolInput` for everybody else.
 *
 * A business exception comes back as a refusal; anything else is thrown.
 */
export async function runTool(
  func: McpFunc,
  entry: McpToolEntry,
  ctx: OwnershipContext,
  input: Record<string, unknown>,
  execution?: ExecutionContext,
  surface?: McpSurface,
): Promise<ToolRun> {
  const { toolName } = entry.data;
  const run = surface?.runs[toolName];
  try {
    const produced: ToolContent = run
      ? await run(func, ctx, input, execution)
      : await (func as unknown as Record<string, Function>)[
          entry.func as string
        ].call(func, ctx, input, execution);
    const content = surface
      ? surfaceContent(surface, toolName, produced)
      : produced;
    return {
      content,
      structured: structuredOf(content),
      refused: isRefusal(content),
      threw: false,
    };
  } catch (error) {
    if (!(error instanceof HttpException)) throw error;
    const content = exceptionContent(error);
    return {
      content,
      structured: structuredOf(content),
      refused: true,
      threw: true,
    };
  }
}

/** Checks an input the way the MCP SDK does: the same shape, unknown keys out. */
export function parseToolInput(
  shape: ZodRawShape | undefined,
  input: unknown,
): { ok: true; input: Record<string, unknown> } | { ok: false; error: string } {
  const parsed = z.object(shape ?? {}).safeParse(input ?? {});
  if (parsed.success)
    return { ok: true, input: parsed.data as Record<string, unknown> };
  const [issue] = parsed.error.issues;
  const path = issue?.path.join(".");
  return {
    ok: false,
    error: `Invalid input${path ? ` in ${path}` : ""}: ${issue?.message ?? "it does not match what this needs"}`,
  };
}
