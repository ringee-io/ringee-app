import "reflect-metadata";
import { BadRequestException, Injectable } from "@nestjs/common";
import { type ExecutionContext, toOwnershipContext } from "@ringee/platform";
import { McpFunc } from "./mcp.func";
import { parseToolInput, runTool, type ToolRun } from "./mcp.tool-runner";
import { MCP_TOOL_METADATA, McpToolEntry, McpToolMeta } from "./mcp.tools";

@Injectable()
export class McpToolsRepository {
  constructor(private readonly mainMcp: McpFunc) {}

  /**
   * All registered MCP tools metadata. Used by McpSettings to wire them
   * into the McpServer instance per session.
   */
  getAllTools(): McpToolMeta[] {
    return this.getEntries().map((entry) => entry.data);
  }

  getEntries(): McpToolEntry[] {
    return (
      (Reflect.getMetadata(
        MCP_TOOL_METADATA,
        this.mainMcp.constructor.prototype,
      ) as McpToolEntry[] | undefined) ?? []
    );
  }

  /**
   * Runs a tool for a caller that is not an MCP client: the same function, the
   * same refusals, and the same schema the MCP SDK checks for its clients.
   * What the tool refuses comes back as `refused`; an unknown tool and an
   * unexpected failure throw.
   */
  async exec(
    execution: ExecutionContext,
    toolName: string,
    input: unknown,
  ): Promise<ToolRun> {
    const entry = this.find(toolName);
    if (!entry) throw new Error(`Tool "${toolName}" not found.`);
    const parsed = parseToolInput(entry.data.zod, input);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    return runTool(
      this.mainMcp,
      entry,
      toOwnershipContext(execution),
      parsed.input,
      execution,
    );
  }

  /** The registered tool with this name, or undefined. */
  find(toolName: string): McpToolEntry | undefined {
    return this.getEntries().find((entry) => entry.data.toolName === toolName);
  }
}
