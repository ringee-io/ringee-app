import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CLAUDE_DIRECTORY_DESCRIPTIONS,
  CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS,
  CLAUDE_DIRECTORY_EXCLUSIONS,
  CLAUDE_DIRECTORY_TOOLS,
  MCP_TOOLS,
} from "./index.js";

test("every tool is served by the directory endpoint or excluded with a reason", () => {
  const served = new Set(CLAUDE_DIRECTORY_TOOLS);
  assert.equal(served.size, CLAUDE_DIRECTORY_TOOLS.length, "a tool twice");
  const excluded = Object.keys(CLAUDE_DIRECTORY_EXCLUSIONS);
  assert.deepEqual(
    excluded.filter((name) => served.has(name)),
    [],
  );
  assert.deepEqual(
    [...served, ...excluded].sort(),
    MCP_TOOLS.map(({ tool }) => tool.name).sort(),
  );
  for (const reason of Object.values(CLAUDE_DIRECTORY_EXCLUSIONS))
    assert.ok(reason.trim());
});

test("only served tools get a description of their own", () => {
  for (const name of Object.keys(CLAUDE_DIRECTORY_DESCRIPTIONS))
    assert.ok(CLAUDE_DIRECTORY_TOOLS.includes(name), name);
});

test("the calling tool says that the agent announces an AI and the recording", () => {
  assert.match(
    CLAUDE_DIRECTORY_DESCRIPTIONS.start_ai_voice_agent_call!,
    /Every call opens with the agent saying that it is an AI assistant on a recorded line/,
  );
});

test("a tool declared destructive only here is served and is a write", () => {
  for (const name of CLAUDE_DIRECTORY_DESTRUCTIVE_TOOLS) {
    assert.ok(CLAUDE_DIRECTORY_TOOLS.includes(name), name);
    const { annotations: hints } = MCP_TOOLS.find(
      ({ tool }) => tool.name === name,
    )!.tool;
    assert.equal(hints.readOnlyHint, false, name);
    assert.equal(hints.destructiveHint, false, `${name} already says so`);
  }
});
