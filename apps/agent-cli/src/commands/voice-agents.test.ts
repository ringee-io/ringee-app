import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";
import { promisify } from "node:util";
import { after, before, describe, it } from "node:test";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const execute = promisify(execFile);
const agentId = "11111111-1111-4111-8111-111111111111";
const callId = "22222222-2222-4222-8222-222222222222";
const calls: Array<{ tool: string; input: Record<string, unknown> }> = [];
let refuses = false;
let url: string;
const server = createServer(async (request, response) => {
  const mcp = new McpServer({ name: "cli-test", version: "1" });
  const tool = (name: string, schema: Record<string, z.ZodType>) =>
    mcp.registerTool(name, { inputSchema: schema }, async (input) => {
      calls.push({ tool: name, input });
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              refuses
                ? {
                    ok: false,
                    error: "Call already dialing",
                    code: "call_not_cancellable",
                  }
                : {
                    ok: true,
                    callId,
                    status: name.startsWith("cancel") ? "cancelled" : "queued",
                    idempotent_replayed: false,
                  },
            ),
          },
        ],
        ...(refuses ? { isError: true } : {}),
      };
    });
  tool("start_ai_voice_agent_call", {
    agentId: z.string(),
    to: z.string(),
    idempotencyKey: z.string().optional(),
    variables: z.record(z.string(), z.string()).optional(),
  });
  tool("cancel_ai_voice_agent_call", {
    callId: z.string(),
    confirm: z.literal(true),
  });
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  response.on("close", () => {
    void transport.close();
    void mcp.close();
  });
  try {
    await mcp.connect(transport);
    await transport.handleRequest(request, response);
  } catch {
    if (!response.headersSent) response.writeHead(500).end();
  }
});

async function cli(...args: string[]) {
  const env = {
    ...process.env,
    RINGEE_MCP_URL: url,
    RINGEE_API_KEY: "test-key",
    RINGEE_BACKEND_URL: "",
    RINGEE_USER_ID: "",
    NO_COLOR: "1",
  };
  return execute(
    process.execPath,
    ["--import", "tsx", "src/index.ts", "--json", ...args],
    { env, timeout: 20_000 },
  );
}

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address === "object");
  url = `http://127.0.0.1:${address.port}/mcp`;
});
after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("voice-agent CLI flags and exit codes (DP-104 / DP-107)", () => {
  it("sends --idempotency-key unchanged and retains JSON output", async () => {
    const result = await cli(
      "voice-agents",
      "call",
      agentId,
      "--to",
      "+12125550100",
      "--idempotency-key",
      "crm:lead-42",
      "--yes",
    );
    assert.equal(JSON.parse(result.stdout).callId, callId);
    assert.equal(calls.at(-1)?.tool, "start_ai_voice_agent_call");
    assert.equal(calls.at(-1)?.input.idempotencyKey, "crm:lead-42");
  });
  it("never calls MCP without human confirmation", async () => {
    const count = calls.length;
    await assert.rejects(
      cli("voice-agents", "call", agentId, "--to", "+12125550100"),
      (error: unknown) => {
        assert.equal((error as { code: number }).code, 1);
        return true;
      },
    );
    await assert.rejects(cli("voice-agents", "cancel-call", callId));
    assert.equal(calls.length, count);
  });
  it("cancels through the new tool after confirmation", async () => {
    const result = await cli("voice-agents", "cancel-call", callId, "--yes");
    assert.equal(JSON.parse(result.stdout).status, "cancelled");
    assert.deepEqual(calls.at(-1), {
      tool: "cancel_ai_voice_agent_call",
      input: { callId, confirm: true },
    });
  });
  it("exits with code 1 and the existing error message on a server refusal", async () => {
    refuses = true;
    try {
      await assert.rejects(
        cli("voice-agents", "cancel-call", callId, "--yes"),
        (error: unknown) => {
          const result = error as { code: number; stderr: string };
          assert.equal(result.code, 1);
          assert.match(result.stderr, /Call already dialing/);
          return true;
        },
      );
    } finally {
      refuses = false;
    }
  });
});
