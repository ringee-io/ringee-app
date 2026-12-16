/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import type { ExecutionContext } from "@ringee/platform";
import type { McpConnectionMeta } from "@ringee/services";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { McpFunc } from "./mcp.func";
import { McpService } from "./mcp.service";
import { McpToolsRepository } from "./mcp.tools.repository";

/**
 * MCP-010: on an SSE session, each message runs with the credential that sent
 * it. A second token of the same user can be narrower than the one that opened
 * the stream; its message must not inherit the opener's organization grants.
 */
const ctx = { userId: "user-1", organizationId: "org-a" };
const opener: McpConnectionMeta = {
  authMethod: "oauth",
  oauthClientId: "client_1",
  oauthOrganizations: ["org_clerk_a", "org_clerk_b"],
};

describe("SSE session follows each message's credential (MCP-010)", () => {
  let server: Server;
  let base: string;
  let postMeta: McpConnectionMeta = opener;
  const executions: Array<ExecutionContext | undefined> = [];

  before(async () => {
    const func = Object.create(McpFunc.prototype) as McpFunc;
    for (const entry of mcpToolEntries()) {
      Object.defineProperty(func, entry.func, {
        value: async (
          _ctx: unknown,
          _input: unknown,
          exec?: ExecutionContext,
        ) => {
          executions.push(exec);
          return [{ type: "text", text: JSON.stringify({ ok: true }) }];
        },
      });
    }
    const service = new McpService(
      func,
      new McpToolsRepository(func),
      {
        recordConnect: () => undefined,
        recordToolCall: () => undefined,
      } as never,
      { recordClient: () => undefined } as never,
    );
    server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/sse") {
        void service.openSseSession(
          ctx,
          "/messages",
          res,
          opener,
          "org:member",
        );
        return;
      }
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        void service
          .handlePostMessage(
            ctx,
            url.searchParams.get("sessionId") ?? "",
            req,
            res,
            body,
            postMeta,
            "org:member",
          )
          .catch(() => {
            res.statusCode = 404;
            res.end();
          });
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("gives a narrower token's message its own grants, not the opener's", async () => {
    const client = new Client({ name: "probe", version: "0" });
    await client.connect(new SSEClientTransport(new URL(`${base}/sse`)));
    try {
      await client.callTool({ name: "list_dispositions", arguments: {} });
      assert.deepEqual(executions.at(-1)?.organizationGrants, [
        "org_clerk_a",
        "org_clerk_b",
      ]);

      postMeta = { ...opener, oauthOrganizations: ["org_clerk_a"] };
      await client.callTool({ name: "list_dispositions", arguments: {} });
      assert.deepEqual(executions.at(-1)?.organizationGrants, ["org_clerk_a"]);
    } finally {
      await client.close();
    }
  });
});
