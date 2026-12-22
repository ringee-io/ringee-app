import "reflect-metadata";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpFunc } from "../../src/mcp/mcp.func";
import type { McpSurface } from "../../src/mcp/mcp.directory";
import { McpSettings } from "../../src/mcp/mcp.settings";
import { MCP_TOOL_METADATA, type McpToolEntry } from "../../src/mcp/mcp.tools";
import { McpToolsRepository } from "../../src/mcp/mcp.tools.repository";
import type {
  McpContractSnapshot,
  McpToolSnapshot,
} from "./json-schema-compat";

export interface RecordedToolCall {
  tool: string;
  input: unknown;
  /** What the endpoint asked of the handler beyond the tool's own input. */
  options?: unknown;
}

export interface StubMcpServer {
  client: Client;
  /** Every tool call that passed the server's input validation. */
  calls: RecordedToolCall[];
  close(): Promise<void>;
}

/**
 * The real MCP server — `McpSettings.build`, the `@McpTool` registrations, the
 * SDK's own input validation and `tools/list` — with every tool handler
 * replaced by a recorder, connected to a real MCP client in memory. Nothing
 * reaches a service, a database or a provider; what clients see over the wire
 * is exactly what they would see from production.
 */
export async function startStubMcpServer(
  surface?: McpSurface,
  /** What a tool answers; `{ ok: true }` unless given. */
  results: Record<string, unknown> = {},
): Promise<StubMcpServer> {
  const calls: RecordedToolCall[] = [];
  const func = Object.create(McpFunc.prototype) as McpFunc;
  for (const entry of mcpToolEntries()) {
    Object.defineProperty(func, entry.func, {
      value: async (
        _ctx: unknown,
        input: unknown,
        _execution?: unknown,
        options?: unknown,
      ) => {
        const tool = entry.data.toolName;
        calls.push({ tool, input, ...(options ? { options } : {}) });
        return [
          { type: "text", text: JSON.stringify(results[tool] ?? { ok: true }) },
        ];
      },
    });
  }
  const server = McpSettings.build(
    { userId: "user-1", organizationId: "org-1" },
    func,
    new McpToolsRepository(func),
    undefined,
    undefined,
    surface,
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "ringee-contract-test", version: "0.0.0" });
  await client.connect(clientTransport);
  return {
    client,
    calls,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

/** The `@McpTool` registrations, read without constructing `McpFunc`. */
export function mcpToolEntries(): McpToolEntry[] {
  return (
    (Reflect.getMetadata(MCP_TOOL_METADATA, McpFunc.prototype) as
      | McpToolEntry[]
      | undefined) ?? []
  );
}

/**
 * What an MCP client learns from `initialize` and `tools/list`, in a stable
 * order. The date the instructions carry is replaced, since it changes on
 * every connection.
 */
export async function readMcpContract(
  client: Client,
): Promise<McpContractSnapshot> {
  const { tools } = await client.listTools();
  const server = client.getServerVersion();
  const instructions = (client.getInstructions() ?? "").replace(
    /^UTC Current Date: .*$/m,
    "UTC Current Date: <the time of the connection>",
  );
  return {
    server: {
      name: server?.name ?? "",
      version: server?.version ?? "",
      instructions,
    },
    tools: tools
      .map(
        (tool): McpToolSnapshot => ({
          name: tool.name,
          ...(tool.title ? { title: tool.title } : {}),
          description: tool.description ?? "",
          annotations: (tool.annotations ?? {}) as Record<string, unknown>,
          inputSchema: tool.inputSchema as Record<string, unknown>,
          ...(tool.outputSchema
            ? { outputSchema: tool.outputSchema as Record<string, unknown> }
            : {}),
        }),
      )
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}
