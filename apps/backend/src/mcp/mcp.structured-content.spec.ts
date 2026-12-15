/// <reference types="node" />
import "reflect-metadata";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { BadRequestException } from "@nestjs/common";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mcpToolEntries } from "../../test/contracts/mcp-harness";
import { McpFunc } from "./mcp.func";
import { McpSettings } from "./mcp.settings";
import { McpToolsRepository } from "./mcp.tools.repository";

/**
 * DP-204: every result also carries its JSON as `structuredContent`, and the
 * text block stays byte-for-byte what clients parse today.
 */
const payloads: Record<string, () => unknown> = {
  list_dispositions: () => [
    {
      type: "text",
      text: JSON.stringify(
        { dispositions: [{ id: "d-1", name: "Demo booked" }] },
        null,
        2,
      ),
    },
  ],
  remove_from_dnc: () => [
    {
      type: "text",
      text: JSON.stringify({ ok: false, error: "Not on the list." }, null, 2),
    },
  ],
  list_dnc: () => {
    throw new BadRequestException("Invalid search");
  },
};

let client: Client;
let close: () => Promise<void>;

before(async () => {
  const func = Object.create(McpFunc.prototype) as McpFunc;
  for (const entry of mcpToolEntries()) {
    const payload = payloads[entry.data.toolName];
    Object.defineProperty(func, entry.func, {
      value: async () =>
        payload
          ? payload()
          : [{ type: "text", text: JSON.stringify({ ok: true }) }],
    });
  }
  const server = McpSettings.build(
    { userId: "user-1", organizationId: null },
    func,
    new McpToolsRepository(func),
  );
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  client = new Client({ name: "dp-204-test", version: "0.0.0" });
  await client.connect(clientSide);
  close = async () => {
    await client.close();
    await server.close();
  };
});
after(async () => close());

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as {
    content: Array<{ type: string; text: string }>;
    structuredContent?: Record<string, unknown>;
    isError?: boolean;
  };

describe("structured MCP results (DP-204)", () => {
  it("carries the text's JSON as structured content, text unchanged", async () => {
    const result = await call("list_dispositions");
    const text = result.content[0]!.text;
    assert.equal(
      text,
      JSON.stringify(
        { dispositions: [{ id: "d-1", name: "Demo booked" }] },
        null,
        2,
      ),
    );
    assert.deepEqual(result.structuredContent, JSON.parse(text));
    assert.equal(result.isError, undefined);
  });

  it("gives a refusal the same structure, still flagged as an error", async () => {
    const result = await call("remove_from_dnc", {
      phoneNumber: "+14155552671",
      confirm: true,
    });
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: false,
      error: "Not on the list.",
    });
  });

  it("structures an exception's JSON error with its code", async () => {
    const result = await call("list_dnc");
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: false,
      error: "Invalid search",
      code: "validation_failed",
    });
    assert.deepEqual(
      JSON.parse(result.content[0]!.text),
      result.structuredContent,
    );
  });

  it("declares no output schema yet, so no client validates results", async () => {
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.filter((tool) => tool.outputSchema).map((tool) => tool.name),
      [],
    );
  });

  it("explains confirmation and billing policies using registered tool names (DP-505)", async () => {
    const instructions = client.getInstructions() ?? "";
    assert.doesNotMatch(instructions, /\bstart_call\b/);
    assert.match(
      instructions,
      /spend workspace Ringee credits[^\n]+start_ai_voice_agent_call/,
    );
    assert.match(
      instructions,
      /spend the connected enrichment provider's credits[^\n]+reveal_lead/,
    );
    assert.match(
      instructions,
      /may draw on the connected enrichment provider's allowance[^\n]+search_leads/,
    );
    assert.match(
      instructions,
      /confirm=true and the matching confirmPhoneNumber[^\n]+delete_contact/,
    );
    assert.match(
      instructions,
      /Get explicit human confirmation before passing confirm=true[^\n]+cancel_ai_voice_agent_call/,
    );
    const { tools } = await client.listTools();
    assert.doesNotMatch(
      tools.find((tool) => tool.name === "search_contacts")?.description ?? "",
      /\bstart_call\b/,
    );
  });
});
