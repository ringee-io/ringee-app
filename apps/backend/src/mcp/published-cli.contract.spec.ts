/// <reference types="node" />
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  startStubMcpServer,
  type StubMcpServer,
} from "../../test/contracts/mcp-harness";

/**
 * DP-004: `ringee@0.3.0` is installed on users' machines and cannot be
 * updated by us. Every tool call it can make — with the arguments its commands
 * build — must keep passing this server's input validation, and the server
 * must keep every argument it sends (a parameter the server no longer
 * declares is silently dropped by validation, which is a broken flag even
 * though nothing errors). See docs/developer-platform/COMPATIBILITY.md §4.3.
 */
interface FixtureCall {
  command: string;
  tool: string;
  arguments: Record<string, unknown>;
  sweep?: Record<string, unknown[]>;
}
interface Fixture {
  package: string;
  tools: string[];
  calls: FixtureCall[];
}

const fixture: Fixture = JSON.parse(
  readFileSync(
    resolve(__dirname, "../../test/contracts/published-cli-0.3.0.calls.json"),
    "utf8",
  ),
);

/** One call per value of each swept option, plus the call as written. */
function expand(call: FixtureCall): FixtureCall[] {
  if (!call.sweep) return [call];
  return Object.entries(call.sweep).flatMap(([field, values]) =>
    values.map((value) => ({
      ...call,
      command: `${call.command} [${field}=${JSON.stringify(value)}]`,
      arguments: { ...call.arguments, [field]: value },
      sweep: undefined,
    })),
  );
}

let mcp: StubMcpServer;
before(async () => {
  mcp = await startStubMcpServer();
});
after(async () => {
  await mcp.close();
});

async function callTool(name: string, args: Record<string, unknown>) {
  try {
    const result = await mcp.client.callTool({ name, arguments: args });
    const text = (result.content as Array<{ text?: string }> | undefined)
      ?.map((block) => block.text ?? "")
      .join("\n");
    return { ok: result.isError !== true, text: text ?? "" };
  } catch (error) {
    return { ok: false, text: (error as Error).message };
  }
}

describe(`published CLI ${fixture.package} against this server (DP-004)`, () => {
  it("records every tool the published CLI can call, and nothing else", () => {
    const called = [...new Set(fixture.calls.map((c) => c.tool))].sort();
    assert.deepEqual(called, [...fixture.tools].sort());
    assert.equal(fixture.tools.length, 37);
  });

  it("still serves every one of those tools", async () => {
    const { tools } = await mcp.client.listTools();
    const served = new Set(tools.map((t) => t.name));
    assert.deepEqual(
      fixture.tools.filter((tool) => !served.has(tool)),
      [],
    );
  });

  for (const call of fixture.calls.flatMap(expand)) {
    it(`accepts: ${call.command}`, async () => {
      const before = mcp.calls.length;
      const result = await callTool(call.tool, call.arguments);
      assert.ok(
        result.ok,
        `${call.tool} refused what ${fixture.package} sends: ${result.text}`,
      );
      const recorded = mcp.calls.slice(before);
      assert.equal(recorded.length, 1, "the tool handler ran once");
      const input = recorded[0]!.input as Record<string, unknown>;
      for (const [key, value] of Object.entries(call.arguments)) {
        assert.deepEqual(
          input[key],
          value,
          `${call.tool} dropped or changed "${key}", which ${fixture.package} sends`,
        );
      }
    });
  }

  it("fails when the server refuses an argument (negative check)", async () => {
    const result = await callTool("get_contact", { contactId: "not-a-uuid" });
    assert.equal(result.ok, false);
  });

  it("sees an argument the server does not declare as dropped (negative check)", async () => {
    // What the per-call check above catches: validation strips a parameter the
    // server no longer declares, so the call "works" and the flag is ignored.
    const before = mcp.calls.length;
    const result = await callTool("search_contacts", {
      query: "ada",
      undeclared: true,
    });
    assert.ok(result.ok);
    const input = mcp.calls.slice(before)[0]!.input as Record<string, unknown>;
    assert.equal("undeclared" in input, false);
  });
});
