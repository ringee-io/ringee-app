import "reflect-metadata";
import assert from "node:assert/strict";
import { it } from "node:test";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
} from "@nestjs/common";
import {
  VoiceAgentCallStartError,
  VoiceAgentCallStartOutcome,
} from "@ringee/services";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpFunc } from "./mcp.func";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

async function withTool(
  result: () => unknown,
  check: (client: Client, observed: boolean[]) => Promise<void>,
) {
  const func = Object.assign(Object.create(McpFunc.prototype), {
    listAiVoiceAgents: result,
  }) as McpFunc;
  const observed: boolean[] = [];
  const server = McpSettings.build(
    { userId: "caller", organizationId: "org" },
    func,
    new McpToolsRepository(func),
    {
      onToolCall: (_name, success) => {
        observed.push(success);
      },
    },
  );
  const [clientTransport, serverTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "phase-1-errors", version: "1" });
  await client.connect(clientTransport);
  try {
    await check(client, observed);
  } finally {
    await client.close();
    await server.close();
  }
}

it("MCP marks an ok:false refusal as isError, preserving its JSON text (DP-107)", async () => {
  const text = JSON.stringify(
    {
      ok: false,
      error: "Explicit confirmation required",
      reason: "confirmation_required",
    },
    null,
    2,
  );
  await withTool(
    () => [{ type: "text", text }],
    async (client, observed) => {
      const result = await client.callTool({
        name: "list_ai_voice_agents",
        arguments: {},
      });
      assert.equal(result.isError, true);
      assert.deepEqual(result.content, [{ type: "text", text }]);
      assert.deepEqual(observed, [false]);
    },
  );
});

it("MCP successes retain their exact text and success observation", async () => {
  const content = [{ type: "text", text: '{"ok":true,"agents":[]}' }];
  await withTool(
    () => content,
    async (client, observed) => {
      const result = await client.callTool({
        name: "list_ai_voice_agents",
        arguments: {},
      });
      assert.notEqual(result.isError, true);
      assert.deepEqual(result.content, content);
      assert.deepEqual(observed, [true]);
    },
  );
});

for (const [exception, code, message] of [
  [
    new VoiceAgentCallStartError(
      VoiceAgentCallStartOutcome.retryable_before_placement,
      new HttpException(
        { code: "dispatch_queue_full", message: "Call queue is full" },
        429,
      ),
    ),
    "dispatch_queue_full",
    "Call queue is full",
  ],
  [
    new ForbiddenException("Organization admin required"),
    "forbidden",
    "Organization admin required",
  ],
  [
    new ConflictException({
      code: "call_not_cancellable",
      message: "Call already dialing",
    }),
    "call_not_cancellable",
    "Call already dialing",
  ],
  [
    new ConflictException({
      code: "idempotency_key_failed",
      message: "First attempt failed",
    }),
    "idempotency_key_failed",
    "First attempt failed",
  ],
] as const) {
  it(`MCP maps ${code} to a JSON error the published CLI understands`, async () => {
    await withTool(
      () => {
        throw exception;
      },
      async (client, observed) => {
        const result = await client.callTool({
          name: "list_ai_voice_agents",
          arguments: {},
        });
        assert.equal(result.isError, true);
        const content = result.content as Array<{ text: string }>;
        assert.deepEqual(JSON.parse(content[0].text), {
          ok: false,
          code,
          error: message,
        });
        assert.deepEqual(observed, [false]);
      },
    );
  });
}
