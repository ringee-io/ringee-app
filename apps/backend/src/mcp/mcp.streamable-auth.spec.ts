/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { ExecutionContext } from "@ringee/platform";
import type { ResolvedMcpCaller } from "@ringee/services";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { McpFunc } from "./mcp.func";
import { McpService } from "./mcp.service";
import { McpToolsRepository } from "./mcp.tools.repository";

/**
 * MCP-010 end to end over HTTP: the canonical Streamable endpoint serves an
 * OAuth caller exactly like an API-key caller — initialize, tool discovery and
 * tool calls — and attributes usage and the execution context to OAuth. The
 * guard decides the caller; here the caller stands in for what it resolved.
 */
const oauthCaller: ResolvedMcpCaller = {
  method: "oauth",
  user: { id: "user-1" } as never,
  ctx: { userId: "user-1", organizationId: "org-1" },
  role: "org:member",
  oauth: {
    clientId: "client_claude",
    tokenId: "jti-1",
    scopes: ["profile"],
    organizations: ["org_clerk_1"],
  },
};

const keyCaller: ResolvedMcpCaller = {
  method: "api_key",
  user: { id: "user-2" } as never,
  ctx: { userId: "user-2", organizationId: null },
  role: null,
  apiKey: {
    id: "key-1",
    source: "dashboard",
    lastClientName: "ringee-cli",
    lastClientVersion: "0.4.0",
  } as never,
};

describe("Streamable HTTP endpoint with either credential (MCP-010)", () => {
  let server: Server;
  let url: URL;
  let caller: ResolvedMcpCaller = oauthCaller;
  const executions: Array<ExecutionContext | undefined> = [];
  const firstArgs: unknown[] = [];
  const usage: Array<{ kind: string; meta: unknown; client: unknown }> = [];

  before(async () => {
    const func = Object.create(McpFunc.prototype) as McpFunc;
    for (const entry of mcpToolEntries()) {
      Object.defineProperty(func, entry.func, {
        value: async (
          ctx: unknown,
          _input: unknown,
          exec?: ExecutionContext,
        ) => {
          firstArgs.push(ctx);
          executions.push(exec);
          return [{ type: "text", text: JSON.stringify({ ok: true }) }];
        },
      });
    }
    const service = new McpService(
      func,
      new McpToolsRepository(func),
      {
        recordConnect: (_ctx: unknown, meta: unknown, client: unknown) =>
          usage.push({ kind: "connect", meta, client }),
        recordToolCall: (_ctx: unknown, meta: unknown, client: unknown) =>
          usage.push({ kind: "tool", meta, client }),
      } as never,
      { recordClient: () => undefined } as never,
    );
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = chunks.length
          ? JSON.parse(Buffer.concat(chunks).toString("utf8"))
          : undefined;
        void service.handleStreamableRequest(caller, req, res, body);
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    url = new URL(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/mcp`,
    );
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function connect(): Promise<Client> {
    const client = new Client({ name: "claude-ai", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(url));
    return client;
  }

  it("initializes, lists the catalog and runs a tool for an OAuth caller", async () => {
    caller = oauthCaller;
    usage.length = 0;
    const client = await connect();
    try {
      const { tools } = await client.listTools();
      assert.ok(
        tools.length >= 60,
        `expected the full catalog, got ${tools.length}`,
      );
      assert.ok(tools.some((tool) => tool.name === "list_workspaces"));

      const result = await client.callTool({
        name: "list_dispositions",
        arguments: {},
      });
      assert.notEqual(result.isError, true);
    } finally {
      await client.close();
    }

    // Tools still receive the plain two-field ownership context first.
    assert.deepEqual(firstArgs.at(-1), {
      userId: "user-1",
      organizationId: "org-1",
    });
    const exec = executions.at(-1);
    assert.equal(exec?.source, "mcp");
    assert.deepEqual(exec?.credential, {
      method: "oauth",
      id: "client_claude",
    });
    assert.equal(exec?.authority, "member");
    assert.equal(exec?.memberScopeUserId, "user-1");
    // The workspace tools receive the token's organization grants.
    assert.deepEqual(exec?.organizationGrants, ["org_clerk_1"]);

    const connect_ = usage.find((event) => event.kind === "connect");
    assert.deepEqual(connect_?.meta, {
      authMethod: "oauth",
      oauthClientId: "client_claude",
      oauthOrganizations: ["org_clerk_1"],
    });
    assert.deepEqual(connect_?.client, { name: "claude-ai", version: "1.0.0" });
    assert.ok(usage.some((event) => event.kind === "tool"));
  });

  it("keeps attributing an API-key caller as before", async () => {
    caller = keyCaller;
    usage.length = 0;
    const client = await connect();
    try {
      await client.callTool({ name: "list_dispositions", arguments: {} });
    } finally {
      await client.close();
    }
    const exec = executions.at(-1);
    assert.equal(exec?.credential.method, "personal_key");
    assert.equal(exec?.credential.id, "key-1");
    const tool = usage.find((event) => event.kind === "tool");
    assert.deepEqual(tool?.meta, {
      authMethod: "api_key",
      apiKeyId: "key-1",
      apiKeySource: "dashboard",
    });
  });
});
