/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { ExecutionContext as NestExecutionContext } from "@nestjs/common";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { fromPersonalKey, type ExecutionContext } from "@ringee/platform";
import type { CustomIntegrationAuthService } from "@ringee/services";
import {
  CustomIntegrationApiKeyGuard,
  type CustomIntegrationApiRequest,
} from "../api/guards/custom-integration-api-key.guard";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { McpFunc } from "./mcp.func";
import { executionContextOf } from "./mcp.service";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

/**
 * DP-201: each credential's entry point builds an execution context, and
 * nothing that existing services receive changes — tool handlers still get
 * the plain two-field ownership context first.
 */
describe("MCP tool calls carry an execution context (DP-201)", () => {
  it("passes it as the third argument and keeps the first one plain", async () => {
    const seen: unknown[][] = [];
    const func = Object.create(McpFunc.prototype) as McpFunc;
    for (const entry of mcpToolEntries()) {
      Object.defineProperty(func, entry.func, {
        value: async (...args: unknown[]) => {
          seen.push(args);
          return [{ type: "text", text: JSON.stringify({ ok: true }) }];
        },
      });
    }
    const exec = fromPersonalKey({
      userId: "user-1",
      organizationId: "org-1",
      role: "org:member",
      apiKeyId: "key-1",
      clientName: "ringee-cli",
    });
    const server = McpSettings.build(
      { userId: "user-1", organizationId: "org-1" },
      func,
      new McpToolsRepository(func),
      undefined,
      () => exec,
    );
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await server.connect(serverSide);
    const client = new Client({ name: "dp-201-test", version: "0.0.0" });
    await client.connect(clientSide);
    try {
      await client.callTool({ name: "list_dispositions", arguments: {} });
    } finally {
      await client.close();
      await server.close();
    }
    assert.equal(seen.length, 1);
    const [ctx, , execution] = seen[0]!;
    assert.deepEqual(ctx, { userId: "user-1", organizationId: "org-1" });
    assert.equal(execution, exec);
  });
});

describe("executionContextOf", () => {
  const ctx = { userId: "user-1", organizationId: "org-1" };

  it("builds a personal-key context, telling the CLI apart by its client name", () => {
    const cli = executionContextOf(
      ctx,
      "org:member",
      { authMethod: "api_key", apiKeyId: "key-1" },
      { name: "ringee-cli", version: "0.3.0" },
    );
    assert.equal(cli?.source, "cli");
    assert.deepEqual(cli?.credential, { method: "personal_key", id: "key-1" });
    assert.equal(cli?.memberScopeUserId, "user-1");
    const other = executionContextOf(
      ctx,
      "org:admin",
      { authMethod: "api_key", apiKeyId: "key-1" },
      { name: "claude-ai", version: null },
    );
    assert.equal(other?.source, "mcp");
    assert.equal(other?.authority, "admin");
    assert.equal(other?.memberScopeUserId, undefined);
  });

  it("builds an OAuth context for any MCP client (MCP-010)", () => {
    const exec = executionContextOf(
      ctx,
      "org:admin",
      { authMethod: "oauth", oauthClientId: "client_claude" },
      { name: "claude-ai", version: null },
    );
    assert.equal(exec?.source, "mcp");
    assert.deepEqual(exec?.credential, {
      method: "oauth",
      id: "client_claude",
    });
    assert.equal(exec?.authority, "admin");
  });

  it("attributes the ChatGPT app's route to ChatGPT", () => {
    const exec = executionContextOf(
      ctx,
      null,
      { authMethod: "oauth", via: "chatgpt_app" },
      null,
    );
    assert.equal(exec?.source, "chatgpt");
    assert.equal(exec?.credential.method, "oauth");
  });

  it("gives a session without a credential none", () => {
    assert.equal(
      executionContextOf(ctx, null, { authMethod: "url" }, null),
      undefined,
    );
    assert.equal(
      executionContextOf(ctx, null, { authMethod: "api_key" }, null),
      undefined,
    );
  });
});

describe("CustomIntegrationApiKeyGuard", () => {
  it("attaches the integration's execution context next to the resolved key", async () => {
    const resolved = {
      integration: { id: "int-1" },
      ctx: { userId: "creator-1", organizationId: "org-1" },
    };
    const guard = new CustomIntegrationApiKeyGuard({
      resolveApiKey: async () => resolved,
    } as unknown as CustomIntegrationAuthService);
    const request = {
      headers: { "x-ringee-api-key": "cik_live_example" },
    } as unknown as CustomIntegrationApiRequest;
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as NestExecutionContext;

    assert.equal(await guard.canActivate(context), true);
    assert.equal(request.customIntegrationAuth, resolved);
    const exec: ExecutionContext = request.executionContext;
    assert.deepEqual(exec, {
      userId: "creator-1",
      organizationId: "org-1",
      actor: {
        kind: "integration",
        integrationId: "int-1",
        ownerUserId: "creator-1",
      },
      source: "public_api",
      credential: { method: "integration_key", id: "int-1" },
    });
  });
});
