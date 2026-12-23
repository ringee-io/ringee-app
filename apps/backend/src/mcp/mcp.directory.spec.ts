/// <reference types="node" />
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  compareMcpContracts,
  formatDifferences,
  type McpContractSnapshot,
} from "../../test/contracts/json-schema-compat";
import {
  readMcpContract,
  startStubMcpServer,
} from "../../test/contracts/mcp-harness";
import { instructingDescriptions } from "../../test/contracts/tool-wording";
import {
  CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS,
  CLAUDE_DIRECTORY_TOOLS,
} from "../generated/agent-contracts/operations";
import { CLAUDE_DIRECTORY_SURFACE } from "./mcp.directory";

/** What Claude's directory shows people and caches, tool by tool (MCP-011). */
const BASELINE = resolve(
  __dirname,
  "../../test/contracts/mcp-directory.baseline.json",
);

const CALL = {
  id: "call-1",
  status: "completed",
  outcome: "interested",
  durationSeconds: 61,
  contact: { id: "contact-1" },
  recordingUrl: "https://storage.test/call-1.mp3",
  hasRecording: true,
  transcription: "SPOKEN WORDS",
  hasTranscription: true,
};
/** Everything a tool could say about what was said on a call. */
const SPOKEN = /SPOKEN WORDS|storage\.test|transcription|recording/i;

async function answer(tool: string, args: object, result: unknown) {
  const server = await startStubMcpServer(CLAUDE_DIRECTORY_SURFACE, {
    [tool]: result,
  });
  try {
    const response = await server.client.callTool({
      name: tool,
      arguments: args as Record<string, unknown>,
    });
    const [block] = response.content as Array<{ text: string }>;
    assert.deepEqual(response.structuredContent, JSON.parse(block!.text));
    return { value: JSON.parse(block!.text), calls: server.calls };
  } finally {
    await server.close();
  }
}

describe("the endpoint listed in Claude's Connectors Directory (MCP-011)", () => {
  it("publishes exactly its recorded tools, descriptions and instructions", async () => {
    const server = await startStubMcpServer(CLAUDE_DIRECTORY_SURFACE);
    const live = await readMcpContract(server.client);
    await server.close();
    if (process.env.UPDATE_CONTRACTS === "1") {
      writeFileSync(BASELINE, `${JSON.stringify(live, null, 2)}\n`);
    }
    assert.ok(existsSync(BASELINE), "record it with UPDATE_CONTRACTS=1");
    const recorded = JSON.parse(
      readFileSync(BASELINE, "utf8"),
    ) as McpContractSnapshot;
    const differences = compareMcpContracts(recorded, live);
    assert.deepEqual(differences, [], formatDifferences(differences));
    assert.deepEqual(
      live.tools.map((tool) => tool.name).sort(),
      [...CLAUDE_DIRECTORY_TOOLS].sort(),
    );
    for (const tool of live.tools)
      assert.ok(String(tool.annotations.title ?? "").trim(), tool.name);
    assert.deepEqual(instructingDescriptions(live.tools), []);
  });

  it("declares destructive the writes the directories want marked, and only here", async () => {
    const hintsOf = async (surface?: typeof CLAUDE_DIRECTORY_SURFACE) => {
      const server = await startStubMcpServer(surface);
      const { tools } = await readMcpContract(server.client);
      await server.close();
      return new Map(tools.map((tool) => [tool.name, tool.annotations]));
    };
    const directory = await hintsOf(CLAUDE_DIRECTORY_SURFACE);
    const canonical = await hintsOf();
    for (const [name, hints] of directory)
      assert.deepEqual(
        hints,
        CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS.includes(name)
          ? { ...canonical.get(name), destructiveHint: true }
          : canonical.get(name),
        name,
      );
    for (const name of CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS)
      assert.equal(canonical.get(name)!.destructiveHint, false, name);
  });

  it("serves no ChatGPT card", async () => {
    const server = await startStubMcpServer(CLAUDE_DIRECTORY_SURFACE);
    assert.equal(server.client.getServerCapabilities()?.resources, undefined);
    await server.close();
  });

  it("starts calls whose agent introduces itself as an AI", async () => {
    const args = {
      agentId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11",
      to: "+13055550123",
    };
    const { calls } = await answer("start_ai_voice_agent_call", args, {
      ok: true,
      callId: "c",
    });
    assert.deepEqual(calls[0]!.options, { introduceAsAi: true });
    assert.deepEqual(calls[0]!.input, args);
  });

  it("reads back only the calls that were introduced that way", async () => {
    const { calls } = await answer(
      "get_ai_voice_agent_call",
      { callId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11" },
      { call_id: "c" },
    );
    assert.deepEqual(calls[0]!.options, { onlyIntroducedAsAi: true });
  });

  it("asks nothing special of the same tools on the canonical endpoint", async () => {
    const server = await startStubMcpServer();
    await server.client.callTool({
      name: "start_ai_voice_agent_call",
      arguments: {
        agentId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11",
        to: "+13055550123",
      },
    });
    assert.equal("options" in server.calls[0]!, false);
    await server.close();
  });

  for (const [tool, args, result, kept] of [
    ["list_calls", {}, { total: 1, calls: [CALL] }, ["total", "calls"]],
    ["search_calls", {}, { total: 1, calls: [CALL] }, ["total", "calls"]],
    [
      "get_day_activity",
      { date: "2026-12-22" },
      { date: "2026-12-22", calls: { total: 1, items: [CALL] }, meetings: {} },
      ["date", "calls", "meetings"],
    ],
    [
      "get_call",
      { callId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11" },
      {
        callId: "call-1",
        outcome: "interested",
        recording: { url: "https://storage.test/call-1.mp3" },
        transcription: { text: "SPOKEN WORDS" },
        voiceAgentCall: { summary: "SPOKEN WORDS" },
      },
      ["callId", "outcome"],
    ],
    [
      "get_contact",
      { contactId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11" },
      {
        id: "contact-1",
        calls: [CALL],
        notes: [
          { actorType: "human", content: "Prefers email" },
          { actorType: "ai_voice_agent", content: "SPOKEN WORDS" },
        ],
      },
      ["id", "calls", "notes"],
    ],
  ] as const) {
    it(`${tool} never returns what was said on a call`, async () => {
      const { value } = await answer(tool, args, result);
      assert.doesNotMatch(JSON.stringify(value), SPOKEN);
      assert.deepEqual(Object.keys(value), kept);
      if (tool === "list_calls")
        assert.deepEqual(value.calls[0], {
          id: "call-1",
          status: "completed",
          durationSeconds: 61,
          outcome: "interested",
          contact: { id: "contact-1" },
        });
      if (tool === "get_contact")
        assert.deepEqual(value.notes, [
          { actorType: "human", content: "Prefers email" },
        ]);
    });
  }

  it("passes a refusal through as it is", async () => {
    const refusal = { ok: false, error: "Call not found", code: "not_found" };
    const { value } = await answer(
      "get_call",
      { callId: "7f0f2b51-5f0e-4a29-9d0c-7a3c1f6f2d11" },
      refusal,
    );
    assert.deepEqual(value, refusal);
  });
});
